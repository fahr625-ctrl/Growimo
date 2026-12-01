// ─────────────────────────────────────────────────────────────────────────────
// Modul 4 (2026-12-01) — DACH-Trend-Sniper: Datenbank + ServerFn
// ─────────────────────────────────────────────────────────────────────────────
// Tabelle `trends` (siehe `src/db/schema-trends.ts`). Zwei ServerFn:
//   · `trendsList` (GET) — liest ALLE Trends des Owners-Bestands und legt dabei
//     die fünf Start-Einträge aus dem Dossier EINMALIG an
//     (`ON CONFLICT (slug) DO NOTHING` → kein Doppel, keine Überschreibung einer
//     bearbeiteten Zeile). Reines Lesen: kein KI-Aufruf, keine Einheit.
//   · `trendSave` (POST) — Anlegen/Bearbeiten, NUR für den Owner
//     (`isAdminOverride`, Clerk-ID aus der Sitzung). Jeder andere bekommt
//     `forbidden` — die Sperre sitzt im Server, nicht in der Anzeige.
//
// Diese Datei wird auch vom Client importiert (nur die ServerFn-Hüllen). Server-
// Module (`~/db/index`, Neon-Treiber, Session-Prüfung) werden deshalb
// ausschließlich INNERHALB der Hüllen dynamisch geladen — sonst landet die
// Datenbank im Client-Bundle.
// ─────────────────────────────────────────────────────────────────────────────

import { createServerFn } from '@tanstack/react-start';
import {
  TrendError,
  normalizeTrendInput,
  trendRowToRecord,
  validateTrendInput,
  type TrendInput,
  type TrendRecord,
} from './trends-core';

/** SQL-Executor (Neon-Tag). Injizierbar, damit Prüfläufe ohne DB laufen können. */
export type TrendSqlTag = (
  strings: TemplateStringsArray,
  ...params: unknown[]
) => Promise<Record<string, unknown>[]>;

/**
 * Die fünf Start-Einträge einmalig anlegen. Idempotent über den Slug: eine
 * bereits vorhandene Zeile wird NICHT angefasst (der Owner darf sie bearbeiten,
 * ohne dass sie beim nächsten Laden zurückgesetzt wird).
 */
export async function ensureStartTrends(
  sql: TrendSqlTag,
  start: readonly (TrendInput & { slug: string; sortierung: number })[],
): Promise<number> {
  let angelegt = 0;
  for (const trend of start) {
    const rows = await sql`
      INSERT INTO trends (
        slug, anlass, peak_datum, peak_belegt, messgroesse, herkunft, quelle_url,
        abrufdatum, gemessener_peak, produkt_idee, keywords, zielgruppe, hinweis,
        aktiv, sortierung
      ) VALUES (
        ${trend.slug}, ${trend.anlass}, ${trend.peakDatum}, ${trend.peakBelegt},
        ${trend.messgroesse}, ${trend.herkunft}, ${trend.quelleUrl},
        ${trend.abrufdatum || null}, ${trend.gemessenerPeak}, ${trend.produktIdee},
        ${trend.keywords}, ${trend.zielgruppe}, ${trend.hinweis}, ${trend.aktiv},
        ${trend.sortierung}
      )
      ON CONFLICT (slug) DO NOTHING
      RETURNING id
    `;
    angelegt += rows.length;
  }
  return angelegt;
}

/** Alle Trends (auch inaktive) — nächster Anlass zuerst. */
export async function listTrends(sql: TrendSqlTag): Promise<TrendRecord[]> {
  const rows = await sql`
    SELECT id, slug, anlass, peak_datum, peak_belegt, messgroesse, herkunft,
           quelle_url, abrufdatum, gemessener_peak, produkt_idee, keywords,
           zielgruppe, hinweis, aktiv
    FROM trends
    ORDER BY peak_datum ASC, sortierung ASC, id ASC
  `;
  return rows.map(trendRowToRecord);
}

/**
 * Trend anlegen (`id` fehlt) oder bearbeiten (`id` gesetzt). Gibt die
 * GESPEICHERTE Zeile zurück — die Anzeige zeigt nur, was in der DB steht.
 */
export async function saveTrend(
  sql: TrendSqlTag,
  input: Partial<TrendInput> & { id?: number | null },
): Promise<TrendRecord> {
  const errors = validateTrendInput(input);
  if (errors.length > 0) {
    throw new TrendError('invalid_input', 'Ungültige Trend-Angaben.', errors);
  }
  const trend = normalizeTrendInput(input);
  const id = typeof input.id === 'number' && Number.isFinite(input.id) ? input.id : null;

  const rows = id
    ? await sql`
        UPDATE trends SET
          anlass = ${trend.anlass},
          peak_datum = ${trend.peakDatum},
          peak_belegt = ${trend.peakBelegt},
          messgroesse = ${trend.messgroesse},
          herkunft = ${trend.herkunft},
          quelle_url = ${trend.quelleUrl},
          abrufdatum = ${trend.abrufdatum || null},
          gemessener_peak = ${trend.gemessenerPeak},
          produkt_idee = ${trend.produktIdee},
          keywords = ${trend.keywords},
          zielgruppe = ${trend.zielgruppe},
          hinweis = ${trend.hinweis},
          aktiv = ${trend.aktiv},
          updated_at = NOW()
        WHERE id = ${id}
        RETURNING id, slug, anlass, peak_datum, peak_belegt, messgroesse, herkunft,
                  quelle_url, abrufdatum, gemessener_peak, produkt_idee, keywords,
                  zielgruppe, hinweis, aktiv
      `
    : await sql`
        INSERT INTO trends (
          anlass, peak_datum, peak_belegt, messgroesse, herkunft, quelle_url,
          abrufdatum, gemessener_peak, produkt_idee, keywords, zielgruppe, hinweis, aktiv
        ) VALUES (
          ${trend.anlass}, ${trend.peakDatum}, ${trend.peakBelegt}, ${trend.messgroesse},
          ${trend.herkunft}, ${trend.quelleUrl}, ${trend.abrufdatum || null},
          ${trend.gemessenerPeak}, ${trend.produktIdee}, ${trend.keywords},
          ${trend.zielgruppe}, ${trend.hinweis}, ${trend.aktiv}
        )
        RETURNING id, slug, anlass, peak_datum, peak_belegt, messgroesse, herkunft,
                  quelle_url, abrufdatum, gemessener_peak, produkt_idee, keywords,
                  zielgruppe, hinweis, aktiv
      `;

  if (rows.length === 0) {
    throw new TrendError('db', id ? 'Trend nicht gefunden.' : 'Trend wurde nicht gespeichert.');
  }
  return trendRowToRecord(rows[0]);
}

// ── ServerFn-Hüllen ──────────────────────────────────────────────────────────

async function defaultSql(): Promise<TrendSqlTag> {
  const { getDb } = await import('~/db/index');
  return getDb() as unknown as TrendSqlTag;
}

/**
 * Alle Trends laden. Beim ersten Lesen werden die fünf Start-Einträge angelegt
 * (idempotent über den Slug). Erfordert eine Sitzung — die Liste ist nicht
 * öffentlich, weil sie die Admin-Bearbeitung speist.
 */
export const trendsList = createServerFn({ method: 'GET' }).handler(
  async (): Promise<TrendRecord[]> => {
    const { requireUserIdFromServerFn } = await import('~/lib/usage-guard');
    await requireUserIdFromServerFn();
    const sql = await defaultSql();
    const { START_TRENDS } = await import('./trends-core');
    try {
      const angelegt = await ensureStartTrends(sql, START_TRENDS);
      if (angelegt > 0) console.log('[trends] Start-Einträge angelegt:', angelegt);
    } catch (err) {
      // Kein stiller Ausfall: die Liste wird trotzdem gelesen, der Grund steht im Log.
      console.warn('[trends] Start-Einträge nicht angelegt:', (err as Error).message);
    }
    return listTrends(sql);
  },
);

/** Trend anlegen/bearbeiten — nur Owner. */
export const trendSave = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input as Partial<TrendInput> & { id?: number | null })
  .handler(async ({ data }): Promise<TrendRecord> => {
    const { requireUserIdFromServerFn, isAdminOverride } = await import('~/lib/usage-guard');
    const clerkId = await requireUserIdFromServerFn();
    if (!isAdminOverride(clerkId)) {
      throw new TrendError('forbidden', 'Die Trend-Eingabe ist dem Owner vorbehalten.');
    }
    const errors = validateTrendInput(data);
    if (errors.length > 0) {
      throw new TrendError('invalid_input', 'Ungültige Trend-Angaben.', errors);
    }
    const sql = await defaultSql();
    return saveTrend(sql, data);
  });
