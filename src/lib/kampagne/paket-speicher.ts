// ─────────────────────────────────────────────────────────────────────────────
// Modul 2, Nachbesserung (2026-12-02) — Paket dauerhaft speichern und laden
// ─────────────────────────────────────────────────────────────────────────────
// Warum: das Ergebnis von `/app/paket` lag nur im Browser-State. Ein bezahltes
// Paket (2 Einheiten mit Foto, 3 ohne) war nach einem Neuladen weg. Hier liegt es jetzt je Lauf
// in `paket_runs` (Tabelle in `src/db/schema-paket.ts`).
//
// Regeln:
//   · Schreiben passiert NUR nach einem erfolgreichen Lauf und VOR der Buchung
//     (`paket-server.ts`, Schritt 7) — ein Abbruch schreibt nichts, ein
//     Speicherfehler bucht nichts.
//   · Gelesen wird ausschließlich die jüngste Zeile des ANGEMELDETEN Nutzers.
//     Die Clerk-ID kommt aus der Sitzung, nie aus dem Client — fremde Pakete
//     sind damit nicht adressierbar.
//   · Kein Löschen: jeder Lauf legt eine eigene Zeile an.
//   · Kein KI-Aufruf und keine Einheit beim Laden — es wird nur gelesen.
//
// Diese Datei wird auch vom Client importiert (nur die ServerFn-Hülle). Server-
// Module (`~/db/index`, Neon-Treiber) werden deshalb ausschließlich INNERHALB
// der Hülle dynamisch geladen — sonst landet die Datenbank im Client-Bundle.
// ─────────────────────────────────────────────────────────────────────────────

import { createServerFn } from '@tanstack/react-start';
import type { PaketErgebnis } from './paket-server';

/** SQL-Executor (Neon-Tag). Injizierbar, damit Tests ohne DB laufen können. */
export type PaketSqlTag = (
  strings: TemplateStringsArray,
  ...params: unknown[]
) => Promise<Record<string, unknown>[]>;

export interface PaketRecord {
  /** Das gespeicherte Ergebnis-JSON (ohne `einheiten` — die entstehen erst bei der Buchung). */
  paket: PaketErgebnis;
  /** `created_at` der Zeile (ISO) — nicht die Client-Uhrzeit. */
  gespeichertAm: string;
}

export class PaketSpeicherError extends Error {
  code: 'db';
  constructor(message: string) {
    super(message);
    this.name = 'PaketSpeicherError';
    this.code = 'db';
  }
}

/** Zeitstempel aus der DB robust nach ISO bringen (Treiber liefert Date ODER Text). */
function isoOf(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.length > 0) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return '';
}

/**
 * `paket` kommt je nach Treiber als fertiges Objekt oder als Text zurück. Beides
 * wird akzeptiert; alles, was nicht nach einem Paket aussieht, wird verworfen
 * (fail-closed: lieber kein Ergebnis als ein halbes).
 */
function parsePaket(value: unknown): PaketErgebnis | null {
  let data: unknown = value;
  if (typeof value === 'string') {
    try {
      data = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== 'object') return null;
  const d = data as Partial<PaketErgebnis>;
  if (!d.etsy || typeof d.etsy !== 'object') return null;
  if (!Array.isArray(d.pins)) return null;
  return d as PaketErgebnis;
}

/** Einen Lauf speichern; gibt die gespeicherte Zeile zurück (oder null). */
export async function writePaket(
  sql: PaketSqlTag,
  clerkId: string,
  paket: PaketErgebnis,
  produktIdee: string,
): Promise<PaketRecord | null> {
  const json = JSON.stringify(paket);
  const rows = await sql`
    INSERT INTO paket_runs (clerk_id, produkt_idee, paket)
    VALUES (${clerkId}, ${produktIdee ?? ''}, ${json}::jsonb)
    RETURNING paket, created_at
  `;
  if (rows.length === 0) return null;
  const gespeichert = parsePaket(rows[0].paket);
  if (!gespeichert) throw new PaketSpeicherError('Das gespeicherte Paket ist nicht lesbar.');
  return { paket: gespeichert, gespeichertAm: isoOf(rows[0].created_at) };
}

/** Jüngstes Paket DIESES Nutzers lesen (`null` = noch keins gespeichert). */
export async function readLetztesPaket(
  sql: PaketSqlTag,
  clerkId: string,
): Promise<PaketRecord | null> {
  const rows = await sql`
    SELECT paket, created_at
    FROM paket_runs
    WHERE clerk_id = ${clerkId}
    ORDER BY created_at DESC, id DESC
    LIMIT 1
  `;
  if (rows.length === 0) return null;
  const paket = parsePaket(rows[0].paket);
  if (!paket) return null;
  return { paket, gespeichertAm: isoOf(rows[0].created_at) };
}

// ── ServerFn-Hülle (Sitzung → Clerk-ID) ──────────────────────────────────────

/** Letztes Paket des angemeldeten Nutzers laden — nur lesend, ohne Einheit. */
export const loadPaketServer = createServerFn({ method: 'GET' }).handler(
  async (): Promise<PaketRecord | null> => {
    const { requireUserIdFromServerFn } = await import('~/lib/usage-guard');
    const clerkId = await requireUserIdFromServerFn();
    const { getDb } = await import('~/db/index');
    const sql = getDb() as unknown as PaketSqlTag;
    return readLetztesPaket(sql, clerkId);
  },
);
