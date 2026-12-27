// ─────────────────────────────────────────────────────────────────────────────
// Modul 2 (2026-12-01) — 1-Klick-Kampagnen-Paket: Typen, Grenzen, Prüfung
// ─────────────────────────────────────────────────────────────────────────────
// Ein Lauf ergibt ein KOMPLETTES Paket: 1 Etsy-Titel, 1 Etsy-Beschreibung,
// genau 13 geprüfte Etsy-Tags, 3 Pinterest-Pins mit je eigenem Titel,
// Beschreibung und Keywords — und (nur mit Foto) ein Mockup als Komposition.
//
// Diese Datei ist PUR (kein Netz, keine DB, kein React): sie prüft und korrigiert
// die Modellantwort. Die harten Grenzen werden HIER durchgesetzt, nicht im Prompt
// (Auftrag Stufe B): Titel ≤ 140, Beschreibung ≤ 900, Pin-Titel ≤ 100,
// Pin-Beschreibung ≤ 500, genau 13 Tags, jeder Tag ≤ 20 Zeichen.
//
// Grundsätze:
//   • Kürzen nur an der Wortgrenze — nie mitten im Wort.
//   • Nie auffüllen: fehlt ein Tag, wird KEIN Begriff erfunden. Fehlende
//     Positionen kommen höchstens aus Begriffen, die die KI im selben Lauf
//     selbst geliefert hat (Titel-Segmente, Pin-Keywords).
//   • Jede Korrektur wird als Hinweis zurückgegeben (Feld + Grund), damit das
//     Ergebnis nichts verschweigt.
// ─────────────────────────────────────────────────────────────────────────────

import { ETSY_TAG_COUNT, ETSY_TAG_MAX_CHARS, normalizeEtsyTag, sanitizeEtsyTags } from '~/lib/etsy-tags';
import { PIN_DESCRIPTION_MAX, PIN_HEADLINE_MAX, PIN_SUBLINE_MAX, PIN_TITLE_MAX, clip, clean, type PinDraft } from './pin-drafts';
import { PIN_HEIGHT, PIN_WIDTH, designDefaults, type PinLayoutId } from './pin-render';

/** Pin-Maße für die Anzeige im Browser (kein Servercode im Client-Graphen). */
export const PAKET_PIN_GROESSE = { breite: PIN_WIDTH, hoehe: PIN_HEIGHT };

/**
 * Preis eines kompletten Pakets in Einheiten — EINE Quelle für die Anzeige VOR
 * dem Klick und für die Buchung (Owner-Entscheidung 01.12., erweitert 27.12.):
 * ohne Foto 3 Einheiten (das KI-Produktbild wird zusätzlich erzeugt), mit Foto
 * 2 Einheiten, mit Foto UND KI-Hintergrund-Stil 3 Einheiten (dann entsteht EIN
 * KI-Szenenbild für die Pins — Owner-Entscheid 27.12.2026).
 * Anzeige und Buchung rufen ausschließlich diese Funktion auf, damit die Zahl
 * vor dem Klick und die abgebuchte Zahl nicht auseinanderlaufen können.
 */
export function paketEinheiten(hatFoto: boolean, mitStil = false): number {
  return hatFoto ? (mitStil ? 3 : 2) : 3;
}

/** Erwartete Dauer für den Hinweis vor dem Klick (gemessen: 30–40 s). */
export const PAKET_DAUER_TEXT = 'meist 30–60 Sekunden';

/**
 * Obergrenze des gespeicherten Produktbilds (Binärbytes, vor Base64) —
 * Speicherform ab 2026-12-02: die Pins werden beim Laden daraus neu gerendert.
 * Eine `paket_runs`-Zeile soll dadurch ≤ 1 MB bleiben.
 */
export const PAKET_PRODUKTBILD_MAX_BYTES = 400 * 1024;

export const PAKET_LIMITS = {
  /** Etsy-Titel (Etsy-Grenze, Auftrag Stufe B). */
  titel: 140,
  /** Etsy-Beschreibung: hartes Maximum aus `e29cc4c`. */
  beschreibung: 900,
  tags: ETSY_TAG_COUNT,
  tagZeichen: ETSY_TAG_MAX_CHARS,
  /** Pinterest-Titel je Pin. */
  pinTitel: 100,
  /** Pinterest-Beschreibung je Pin (Auftrag Modul 2 — strenger als die 800 von Pinterest). */
  pinBeschreibung: 500,
  /** Keywords je Pin. */
  pinKeywords: 8,
  keywordZeichen: 40,
  /** Overlay-Text auf dem Pin (kurz — er muss aufs Bild passen). */
  overlay: 60,
  unterzeile: 70,
  produktIdeeMin: 3,
  produktIdeeMax: 600,
} as const;

/**
 * Drei UNTERSCHIEDLICHE Designs aus den fünf vorhandenen (Auftrag Stufe A):
 * zwei ruhige (Editorial, Galerie) und ein auffälliges (Kontrast) — so sehen die
 * drei Pins auch als Galerie verschieden aus.
 */
export const PAKET_DESIGNS: PinLayoutId[] = ['editorial-serif', 'galerie-plaque', 'kontrast-ribbon'];

/** Feldschlüssel für die Hinweise (die Oberfläche übersetzt sie). */
export type PaketFeld =
  | 'etsy.titel'
  | 'etsy.beschreibung'
  | 'etsy.tags'
  | 'pin.titel'
  | 'pin.beschreibung'
  | 'pin.keywords'
  | 'pin.overlay';

export type PaketHinweisCode = 'gekuerzt' | 'ersetzt' | 'ergaenzt' | 'unvollstaendig';

export interface PaketHinweis {
  feld: PaketFeld;
  code: PaketHinweisCode;
  /** Betroffener Pin (1-basiert) oder null für Etsy-Felder. */
  pin: number | null;
  /** Zusatzzahl (z. B. „nur 11 von 13 Tags"). */
  anzahl: number | null;
}

export interface PaketEtsy {
  titel: string;
  beschreibung: string;
  /** Genau 13 gültige Tags (≤ 20 Zeichen) — so viele, wie belegbar sind. */
  tags: string[];
  /** Dieselben Tags als kommagetrennter String (Auftrag Stufe B). */
  tagsText: string;
}

export interface PaketPin {
  /** 1-basiert („Pin 1"). */
  index: number;
  design: PinLayoutId;
  /** Overlay-Haupttext auf dem Pin. */
  overlay: string;
  /** Overlay-Unterzeile (darf leer sein). */
  unterzeile: string;
  titel: string;
  beschreibung: string;
  keywords: string[];
}

export interface PaketText {
  etsy: PaketEtsy;
  pins: PaketPin[];
  hinweise: PaketHinweis[];
}

export type PaketPruefung =
  | { ok: true; paket: PaketText }
  | { ok: false; fehler: string[] };

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function hinweis(
  feld: PaketFeld,
  code: PaketHinweisCode,
  pin: number | null = null,
  anzahl: number | null = null,
): PaketHinweis {
  return { feld, code, pin, anzahl };
}

/** Auf `max` Zeichen kürzen; `gekuerzt` ist true, wenn wirklich gekürzt wurde. */
function cut(text: string, max: number): { text: string; gekuerzt: boolean } {
  const value = clean(text);
  if (value.length <= max) return { text: value, gekuerzt: false };
  return { text: clip(value, max), gekuerzt: true };
}

// ── Plattformname raus aus Produkttexten (Owner-Test 2026-12-03) ──────────────
// Der System-Prompt verbietet „Growimo" in den Texten — Prompt ist aber Bitte,
// das Backend ist Pflicht. Deshalb wird der Plattformname HIER entfernt: „von
// Growimo" verschwindet samt Präposition, danach werden doppelte Leerzeichen und
// verwaiste Satzzeichen aufgeräumt. Jede Entfernung wird als Hinweis gemeldet
// (nichts wird still verändert).
const PLATTFORM_MUSTER = /growimo(?:\.app)?/gi;
const PLATTFORM_PRUEFUNG = /growimo(?:\.app)?/i;

export function ohnePlattformName(wert: string): { text: string; ersetzt: boolean } {
  const value = wert ?? '';
  if (!PLATTFORM_PRUEFUNG.test(value)) return { text: value, ersetzt: false };
  let out = value.replace(PLATTFORM_MUSTER, ' ');
  // Zurückbleibende Präposition („von ", „bei ", „by ") fällt mit weg.
  out = out.replace(/\b(von|bei|für|fuer|durch|mit|by|from|at)\s+(?=[\s,.;:!?–—-]|$)/gi, ' ');
  out = out
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([,;:])(\s*[,;:])+/g, '$1')
    .replace(/^[\s,;:–—-]+/, '')
    .replace(/[\s,;:–—-]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return { text: out, ersetzt: out !== value.trim() };
}

function keywordList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const kw = ohnePlattformName(clean(item)).text.slice(0, PAKET_LIMITS.keywordZeichen).trim();
    if (!kw) continue;
    const key = kw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(kw);
    if (out.length >= PAKET_LIMITS.pinKeywords) break;
  }
  return out;
}

/** Kurzer Overlay-Text aus dem Pin-Titel ableiten (kein neuer Inhalt, nur Kürzung). */
function overlayFromTitle(titel: string): string {
  const value = clean(titel);
  if (!value) return '';
  const firstClause = value.split(/[.!?–—|·:]/)[0]?.trim() ?? value;
  return cut(firstClause || value, PAKET_LIMITS.overlay).text;
}

/**
 * Modellantwort prüfen und auf die harten Grenzen bringen. Gibt entweder das
 * fertige Paket (mit Hinweisen, was korrigiert wurde) oder die Felder, die
 * fehlen — dann entsteht KEIN Paket (fail-closed, keine Buchung).
 */
export function normalizePaket(raw: unknown): PaketPruefung {
  const fehler: string[] = [];
  const hinweise: PaketHinweis[] = [];
  const source = (raw ?? {}) as Record<string, unknown>;

  // ── Etsy ───────────────────────────────────────────────────────────────────
  const etsyRaw = (source.etsy ?? {}) as Record<string, unknown>;
  const titelOhnePlattform = ohnePlattformName(str(etsyRaw.titel));
  const titelCut = cut(titelOhnePlattform.text, PAKET_LIMITS.titel);
  if (!titelCut.text) fehler.push('etsy_titel');
  else if (titelOhnePlattform.ersetzt) hinweise.push(hinweis('etsy.titel', 'ersetzt'));
  else if (titelCut.gekuerzt) hinweise.push(hinweis('etsy.titel', 'gekuerzt'));

  const beschreibungOhnePlattform = ohnePlattformName(str(etsyRaw.beschreibung));
  const beschreibungCut = cut(beschreibungOhnePlattform.text, PAKET_LIMITS.beschreibung);
  if (!beschreibungCut.text) fehler.push('etsy_beschreibung');
  else if (beschreibungOhnePlattform.ersetzt) hinweise.push(hinweis('etsy.beschreibung', 'ersetzt'));
  else if (beschreibungCut.gekuerzt) hinweise.push(hinweis('etsy.beschreibung', 'gekuerzt'));

  // ── Pins (genau 3) ─────────────────────────────────────────────────────────
  const pinsRaw = Array.isArray(source.pins) ? source.pins : [];
  const pins: PaketPin[] = [];
  for (let i = 0; i < PAKET_DESIGNS.length; i++) {
    const pinRaw = (pinsRaw[i] ?? {}) as Record<string, unknown>;
    const nr = i + 1;
    const titelOhnePlattform = ohnePlattformName(str(pinRaw.titel));
    const titel = cut(titelOhnePlattform.text, PAKET_LIMITS.pinTitel);
    if (!titel.text) {
      fehler.push(`pin_${nr}_titel`);
      continue;
    }
    if (titelOhnePlattform.ersetzt) hinweise.push(hinweis('pin.titel', 'ersetzt', nr));
    else if (titel.gekuerzt) hinweise.push(hinweis('pin.titel', 'gekuerzt', nr));

    const beschreibungOhnePlattform = ohnePlattformName(str(pinRaw.beschreibung));
    const beschreibung = cut(beschreibungOhnePlattform.text, PAKET_LIMITS.pinBeschreibung);
    if (!beschreibung.text) fehler.push(`pin_${nr}_beschreibung`);
    else if (beschreibungOhnePlattform.ersetzt) hinweise.push(hinweis('pin.beschreibung', 'ersetzt', nr));
    else if (beschreibung.gekuerzt) hinweise.push(hinweis('pin.beschreibung', 'gekuerzt', nr));

    const keywords = keywordList(pinRaw.keywords);
    if (keywords.length === 0) hinweise.push(hinweis('pin.keywords', 'unvollstaendig', nr));

    const overlayRaw = cut(ohnePlattformName(str(pinRaw.overlay)).text, PAKET_LIMITS.overlay);
    let overlay = overlayRaw.text;
    if (!overlay) {
      // Kein erfundenes Overlay: nur der gelieferte Pin-Titel, gekürzt.
      overlay = overlayFromTitle(titel.text);
      if (overlay) hinweise.push(hinweis('pin.overlay', 'ergaenzt', nr));
    } else if (overlayRaw.gekuerzt) {
      hinweise.push(hinweis('pin.overlay', 'gekuerzt', nr));
    }
    const unterzeile = cut(ohnePlattformName(str(pinRaw.unterzeile)).text, PAKET_LIMITS.unterzeile);

    pins.push({
      index: nr,
      design: PAKET_DESIGNS[i],
      overlay,
      unterzeile: unterzeile.text,
      titel: titel.text,
      beschreibung: beschreibung.text,
      keywords,
    });
  }

  // ── Tags: genau 13, jeder ≤ 20 Zeichen, nie aufgefüllt ─────────────────────
  const tagsRawRoh = Array.isArray(etsyRaw.tags) ? etsyRaw.tags.filter((t): t is string => typeof t === 'string') : [];
  // Auch in den Tags hat der Plattformname nichts verloren (`#growimo` & Co.).
  const tagsRaw = tagsRawRoh.map((tag) => ohnePlattformName(tag).text).filter((tag) => tag.length > 0);
  if (tagsRaw.length !== tagsRawRoh.length) hinweise.push(hinweis('etsy.tags', 'ersetzt'));
  const zuLang = tagsRaw.some((t) => clean(t).length > PAKET_LIMITS.tagZeichen);
  // Auffüllen NUR aus Begriffen desselben Laufs (Titel-Segmente, Pin-Keywords).
  const fallbacks: string[] = [
    ...titelCut.text.split(/[|·•]/).map((part) => part.trim()),
    ...titelCut.text.split(/\s[-–]\s/).map((part) => part.trim()),
    ...pins.flatMap((pin) => pin.keywords),
  ].filter(Boolean);
  const tags = sanitizeEtsyTags(tagsRaw, fallbacks);
  if (tags.length === 0) fehler.push('etsy_tags');
  if (zuLang) hinweise.push(hinweis('etsy.tags', 'gekuerzt'));
  if (tags.length > 0 && tags.length < PAKET_LIMITS.tags) {
    hinweise.push(hinweis('etsy.tags', 'unvollstaendig', null, tags.length));
  }

  if (fehler.length > 0) return { ok: false, fehler };

  return {
    ok: true,
    paket: {
      etsy: {
        titel: titelCut.text,
        beschreibung: beschreibungCut.text,
        tags,
        tagsText: tags.join(', '),
      },
      pins,
      hinweise,
    },
  };
}

/** Grenzen eines einzelnen Tags — für die Bearbeitung in der Oberfläche. */
export function tagIstGueltig(tag: string): boolean {
  const value = normalizeEtsyTag(tag);
  return value.length > 0 && value.length <= PAKET_LIMITS.tagZeichen;
}

/**
 * Paket-Pins in Pin-Entwürfe übersetzen (Renderer-Eingabe). Farben und
 * Ausrichtung kommen vom Design; Markenfarben/Schrift setzt der Aufrufer über
 * `brand` — hier wird nichts geraten.
 */
export function paketToPinDrafts(paket: PaketText): PinDraft[] {
  return paket.pins.map((pin) => {
    const design = designDefaults(pin.design);
    return {
      id: `pin-${pin.index}`,
      layout: pin.design,
      headline: cut(pin.overlay, PIN_HEADLINE_MAX).text,
      subline: cut(pin.unterzeile, PIN_SUBLINE_MAX).text,
      textColor: design.textColor,
      align: design.align,
      offsetY: 0,
      title: cut(pin.titel, PIN_TITLE_MAX).text,
      description: cut(pin.beschreibung, PIN_DESCRIPTION_MAX).text,
      keywords: pin.keywords,
    };
  });
}

/** Pin-Entwürfe (gespeichert/geladen) zurück in Paket-Pins — ohne KI, ohne Netz. */
export function pinDraftsToPaketPins(drafts: readonly PinDraft[]): PaketPin[] {
  return drafts.slice(0, PAKET_DESIGNS.length).map((draft, i) => ({
    index: i + 1,
    design: draft.layout,
    overlay: draft.headline,
    unterzeile: draft.subline,
    titel: draft.title,
    beschreibung: draft.description,
    keywords: Array.isArray(draft.keywords) ? draft.keywords.slice(0, PAKET_LIMITS.pinKeywords) : [],
  }));
}
