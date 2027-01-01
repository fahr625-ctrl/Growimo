// ─────────────────────────────────────────────────────────────────────────────
// Foto-zu-Pin — Datenbank (Neon Postgres)
// ─────────────────────────────────────────────────────────────────────────────
// Drei Aufgaben, alle in `foto_pins`:
//   1. Missbrauchsschutz: zählt Pins je (IP-Hash + Cookie-Hash) in 7 Tagen.
//   2. Kill-Switch: zählt Pins des laufenden Tages über alle Besucher.
//   3. Aufbewahrung: Foto + Pin für die Übergabe ins Paket, 24 Stunden.
// Es werden ausschließlich Hashes gespeichert (keine IP im Klartext).
// ─────────────────────────────────────────────────────────────────────────────

import { OWNER_CLERK_ID } from '../owner-id';

/** Nur diese drei Textfelder schreibt `schreibePin` (Kopf des Bildes). */
export interface FotoPinZeilenText {
  headline: string;
  unterzeile: string | null;
  design: string;
}

// ── Owner-Ausnahme (Owner-Freigabe 2026-12-12) ───────────────────────────────
// Der Owner baut die Gratis-Box auf der Startseite in seinem eigenen, dort
// angemeldeten Browser und darf beliebig viele Pins hintereinander erzeugen.
// Deshalb gilt die 7-Tage-Sperre (`zaehleSperre`) für ihn nicht — und NUR für
// genau diese eine Clerk-ID: ohne gültige, serverseitig geprüfte Session bleibt
// jede Sperre unverändert. Das globale Tageslimit (`zaehleHeute`, Default 100)
// gilt weiterhin für ALLE, auch für den Owner.
export const FOTO_PIN_OWNER_AUSNAHME_CLERK_IDS: readonly string[] = [OWNER_CLERK_ID];

/** Greift die Owner-Ausnahme für diesen (serverseitig verifizierten) Nutzer? */
export function istOwnerAusnahme(clerkUserId: string | null | undefined): boolean {
  return (
    typeof clerkUserId === 'string' &&
    clerkUserId.length > 0 &&
    FOTO_PIN_OWNER_AUSNAHME_CLERK_IDS.includes(clerkUserId)
  );
}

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
  text: FotoPinZeilenText;
  fotoMime: string;
  /** Verkleinertes Foto als Base64 (JPEG) — Übergabe ins Paket-Tool. */
  fotoData: string;
  /** Originalbild ohne Wasserzeichen (volle Auflösung, JPEG) als Base64 — nur über die Freigabe. */
  pinData: string;
  /** Etsy-Tags (Ziel 13 × max. 20 Zeichen) — als JSON-Array gespeichert. */
  etsyTags: string[];
  /** Etsy-Beschreibung (Anlass/Geschenk + Kauf-Aufruf). */
  etsyBeschreibung: string;
  ttlMs: number;
}

/** Legt die Zeile an; gibt false zurück, wenn das Token schon vergeben war. */
export async function schreibePin(sql: FotoPinSqlTag, zeile: FotoPinZeile): Promise<boolean> {
  const rows = await sql`
    INSERT INTO foto_pins (
      token, ip_hash, cookie_hash, produkt_name, headline, unterzeile, design,
      foto_mime, foto_data, pin_data, etsy_tags, etsy_beschreibung, expires_at
    ) VALUES (
      ${zeile.token}, ${zeile.ipHash}, ${zeile.cookieHash}, ${zeile.produktName},
      ${zeile.text.headline}, ${zeile.text.unterzeile}, ${zeile.text.design},
      ${zeile.fotoMime}, ${zeile.fotoData}, ${zeile.pinData},
      ${JSON.stringify(zeile.etsyTags)}, ${zeile.etsyBeschreibung},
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

/**
 * Schreibt Überschrift/Unterzeile + Etsy-Texte in eine bestehende Zeile.
 * Aufrufer: `loadFotoPinFreigabe` — die Texte entstehen erst NACH der
 * Anmeldung (Owner-Befund 01.01.), damit die Startseiten-Vorschau vor dem
 * Login nur das eine Studio-Bild erzeugt. Keine Einheit, kein Modellaufruf hier.
 */
export async function schreibePinTexte(
  sql: FotoPinSqlTag,
  token: string,
  texte: { headline: string; unterzeile: string | null; tags: string[]; beschreibung: string },
): Promise<void> {
  await sql`
    UPDATE foto_pins
    SET headline = ${texte.headline},
        unterzeile = ${texte.unterzeile},
        etsy_tags = ${JSON.stringify(texte.tags)},
        etsy_beschreibung = ${texte.beschreibung}
    WHERE token = ${token} AND expires_at > NOW()
  `;
}

/**
 * Das gespeicherte ORIGINALBILD zu einem Token (nur solange nicht abgelaufen).
 * Die öffentliche Route macht daraus die Wasserzeichen-Vorschau; das Original
 * selbst geht nur über die Freigabe hinaus (`liesFreigabeBild`).
 */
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

/**
 * Das ORIGINALBILD ohne Wasserzeichen (volle Auflösung) als data-URL — NUR
 * für die Freigabe nach Clerk-Sitzung + eigenem Token (siehe `freigabe.ts`).
 * Nie über einen Rate-Parameter, nie über die öffentliche Bild-Route.
 */
export async function liesFreigabeBild(
  sql: FotoPinSqlTag,
  token: string,
): Promise<string | null> {
  const rows = await sql`
    SELECT pin_data FROM foto_pins
    WHERE token = ${token} AND expires_at > NOW()
    LIMIT 1
  `;
  const data = rows[0]?.pin_data;
  if (typeof data !== 'string' || data.length === 0) return null;
  return `data:image/jpeg;base64,${data}`;
}

/** Inhalt des Pins, der erst nach der kostenlosen Registrierung offen ist. */
export interface FotoPinFreigabe {
  produktName: string;
  headline: string;
  unterzeile: string | null;
  /** Alle Etsy-Tags (Ziel 13). */
  tags: string[];
  /** Komplette Etsy-Beschreibung. */
  beschreibung: string;
}

/**
 * Die gesperrten Texte zu einem Token — nur für die eigene `foto_pins`-Zeile
 * (Token) und nur solange sie nicht abgelaufen ist. Der Aufrufer prüft die
 * Clerk-Sitzung davor (siehe `freigabe.ts`).
 */
export async function liesFreigabe(
  sql: FotoPinSqlTag,
  token: string,
): Promise<FotoPinFreigabe | null> {
  const rows = await sql`
    SELECT produkt_name, headline, unterzeile, etsy_tags, etsy_beschreibung
    FROM foto_pins
    WHERE token = ${token} AND expires_at > NOW()
    LIMIT 1
  `;
  const zeile = rows[0];
  if (!zeile) return null;
  let tags: string[] = [];
  const rohTags = zeile.etsy_tags;
  if (typeof rohTags === 'string' && rohTags.trim()) {
    try {
      const geparst = JSON.parse(rohTags) as unknown;
      if (Array.isArray(geparst)) {
        tags = geparst.filter((x): x is string => typeof x === 'string');
      }
    } catch {
      tags = [];
    }
  }
  return {
    produktName: typeof zeile.produkt_name === 'string' ? zeile.produkt_name : '',
    headline: typeof zeile.headline === 'string' ? zeile.headline : '',
    unterzeile: typeof zeile.unterzeile === 'string' ? zeile.unterzeile : null,
    tags,
    beschreibung: typeof zeile.etsy_beschreibung === 'string' ? zeile.etsy_beschreibung : '',
  };
}

/**
 * Merkt sich den Zeitpunkt der ersten Freigabe (Admin-Ansicht: „Freigeschaltet"
 * vs. „Nur Vorschau"). COALESCE, damit ein zweiter Abruf den ersten Zeitpunkt
 * nicht überschreibt. Keine Einheit, kein Modellaufruf.
 */
export async function markiereFreigegeben(sql: FotoPinSqlTag, token: string): Promise<void> {
  await sql`
    UPDATE foto_pins SET freigegeben_am = COALESCE(freigegeben_am, NOW())
    WHERE token = ${token} AND expires_at > NOW()
  `;
}

/** Eine Zeile der Admin-Pin-Vorschau (letzte 24 Stunden, ohne Token/IP im Klartext). */
export interface AdminFotoPin {
  /** Bild-Adresse des Pins — der Token steckt nur in der URL, nie als Text in der UI. */
  bild: string;
  produktName: string;
  headline: string;
  unterzeile: string | null;
  createdAt: string;
  /** true = Inhalte wurden mindestens einmal freigegeben (freigegeben_am gesetzt). */
  freigegeben: boolean;
  /** Zahl der gespeicherten Etsy-Tags. */
  tagCount: number;
}

/**
 * Die letzten `limit` Startseiten-Pins für die Admin-Ansicht (Owner-Auftrag
 * 2026-12-24). Nur nicht abgelaufene Zeilen — `foto_pins` wird nach 24 Stunden
 * gelöscht, die Ansicht zeigt also nur die letzten ~24 h. Keine Tokens/IP-Hashes
 * als Text, keine Kopien.
 */
export async function liesLetztePinsFuerAdmin(
  sql: FotoPinSqlTag,
  limit = 20,
): Promise<AdminFotoPin[]> {
  const rows = await sql`
    SELECT token, produkt_name, headline, unterzeile, created_at,
           freigegeben_am, etsy_tags
    FROM foto_pins
    WHERE expires_at > NOW()
    ORDER BY created_at DESC
    LIMIT ${limit}::int
  `;
  return rows.map((r) => {
    const token = typeof r.token === 'string' ? r.token : '';
    let tagCount = 0;
    if (typeof r.etsy_tags === 'string' && r.etsy_tags.trim()) {
      try {
        const geparst = JSON.parse(r.etsy_tags) as unknown;
        if (Array.isArray(geparst)) tagCount = geparst.length;
      } catch {
        tagCount = 0;
      }
    }
    const created = r.created_at;
    return {
      bild: `/api/foto-pin?t=${token}`,
      produktName: typeof r.produkt_name === 'string' ? r.produkt_name : '',
      headline: typeof r.headline === 'string' ? r.headline : '',
      unterzeile: typeof r.unterzeile === 'string' ? r.unterzeile : null,
      createdAt: created instanceof Date ? created.toISOString() : String(created ?? ''),
      freigegeben: r.freigegeben_am != null,
      tagCount,
    };
  });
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
