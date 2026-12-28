// ─────────────────────────────────────────────────────────────────────────────
// Admin-Übersicht: letzte 20 Nutzer-Projekte & Generierungen (Owner-Auftrag 28.12.2026)
// ─────────────────────────────────────────────────────────────────────────────
// Vorgabe: /home/team/shared/docs/admin-letzte-projekte-2026-12-28.md
//
// Was hier passiert (nur lesend, keine neue Tabelle, keine Migration, kein
// KI-Aufruf, keine Einheit):
//   · drei billige Abfragen — `projects` (+ neueste `generated_content`-Zeile),
//     `paket_runs` (nur Kleinigkeiten aus `paket`) und `generated_images`
//     (Image Studio) — je höchstens `limit` Zeilen, neueste zuerst,
//   · zusammenführen, nach Zeit sortieren, auf 20 begrenzen
//     (`baueLetzteEintraege`, rein und ohne DB — so testbar),
//   · Testkennzeichnung über `TEST_USER_IDS` (Owner + synthetische Konten);
//     `hideOwnerTest` (Standard true) blendet Testkonten aus — dasselbe Muster
//     wie im Tracking-Bericht,
//   · Vorschaubild: NUR für Komplettpaket-Zeilen, aus dem gespeicherten Bild
//     (`paket.szeneBild` bzw. `paket.bild`) serverseitig auf ein kleines
//     JPEG-Thumbnail verkleinert (sharp, 0 €) — als kleine data-URL, nie das
//     Multi-MB-JSON der Zeile. Für Projekte und Image-Studio-Bilder bleibt das
//     Feld leer: es gibt kein billiges, verlässliches Bild (die Blob-URL der
//     Image-Studio-Bilder verlässt die Serverseite bewusst nie, `src/api/images.ts`).
//
// Keine Personendaten: es werden nur Titel, Produktideen, Auszüge und Zeiten
// zurückgegeben — keine E-Mail-Adressen, keine Clerk-IDs, keine Nutzer-UUIDs.
// ─────────────────────────────────────────────────────────────────────────────

import { parseImageDataUrl } from '~/lib/kampagne/campaign';
import { istHintergrundStil } from '~/lib/kampagne/paket-hintergrund';
import { loadSharp } from '~/lib/kampagne/sharp-loader';
import { TEST_USER_IDS } from '~/lib/tracking';

/** SQL-Executor (Neon-Tag). Injizierbar, damit Tests ohne DB laufen können. */
export type LetzteEintraegeSql = (
  strings: TemplateStringsArray,
  ...params: unknown[]
) => Promise<Record<string, unknown>[]>;

export const LETZTE_EINTRAEGE_LIMIT = 20;
/** Ergebnis-Auszug (generated_content.title / Bild-Prompt) höchstens so lang. */
export const AUSZUG_MAX_ZEICHEN = 120;
/** Breite des Vorschaubilds in Pixeln (Höhe folgt dem Seitenverhältnis). */
export const THUMB_BREITE = 320;
/** Obergrenze des Vorschaubilds (JPEG-Bytes, nicht der Base64-Text). */
export const THUMB_MAX_BYTES = 100 * 1024;

export type LetzterEintragQuelle = 'projekt' | 'paket' | 'bild';

export interface LetzterEintragDetails {
  pinAnzahl: number | null;
  mockupHinweis: string | null;
  hintergrundStil: string | null;
}

export interface LetzterEintrag {
  /** Stabiler Schlüssel der Zeile (React-Key, kein Personenbezug). */
  quelleId: string;
  /** ISO-Zeitstempel (UTC) — die Anzeige formatiert Europe/Berlin. */
  zeit: string;
  /**
   * Kanal-Schlüssel: der rohe `content_type` (`etsy_listing`, `pinterest_pin`, …),
   * `komplettpaket`, `image_studio` oder `projekt` (Projekt ohne Inhaltstyp).
   * Die Oberfläche übersetzt bekannte Schlüssel und zeigt Unbekanntes roh an.
   */
  kanal: string;
  titel: string;
  auszug: string;
  istTest: boolean;
  quelle: LetzterEintragQuelle;
  details: LetzterEintragDetails | null;
  /** Kleines Vorschaubild als data-URL (nur Komplettpaket) oder null. */
  vorschau: string | null;
}

export interface LetzteRohdaten {
  projekte?: Record<string, unknown>[];
  pakete?: Record<string, unknown>[];
  bilder?: Record<string, unknown>[];
}

export interface LetzteEintraegeOptionen {
  limit?: number;
  /** Standard true: Testkonten (Owner + TEST_USER_IDS) ausblenden. */
  hideOwnerTest?: boolean;
  testUserIds?: readonly string[];
}

// ── Kleine Helfer ────────────────────────────────────────────────────────────

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Zeilen-ID als Text — BIGINT kommt je nach Treiber als String ODER Zahl. */
function idText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/** Zeitstempel robust nach ISO (Treiber liefert Date ODER Text). */
function isoOf(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.length > 0) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return '';
}

function zahlOderNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Text auf eine Zeile bringen und bei `max` Zeichen mit „…" kürzen. */
export function kuerzen(text: string, max: number): string {
  const flach = text.replace(/\s+/g, ' ').trim();
  if (flach.length <= max) return flach;
  return `${flach.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

/** Erster Inhaltstyp aus `projects.content_types` (JSONB-Array oder Text). */
export function kanalAusContentTypes(wert: unknown): string {
  let data: unknown = wert;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      return '';
    }
  }
  if (!Array.isArray(data)) return '';
  for (const item of data) {
    if (typeof item === 'string' && item.trim()) return item.trim();
  }
  return '';
}

// ── Zusammenführen (rein, ohne DB) ───────────────────────────────────────────

export function baueLetzteEintraege(
  roh: LetzteRohdaten,
  opts: LetzteEintraegeOptionen = {},
): LetzterEintrag[] {
  const limit =
    typeof opts.limit === 'number' && opts.limit > 0
      ? Math.floor(opts.limit)
      : LETZTE_EINTRAEGE_LIMIT;
  const hideTest = opts.hideOwnerTest !== false;
  const testIds = new Set(opts.testUserIds ?? TEST_USER_IDS);
  const alle: LetzterEintrag[] = [];

  for (const r of roh.projekte ?? []) {
    const clerkId = str(r.user_clerk_id);
    // Kanal: Inhaltstyp der neuesten `generated_content`-Zeile, sonst der erste
    // Eintrag aus `content_types`, sonst „Projekt" (Schlüssel `projekt`).
    const kanal =
      str(r.gc_content_type).trim() || kanalAusContentTypes(r.content_types) || 'projekt';
    alle.push({
      quelleId: `p:${idText(r.id)}`,
      zeit: isoOf(r.created_at),
      kanal,
      titel: str(r.title).trim() || str(r.product_idea).trim(),
      auszug: kuerzen(str(r.gc_title), AUSZUG_MAX_ZEICHEN),
      istTest: testIds.has(clerkId),
      quelle: 'projekt',
      details: null,
      vorschau: null,
    });
  }

  for (const r of roh.pakete ?? []) {
    const clerkId = str(r.clerk_id);
    const stilRoh = r.hintergrund_stil;
    alle.push({
      quelleId: `k:${idText(r.id)}`,
      zeit: isoOf(r.created_at),
      kanal: 'komplettpaket',
      titel: str(r.produkt_idee).trim(),
      auszug: '',
      istTest: testIds.has(clerkId),
      quelle: 'paket',
      details: {
        pinAnzahl: zahlOderNull(r.pin_anzahl),
        mockupHinweis: str(r.mockup_hinweis).trim() || null,
        hintergrundStil: istHintergrundStil(stilRoh) ? stilRoh : null,
      },
      vorschau: null,
    });
  }

  for (const r of roh.bilder ?? []) {
    const clerkId = str(r.user_clerk_id);
    alle.push({
      quelleId: `i:${idText(r.id)}`,
      zeit: isoOf(r.created_at),
      kanal: 'image_studio',
      titel: kuerzen(str(r.prompt), AUSZUG_MAX_ZEICHEN),
      auszug: str(r.aspect_ratio).trim(),
      istTest: testIds.has(clerkId),
      quelle: 'bild',
      details: null,
      vorschau: null,
    });
  }

  const gefiltert = hideTest ? alle.filter((e) => !e.istTest) : alle;
  // Neueste zuerst; bei gleicher Zeit deterministisch über den Zeilenschlüssel.
  gefiltert.sort((a, b) => b.zeit.localeCompare(a.zeit) || b.quelleId.localeCompare(a.quelleId));
  return gefiltert.slice(0, limit);
}

// ── Vorschaubild (nur Komplettpaket, kein KI-Aufruf, 0 €) ────────────────────

/**
 * Bild-Data-URL → kleines JPEG-Thumbnail als data-URL (≤ `THUMB_MAX_BYTES`).
 * `null`, wenn die Quelle kein lesbares Bild ist oder das Thumbnail zu groß
 * bliebe — dann bleibt das Vorschaufeld leer (fail-open, nie ein Fehler).
 */
export async function thumbAusDataUrl(dataUrl: string): Promise<string | null> {
  try {
    const parsed = parseImageDataUrl(dataUrl);
    if (!parsed) return null;
    const sharp = await loadSharp();
    const jpeg = await sharp(Buffer.from(parsed.base64, 'base64'))
      .resize({ width: THUMB_BREITE, withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 70 })
      .toBuffer();
    if (jpeg.length > THUMB_MAX_BYTES) return null;
    return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
  } catch (err) {
    console.error('[admin-letzte-projekte] Vorschaubild fehlgeschlagen:', (err as Error).message);
    return null;
  }
}

// ── Lesen (drei billige Abfragen, je Quelle fail-open) ───────────────────────

async function quelle(
  fn: () => Promise<Record<string, unknown>[]>,
): Promise<Record<string, unknown>[]> {
  try {
    const rows = await fn();
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    console.error('[admin-letzte-projekte] Quelle fehlgeschlagen:', (err as Error).message);
    return [];
  }
}

export async function liesLetzteEintraege(
  sql: LetzteEintraegeSql,
  opts: LetzteEintraegeOptionen & { thumb?: (dataUrl: string) => Promise<string | null> } = {},
): Promise<LetzterEintrag[]> {
  const n = typeof opts.limit === 'number' && opts.limit > 0 ? Math.floor(opts.limit) : LETZTE_EINTRAEGE_LIMIT;

  const projekte = await quelle(() => sql`
    SELECT p.id, p.title, p.product_idea, p.content_types, p.created_at,
           u.clerk_id AS user_clerk_id,
           gc.content_type AS gc_content_type,
           gc.title AS gc_title
    FROM projects p
    LEFT JOIN users u ON u.id = p.user_id
    LEFT JOIN LATERAL (
      SELECT g.content_type, g.title
      FROM generated_content g
      WHERE g.project_id = p.id
      ORDER BY g.created_at DESC, g.id DESC
      LIMIT 1
    ) gc ON TRUE
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT ${n}::int
  `);

  const pakete = await quelle(() => sql`
    SELECT id, clerk_id, produkt_idee, created_at,
           CASE WHEN jsonb_typeof(paket->'pins') = 'array'
                THEN jsonb_array_length(paket->'pins') ELSE NULL END AS pin_anzahl,
           paket->>'mockupHinweis' AS mockup_hinweis,
           paket->>'hintergrundStil' AS hintergrund_stil
    FROM paket_runs
    ORDER BY created_at DESC, id DESC
    LIMIT ${n}::int
  `);

  const bilder = await quelle(() => sql`
    SELECT g.id, g.created_at, g.prompt, g.aspect_ratio,
           u.clerk_id AS user_clerk_id
    FROM generated_images g
    LEFT JOIN users u ON u.id = g.user_id
    WHERE g.deleted_at IS NULL
    ORDER BY g.created_at DESC, g.id DESC
    LIMIT ${n}::int
  `);

  const eintraege = baueLetzteEintraege({ projekte, pakete, bilder }, opts);

  // Vorschaubilder erst NACH der Auswahl — nur für die Komplettpaket-Zeilen,
  // die wirklich in der Liste stehen (kein Multi-MB-JSON im Antwortkörper).
  const paketIds = eintraege
    .filter((e) => e.quelle === 'paket')
    .map((e) => Number(e.quelleId.slice(2)))
    .filter((id) => Number.isInteger(id) && id > 0);
  if (paketIds.length === 0) return eintraege;

  try {
    // Szenen-Bild (mit KI-Hintergrund) ist das Bild, aus dem die Pins entstehen;
    // sonst das Originalfoto. Genau EINE Spalte wandert über die Leitung.
    const bilderRows = await sql`
      SELECT id, COALESCE(NULLIF(paket->>'szeneBild', ''), paket->>'bild') AS quelle
      FROM paket_runs
      WHERE id = ANY(${paketIds}::bigint[])
    `;
    const thumb = opts.thumb ?? thumbAusDataUrl;
    const byId = new Map<string, string>();
    for (const b of bilderRows) {
      const id = idText(b.id);
      const quelleText = str(b.quelle);
      if (!id || !quelleText) continue;
      const klein = await thumb(quelleText);
      if (klein) byId.set(`k:${id}`, klein);
    }
    if (byId.size === 0) return eintraege;
    return eintraege.map((e) => (e.vorschau ? e : { ...e, vorschau: byId.get(e.quelleId) ?? null }));
  } catch (err) {
    console.error('[admin-letzte-projekte] Vorschaubilder fehlgeschlagen:', (err as Error).message);
    return eintraege;
  }
}
