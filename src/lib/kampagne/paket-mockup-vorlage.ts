// ─────────────────────────────────────────────────────────────────────────────
// Paket-Mockup: Vorlage nach Produktart (Owner-Auftrag 2026-12-26)
// ─────────────────────────────────────────────────────────────────────────────
// Der Wandrahmen passte nur für Poster/Drucke/Karten — eine Tasse landete im
// Bilderrahmen. Diese Datei ordnet eine Produkt-Idee deterministisch einer
// Produktart zu (Stichwortlisten mit Wortgrenzen, KEIN Modellaufruf, 0 €) und
// wählt daraus die Mockup-Vorlage:
//
//   Tasse / Becher            → 'tasse-griff-rechts' (Griffrichtung ist aus dem
//                               Text nicht ableitbar; Standard = rechts)
//   Poster / Druck / Karte    → 'poster-schwarz-passepartout' (wie bisher)
//   alles andere              → keine Vorlage ⇒ kein Mockup, Hinweis
//                               `keine_vorlage` (ehrlich statt falsch gerahmt)
//
// Reihenfolge: erst Tasse/Becher, dann Poster/Druck/Karte, sonst „keine".
// Ein KI-Lifestyle-Bild gibt es ausdrücklich NICHT (bezahlter Aufruf pro Lauf,
// braucht eine eigene Owner-Freigabe).
//
// Wortgrenzen: deutsche Komposita hängen zusammen („Kaffeebecher",
// „Kunstdruck", „Adventskalender-Printables"). Deshalb wird pro Stichwort
// festgelegt, an welcher Stelle eines Wortes es stehen darf:
//   'anfang' = Wort beginnt damit (Plural/Anhängsel erlaubt: „Tasse" → „Tassen")
//   'ende'   = Wort endet damit (Kompositum davor erlaubt: „Kunst"+"druck")
//   'beides' = Anfang oder Ende (nicht irgendwo in der Mitte)
// ─────────────────────────────────────────────────────────────────────────────

import type { MockupVorlageId } from '~/lib/mockup/vorlagen';

/** Fallback-Vorlage für Alt-Zeilen ohne gespeicherte Vorlage (bisheriges Verhalten). */
export const PAKET_MOCKUP_VORLAGE_FALLBACK: MockupVorlageId = 'poster-schwarz-passepartout';

/** Standard-Tassen-Vorlage (Griffrichtung steht nicht im Text). */
export const PAKET_MOCKUP_VORLAGE_TASSE: MockupVorlageId = 'tasse-griff-rechts';

export type PaketProduktart = 'tasse' | 'poster' | 'keine';

type Stelle = 'anfang' | 'ende' | 'beides';

interface Stichwort {
  wort: string;
  stelle: Stelle;
}

/** Tasse / Becher — zuerst geprüft (eine Tasse kann „Print" im Motiv tragen). */
const STICHWORTE_TASSE: readonly Stichwort[] = [
  { wort: 'tasse', stelle: 'beides' }, // Tasse, Tassen, Kaffeetasse, Teetasse, Suppentasse
  { wort: 'tassen', stelle: 'beides' }, // Tassen-Set, Kaffeetassen
  { wort: 'becher', stelle: 'beides' }, // Becher, Kaffeebecher, Becherglas, Trinkbecher
  { wort: 'henkelbecher', stelle: 'beides' },
  { wort: 'mug', stelle: 'beides' }, // engl. Mug / Mugs
];

/** Poster / Kunstdruck / Karte. */
const STICHWORTE_POSTER: readonly Stichwort[] = [
  { wort: 'poster', stelle: 'beides' }, // Poster, Wandposter, Poster-Set
  { wort: 'plakat', stelle: 'beides' }, // Plakat, Wandplakat
  { wort: 'print', stelle: 'beides' }, // Print, Printables, Kunstprint
  { wort: 'druck', stelle: 'ende' }, // Druck, Kunstdruck, Fine-Art-Druck (nicht „Druckverschluss")
  { wort: 'karte', stelle: 'beides' }, // Karte, Karten, Postkarte, Kartenset
  { wort: 'karten', stelle: 'beides' }, // Karten-Set, Postkarten
  { wort: 'leinwand', stelle: 'beides' }, // Leinwand, Leinwanddruck
  { wort: 'wandbild', stelle: 'beides' }, // Wandbild, Wandbilder
];

/** Text in Wörter zerlegen (Kleinschreibung, Bindestriche/Satzzeichen trennen). */
function woerter(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-zäöüß0-9]+/u)
    .filter((w) => w.length > 0);
}

function trifft(wort: string, stichwort: Stichwort): boolean {
  switch (stichwort.stelle) {
    case 'anfang':
      return wort.startsWith(stichwort.wort);
    case 'ende':
      return wort.endsWith(stichwort.wort);
    case 'beides':
      return wort.startsWith(stichwort.wort) || wort.endsWith(stichwort.wort);
  }
}

function enthaelt(text: string, liste: readonly Stichwort[]): boolean {
  const ws = woerter(text);
  return liste.some((stichwort) => ws.some((w) => trifft(w, stichwort)));
}

/**
 * Produktart aus Produkt-Idee (und optional dem Etsy-Titel) — deterministisch,
 * ohne Modellaufruf. Reihenfolge: Tasse/Becher → Poster/Druck/Karte → keine.
 */
export function produktartErkennen(produktIdee: string, etsyTitel?: string | null): PaketProduktart {
  const text = `${produktIdee ?? ''} ${etsyTitel ?? ''}`.trim();
  if (!text) return 'keine';
  if (enthaelt(text, STICHWORTE_TASSE)) return 'tasse';
  if (enthaelt(text, STICHWORTE_POSTER)) return 'poster';
  return 'keine';
}

/**
 * Mockup-Vorlage zur Produktart. `null` = es gibt keine passende Vorlage, das
 * Mockup bleibt aus (Hinweis `keine_vorlage`) — statt das Produkt falsch zu
 * rahmen.
 */
export function mockupVorlageFuer(art: PaketProduktart): MockupVorlageId | null {
  if (art === 'tasse') return PAKET_MOCKUP_VORLAGE_TASSE;
  if (art === 'poster') return PAKET_MOCKUP_VORLAGE_FALLBACK;
  return null;
}

/** Kurzform: Produkt-Idee (+ Etsy-Titel) → Vorlage oder null. */
export function waehleMockupVorlage(
  produktIdee: string,
  etsyTitel?: string | null,
): MockupVorlageId | null {
  return mockupVorlageFuer(produktartErkennen(produktIdee, etsyTitel));
}
