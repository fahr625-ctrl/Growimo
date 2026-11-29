// ─────────────────────────────────────────────────────────────────────────────
// Etsy-Ergebnis: NUR Titel, Beschreibung und die 13 Tags (Owner-Auftrag 2026-11-26)
// ─────────────────────────────────────────────────────────────────────────────
// Der Etsy-Prompt liefert 22 Sektionen (Kurzbeschreibung, Keywords, Facebook-,
// Instagram-Beiträge, Bildprompt, FAQ …). Der Owner will im Etsy-Generator
// ausschließlich das fertige Listing sehen: Titel, vollständige Beschreibung,
// genau 13 gültige Tags. Die übrigen Sektionen bleiben im Body gespeichert
// (nichts wird gelöscht) — sie werden nur nicht mehr gerendert.
//
// Diese Datei liest den Body deshalb NICHT über den generischen
// `parseSections`-Helfer aus QuickGenerator: der verwirft jede Überschrift mit
// Bindestrich als Aufzählungspunkt — „3. Vollständige Etsy-Beschreibung" und
// „4. 13 Etsy-Tags" fielen dadurch in die Kurzbeschreibung. Hier wird an der
// Nummerierung geschnitten, unabhängig von Bindestrichen.

import { ETSY_TAG_COUNT, etsyTagFallbacks, sanitizeEtsyTags } from '~/lib/etsy-tags';

export interface EtsyErgebnis {
  titel: string;
  beschreibung: string;
  tags: string[];
}

interface Abschnitt {
  nummer: number;
  titel: string;
  inhalt: string;
}

/** Body an den nummerierten Überschriften („1. SEO-Titel") in Abschnitte teilen. */
export function splitEtsyAbschnitte(body: string): Abschnitt[] {
  const lines = String(body ?? '').split('\n');
  const out: Abschnitt[] = [];
  let current: Abschnitt | null = null;
  for (const line of lines) {
    const m = line.match(/^\s*(\d{1,2})\s*[.)]\s+(\S.{2,119})$/);
    if (m) {
      if (current) out.push(current);
      current = { nummer: Number(m[1]), titel: m[2].trim(), inhalt: '' };
    } else if (current) {
      current.inhalt += (current.inhalt ? '\n' : '') + line;
    }
  }
  if (current) out.push(current);
  return out.map((s) => ({ ...s, inhalt: s.inhalt.trim() }));
}

/** Rohe Tag-Zeile („a, b, c") in eine Liste zerlegen. */
export function etsyTagsAusZeile(zeile: string): string[] {
  return String(zeile ?? '')
    .split(/[,;\n]/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

/**
 * Fertiges Etsy-Ergebnis aus dem Generierungs-Ergebnis lesen.
 *  · Titel        = `result.title` (Server-Parser, Sektion 1), sonst Sektion 1
 *  · Beschreibung = Sektion „Vollständige Etsy-Beschreibung" (NICHT die
 *                   Kurzbeschreibung)
 *  · Tags         = `metadata.tags` (server-seitig schon geprüft), sonst die
 *                   Tag-Zeile aus Sektion 4 — in JEDEM Fall durch
 *                   `sanitizeEtsyTags` (≤ 20 Zeichen, max. 13, keine Duplikate)
 */
export function parseEtsyErgebnis(result: {
  title?: string;
  body?: string;
  metadata?: unknown;
}): EtsyErgebnis {
  const body = result.body ?? '';
  const abschnitte = splitEtsyAbschnitte(body);
  const nachNummer = (n: number): Abschnitt | null => abschnitte.find((a) => a.nummer === n) ?? null;

  const titelAbschnitt = nachNummer(1);
  const titel =
    (result.title ?? '').trim() ||
    titelAbschnitt?.inhalt.split('\n')[0]?.trim() ||
    'Etsy-Listing';

  const beschreibungAbschnitt =
    nachNummer(3) ??
    abschnitte.find((a) => /beschreibung/i.test(a.titel) && !/kurz/i.test(a.titel)) ??
    null;
  const beschreibung = (beschreibungAbschnitt?.inhalt ?? '').trim();

  const meta = (result.metadata ?? {}) as Record<string, unknown>;
  const tagAbschnitt = nachNummer(4);
  const rohZeile = tagAbschnitt
    ? (tagAbschnitt.inhalt.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '')
    : '';
  const rohTags: string[] =
    Array.isArray(meta.tags) && meta.tags.length > 0
      ? meta.tags.filter((t): t is string => typeof t === 'string')
      : etsyTagsAusZeile(rohZeile);

  const tags = sanitizeEtsyTags(
    rohTags,
    etsyTagFallbacks({
      focusKeywords: meta.focusKeywords,
      category: meta.category,
      style: meta.style,
      title: titel,
    }),
  );

  return { titel, beschreibung, tags };
}

/** Sind es wirklich genau 13 gültige Tags? (ehrliche Anzeige, kein grüner Status) */
export function etsyTagsVollstaendig(tags: readonly string[]): boolean {
  return tags.length === ETSY_TAG_COUNT;
}
