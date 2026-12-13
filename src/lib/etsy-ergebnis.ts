// ─────────────────────────────────────────────────────────────────────────────
// Etsy-Ergebnis: Titel (seit 2026-12-13 zwei), Beschreibung, 13 Tags
// ─────────────────────────────────────────────────────────────────────────────
// Der Etsy-Prompt liefert 22 Sektionen (Kurzbeschreibung, Keywords, Facebook-,
// Instagram-Beiträge, Bildprompt, FAQ …). Der Owner will im Etsy-Generator
// ausschließlich das fertige Listing sehen: die Titel, die vollständige
// Beschreibung und genau 13 gültige Tags. Die übrigen Sektionen bleiben im Body
// gespeichert (nichts wird gelöscht) — sie werden nur nicht mehr gerendert.
//
// Stufe 1 (Owner-Freigabe 2026-12-13): Sektion 1 liefert ZWEI Titel mit
// unterschiedlicher Suchintention — „1a) Fokus Anlass/Geschenk" und
// „1b) Fokus Stil/Material/Nutzen". Der Parser liest beide und kommt mit einem
// einzelnen Titel weiter (ältere Listings, Paket-Pfad, Modellantwort ohne 1b).
//
// Diese Datei liest den Body deshalb NICHT über den generischen
// `parseSections`-Helfer aus QuickGenerator: der verwirft jede Überschrift mit
// Bindestrich als Aufzählungspunkt — „3. Vollständige Etsy-Beschreibung" und
// „4. 13 Etsy-Tags" fielen dadurch in die Kurzbeschreibung. Hier wird an der
// Nummerierung geschnitten, unabhängig von Bindestrichen.

import { ETSY_TAG_COUNT, etsyTagsOhneTitelWiederholung } from '~/lib/etsy-tags';

export interface EtsyErgebnis {
  /** Titel 1 — Suchintention Anlass/Geschenk (der Haupttitel). */
  titel: string;
  /** Titel 2 — Suchintention Stil/Material/Nutzen; '' wenn (noch) nicht geliefert. */
  titelStil: string;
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

/** Überschrift-Zeile eines Titels: „1a)", „1a.", „1 b)", „1. SEO-Titel". */
const TITEL_ZEILE = /^\s*1\s*([ab])?\s*[.)]\s*(.*)$/i;

function saeubern(wert: string): string {
  return String(wert ?? '')
    .replace(/^["'„“‚‘»«*_]+|["'“”‚‘»«*_]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Beide Titel aus dem Body lesen — unabhängig davon, ob das Modell sie als
 * eigene Überschriften („1a. SEO-Titel – Fokus Anlass/Geschenk") oder als
 * Unterzeilen in Sektion 1 („1a) Fokus Anlass/Geschenk: <Titel>") schreibt.
 * `plain` ist die alte Ein-Titel-Form („1. SEO-Titel" + Titel in der Zeile
 * darunter) und hält ältere Listings und den Paket-Pfad am Laufen.
 */
export function etsyTitelAusBody(body: string): { anlass: string; stil: string; plain: string } {
  const lines = String(body ?? '').split('\n').map((l) => l.trim());
  let anlass = '';
  let stil = '';
  let plain = '';

  const wertAb = (rest: string, index: number): string => {
    const doppelpunkt = rest.search(/[:：]/);
    if (doppelpunkt >= 0) {
      const inline = rest.slice(doppelpunkt + 1).trim();
      if (inline) return saeubern(inline);
    }
    // Nächste nicht-leere Zeile, aber keine weitere Überschrift.
    for (let j = index + 1; j < lines.length; j++) {
      const next = lines[j];
      if (!next) continue;
      if (TITEL_ZEILE.test(next)) return '';
      return saeubern(next);
    }
    return '';
  };

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(TITEL_ZEILE);
    if (!m) continue;
    const buchstabe = (m[1] ?? '').toLowerCase();
    const wert = wertAb(m[2] ?? '', i);
    if (!wert) continue;
    if (buchstabe === 'a') {
      if (!anlass) anlass = wert;
    } else if (buchstabe === 'b') {
      if (!stil) stil = wert;
    } else if (!plain) {
      plain = wert;
    }
  }
  return { anlass, stil, plain };
}

/**
 * Fertiges Etsy-Ergebnis aus dem Generierungs-Ergebnis lesen.
 *  · Titel        = `result.title` (Server-Parser, Titel 1a), sonst Titel 1a
 *                   aus dem Body, sonst die alte Ein-Titel-Form
 *  · Titel 2      = `metadata.etsyTitelStil` (Server-Parser), sonst Titel 1b aus
 *                   dem Body — '' heißt: nur ein Titel vorhanden
 *  · Beschreibung = Sektion „Vollständige Etsy-Beschreibung" (NICHT die
 *                   Kurzbeschreibung)
 *  · Tags         = `metadata.tags` (server-seitig schon geprüft), sonst die
 *                   Tag-Zeile aus Sektion 4 — in JEDEM Fall durch
 *                   `sanitizeEtsyTags` (≤ 20 Zeichen, max. 13, keine Duplikate)
 *                   und ohne Tags, die im Titel schon als Wort stehen.
 */
export function parseEtsyErgebnis(result: {
  title?: string;
  body?: string;
  metadata?: unknown;
}): EtsyErgebnis {
  const body = result.body ?? '';
  const abschnitte = splitEtsyAbschnitte(body);
  const nachNummer = (n: number): Abschnitt | null => abschnitte.find((a) => a.nummer === n) ?? null;
  const meta = (result.metadata ?? {}) as Record<string, unknown>;

  const ausBody = etsyTitelAusBody(body);
  const metaTitelAnlass =
    typeof meta.etsyTitelAnlass === 'string' ? saeubern(meta.etsyTitelAnlass) : '';
  const metaTitelStil = typeof meta.etsyTitelStil === 'string' ? saeubern(meta.etsyTitelStil) : '';

  const titel =
    (result.title ?? '').trim() ||
    metaTitelAnlass ||
    ausBody.anlass ||
    ausBody.plain ||
    'Etsy-Listing';
  const titelStil = metaTitelStil || ausBody.stil;

  const beschreibungAbschnitt =
    nachNummer(3) ??
    abschnitte.find((a) => /beschreibung/i.test(a.titel) && !/kurz/i.test(a.titel)) ??
    null;
  const beschreibung = (beschreibungAbschnitt?.inhalt ?? '').trim();

  const tagAbschnitt = nachNummer(4);
  const rohZeile = tagAbschnitt
    ? (tagAbschnitt.inhalt.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '')
    : '';
  const rohTags: string[] =
    Array.isArray(meta.tags) && meta.tags.length > 0
      ? meta.tags.filter((t): t is string => typeof t === 'string')
      : etsyTagsAusZeile(rohZeile);

  const fallbackEingabe = {
    // Fokus- UND Longtail-Keywords als Füll-Material — sonst reicht der Vorrat
    // für 13 Titel-freie Tags oft nicht.
    focusKeywords: [
      ...(Array.isArray(meta.focusKeywords) ? meta.focusKeywords : []),
      ...(Array.isArray(meta.longtailKeywords) ? meta.longtailKeywords : []),
    ],
    category: meta.category,
    style: meta.style,
    title: titelStil || undefined,
  };
  const tags = etsyTagsOhneTitelWiederholung(rohTags, titel, fallbackEingabe);

  return { titel, titelStil, beschreibung, tags };
}

/** Sind es wirklich genau 13 gültige Tags? (ehrliche Anzeige, kein grüner Status) */
export function etsyTagsVollstaendig(tags: readonly string[]): boolean {
  return tags.length === ETSY_TAG_COUNT;
}
