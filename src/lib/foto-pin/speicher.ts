// ─────────────────────────────────────────────────────────────────────────────
// Foto-zu-Pin — Datenbank (Neon Postgres)
// ─────────────────────────────────────────────────────────────────────────────
// Drei Aufgaben, alle in `foto_pins`:
//   1. Missbrauchsschutz: zählt Pins je (IP-Hash + Cookie-Hash) in 7 Tagen.
//   2. Kill-Switch: zählt Pins des laufenden Tages über alle Besucher.
//   3. Aufbewahrung: Foto + Pin für die Übergabe ins Paket, 24 Stunden.
// Es werden ausschließlich Hashes gespeichert (keine IP im Klartext).
// ─────────────────────────────────────────────────────────────────────────────

import type { FotoPinBild } from './kern';

/** SQL-Executor (Neon-Tag). Injizierbar, damit Prüfungen ohne DB laufen können. */
export type FotoPinSqlTag = (
  strings: TemplateStringsArray,
  ...params: unknown[]
) => Promise<Record<string, unknown>[]>;

function zahl(rows: Record<string, unknown>[], feld = 'n'): number {
  const roh = rows[0]?.[feld];
  const wert = typeof roh === 'number' ? roh : Number(roh ?? 0);
  return Number.isFinite(wert) ? wert : 0;
}

/** Abgelaufene Zeilen entfernen (24-Stunden-Regel) — bei jedem Aufruf. */
export async function raeumeAbgelaufeneAuf(sql: FotoPinSqlTag): Promise<number> {
  const rows = await sql`
    DELETE FROM foto_pins WHERE expires_at < NOW() RETURNING id
  `;
  return rows.length;
}

/**
 * Wie viele Pins hat dieser Besucher in den letzten 7 Tagen erzeugt?
 *
 * Die IP allein sperrt (Owner-Auftrag 2026-12-03: ein zweiter Gratis-Pin von
 * derselben IP muss auch OHNE Cookie abgelehnt werden — vorher griff die
 * Sperre nur, wenn IP UND Cookie passten, ein Client ohne Cookie kam also
 * beliebig oft durch). Das Cookie bleibt zusätzliches Signal: es sperrt auch
 * dann, wenn jemand die IP wechselt, den Cookie aber behält.
 */
export async function zaehleSperre(
  sql: FotoPinSqlTag,
  ipHash: string,
  cookieHash: string,
): Promise<number> {
  const rows = await sql`
    SELECT COUNT(*)::int AS n
    FROM foto_pins
    WHERE (ip_hash = ${ipHash} OR cookie_hash = ${cookieHash})
      AND created_at > NOW() - INTERVAL '7 days'
  `;
  return zahl(rows);
}

/** Wie viele Pins wurden heute (Europe/Berlin) über alle Besucher erzeugt? */
export async function zaehleHeute(sql: FotoPinSqlTag): Promise<number> {
  const rows = await sql`
    SELECT COUNT(*)::int AS n
    FROM foto_pins
    WHERE created_at >= date_trunc('day', NOW() AT TIME ZONE 'Europe/Berlin') AT TIME ZONE 'Europe/Berlin'
  `;
  return zahl(rows);
}

export interface FotoPinZeile {
  token: string;
  ipHash: string;
  cookieHash: string;
  produktName: string;
  text: FotoPinBild;
  fotoMime: string;
  /** Verkleinertes Foto als Base64 (JPEG) — Übergabe ins Paket-Tool. */
  fotoData: string;
  /** Fertiges PNG als Base64 — Auslieferung über GET /api/foto-pin?t=… */
  pinData: string;
  ttlMs: number;
}

/** Legt die Zeile an; gibt false zurück, wenn das Token schon vergeben war. */
export async function schreibePin(sql: FotoPinSqlTag, zeile: FotoPinZeile): Promise<boolean> {
  const rows = await sql`
    INSERT INTO foto_pins (
      token, ip_hash, cookie_hash, produkt_name, headline, unterzeile, design,
      foto_mime, foto_data, pin_data, expires_at
    ) VALUES (
      ${zeile.token}, ${zeile.ipHash}, ${zeile.cookieHash}, ${zeile.produktName},
      ${zeile.text.headline}, ${zeile.text.unterzeile}, ${zeile.text.design},
      ${zeile.fotoMime}, ${zeile.fotoData}, ${zeile.pinData},
      NOW() + (${zeile.ttlMs}::text || ' milliseconds')::interval
    )
    ON CONFLICT (token) DO NOTHING
    RETURNING id
  `;
  return rows.length > 0;
}

/** Nimmt eine Zeile wieder zurück (Wettlauf beim Limit — niemand bekommt 2). */
export async function loeschePin(sql: FotoPinSqlTag, token: string): Promise<void> {
  await sql`DELETE FROM foto_pins WHERE token = ${token}`;
}

/** Das fertige Pin-PNG zu einem Token (nur solange nicht abgelaufen). */
export async function liesPinBild(sql: FotoPinSqlTag, token: string): Promise<Buffer | null> {
  const rows = await sql`
    SELECT pin_data FROM foto_pins
    WHERE token = ${token} AND expires_at > NOW()
    LIMIT 1
  `;
  const data = rows[0]?.pin_data;
  if (typeof data !== 'string' || data.length === 0) return null;
  return Buffer.from(data, 'base64');
}

export interface FotoPinVorschlag {
  produktName: string;
  fotoMime: string;
  /** Foto als vollständige Data-URL für das Paket-Tool. */
  fotoDataUrl: string;
}

/** Foto + Produktname zu einem Token — für die Vorbelegung im Paket-Tool. */
export async function liesVorschlag(
  sql: FotoPinSqlTag,
  token: string,
): Promise<FotoPinVorschlag | null> {
  const rows = await sql`
    SELECT produkt_name, foto_mime, foto_data FROM foto_pins
    WHERE token = ${token} AND expires_at > NOW()
    LIMIT 1
  `;
  const zeile = rows[0];
  if (!zeile) return null;
  const name = typeof zeile.produkt_name === 'string' ? zeile.produkt_name : '';
  const mime = typeof zeile.foto_mime === 'string' ? zeile.foto_mime : 'image/jpeg';
  const data = typeof zeile.foto_data === 'string' ? zeile.foto_data : '';
  if (!name || !data) return null;
  return { produktName: name, fotoMime: mime, fotoDataUrl: `data:${mime};base64,${data}` };
}
