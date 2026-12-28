// ─────────────────────────────────────────────────────────────────────────────
// Paket-Mockup: Vorlage nach Produktart (Owner-Auftrag 2026-12-26,
// Owner-Regel 2026-12-28: Mockup NUR für flache 2D-Designs)
// ─────────────────────────────────────────────────────────────────────────────
// Der Wandrahmen passte nur für Poster/Drucke/Karten — eine Tasse landete im
// Bilderrahmen, und die Tassen-Vorlage druckte das Becher-Foto als Aufdruck auf
// eine Blanko-Tasse („eine Tasse auf der Tasse"). Owner-Regel seit 28.12.2026:
//
//   flaches 2D-Design (Poster, Kunstdruck, Karte, Spruch-Grafik, Leinwand …)
//                             → 'poster-schwarz-passepartout' (Wandrahmen)
//   physisches 3D-Objekt     → KEIN Mockup (Hinweis `keine_vorlage`)
//   alles Unklare            → KEIN Mockup (fail-closed: lieber keins als ein
//                              falsches)
//
// Diese Datei ordnet eine Produkt-Idee deterministisch einer Produktart zu
// (Stichwortlisten mit Wortgrenzen, KEIN Modellaufruf, 0 €) und wählt daraus
// die Mockup-Vorlage. Die Tassen-Vorlagen bleiben im Vorlagenkatalog
// (`src/lib/mockup/vorlagen.ts`) für den manuellen Mockup-Bereich `/app/mockups`
// — dort wählt der Nutzer die Vorlage selbst.
//
// Reihenfolge: erst 3D-/Gegenstands-Stichworte (sie schlagen die Poster-
// Stichworte, z. B. „Tasse mit Spruch"), dann 2D-/Poster-Stichworte, sonst
// „keine". Ein KI-Lifestyle-Bild gibt es ausdrücklich NICHT (bezahlter Aufruf
// pro Lauf, braucht eine eigene Owner-Freigabe).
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

/**
 * Vorlagen-Kennungen, die früher für physische 3D-Objekte vergeben wurden
 * (Tasse/Becher, 26.–28.12.2026). Gespeicherte Zeilen mit diesen Kennungen
 * werden beim Neuladen wie `keine_vorlage` behandelt — ausgeblendet, nicht
 * gelöscht (Owner-Regel 28.12.2026).
 */
export const PAKET_MOCKUP_VORLAGEN_3D_ALT: readonly string[] = [
  'tasse-griff-rechts',
  'tasse-griff-links',
];

export type PaketProduktart = 'poster' | 'keine';

type Stelle = 'anfang' | 'ende' | 'beides';

interface Stichwort {
  wort: string;
  stelle: Stelle;
}

/**
 * Physische 3D-Objekte — ZUERST geprüft: ein Becher kann „Poster-Motiv" im Text
 * tragen, eine Tasse „Spruch". Solche Produkte bekommen kein Mockup.
 */
const STICHWORTE_3D: readonly Stichwort[] = [
  { wort: 'tasse', stelle: 'beides' }, // Tasse, Tassen, Kaffeetasse, Teetasse, Suppentasse
  { wort: 'tassen', stelle: 'beides' }, // Tassen-Set, Kaffeetassen
  { wort: 'becher', stelle: 'beides' }, // Becher, Kaffeebecher, Becherglas, Trinkbecher
  { wort: 'henkelbecher', stelle: 'beides' },
  { wort: 'mug', stelle: 'beides' }, // engl. Mug / Mugs
  { wort: 'kerze', stelle: 'beides' }, // Kerze, Bienenwachskerze
  { wort: 'kerzen', stelle: 'beides' }, // Kerzen, Bienenwachskerzen
  { wort: 'vase', stelle: 'beides' }, // Vase, Vasen, Blumenvase
  { wort: 'vasen', stelle: 'beides' },
  { wort: 'schmuck', stelle: 'beides' },
  { wort: 'kette', stelle: 'beides' }, // Kette, Ketten, Halskette
  { wort: 'ketten', stelle: 'beides' },
  { wort: 'ohrring', stelle: 'beides' }, // Ohrring, Ohrringe, Ohrringen
  { wort: 'ohrringe', stelle: 'beides' },
  { wort: 'creolen', stelle: 'beides' }, // Creolen, Ohrcreolen
  { wort: 'creole', stelle: 'beides' },
  { wort: 'ring', stelle: 'beides' }, // Ring, Ringe, Ehering, Partnerring
  { wort: 'ringe', stelle: 'beides' },
  { wort: 'armband', stelle: 'beides' }, // Armband, Lederarmband
  { wort: 'armbänder', stelle: 'beides' },
  { wort: 'anhänger', stelle: 'beides' }, // Anhänger, Schlüsselanhänger
  { wort: 'kissen', stelle: 'beides' }, // Kissen, Kissenbezug, Sofakissen
  { wort: 'shirt', stelle: 'beides' }, // Shirt, T-Shirt, Shirts
  { wort: 'hoodie', stelle: 'beides' }, // Hoodie, Kapuzenhoodie
  { wort: 'beutel', stelle: 'beides' }, // Beutel, Jutebeutel, Turnbeutel
  { wort: 'tasche', stelle: 'beides' }, // Tasche, Taschen, Umhängetasche
  { wort: 'seife', stelle: 'beides' }, // Seife, Seifen, Naturseife
  { wort: 'schale', stelle: 'beides' }, // Schale, Keramikschale, Obstschale
  { wort: 'teller', stelle: 'beides' }, // Teller, Speiseteller, Wandteller
  { wort: 'brett', stelle: 'beides' }, // Brett, Schneidebrett, Holzbrett
  { wort: 'skulptur', stelle: 'beides' },
  { wort: 'figur', stelle: 'beides' }, // Figur, Holzfigur, Engel-Figur
  { wort: 'puppe', stelle: 'beides' }, // Puppe, Handpuppe, Puppen
  { wort: 'decke', stelle: 'beides' }, // Decke, Kuscheldecke, Tischdecke
  { wort: 'handtuch', stelle: 'beides' }, // Handtuch, Gästehandtuch
  { wort: 'handtücher', stelle: 'beides' },
  { wort: 'schlüsselanhänger', stelle: 'beides' },
  { wort: 'untersetzer', stelle: 'beides' }, // Untersetzer, Bierdeckel-Untersetzer
  { wort: 'flasche', stelle: 'beides' }, // Flasche, Trinkflasche, Glasflasche
  { wort: 'dose', stelle: 'beides' }, // Dose, Metalldose, Kerzendose
  { wort: 'etui', stelle: 'beides' }, // Etui, Brillenetui, Stiftetui
];

/** Flache 2D-Designs: Poster / Kunstdruck / Karte / Spruch-Grafik. */
const STICHWORTE_POSTER: readonly Stichwort[] = [
  { wort: 'poster', stelle: 'beides' }, // Poster, Wandposter, Poster-Set
  { wort: 'plakat', stelle: 'beides' }, // Plakat, Wandplakat
  { wort: 'print', stelle: 'beides' }, // Print, Printables, Kunstprint
  { wort: 'druck', stelle: 'ende' }, // Druck, Kunstdruck, Fine-Art-Druck (nicht „Druckverschluss")
  { wort: 'karte', stelle: 'beides' }, // Karte, Karten, Postkarte, Kartenset
  { wort: 'karten', stelle: 'beides' }, // Karten-Set, Postkarten
  { wort: 'leinwand', stelle: 'beides' }, // Leinwand, Leinwanddruck
  { wort: 'wandbild', stelle: 'beides' }, // Wandbild, Wandbilder
  { wort: 'wandkunst', stelle: 'beides' }, // Wandkunst, Wandkunst-Print
  { wort: 'aquarelldruck', stelle: 'beides' }, // Aquarelldruck, Aquarell-Druck
  { wort: 'illustration', stelle: 'beides' }, // Illustration, Illustrationen
  { wort: 'printable', stelle: 'beides' }, // Printable, Printables
  { wort: 'spruchgrafik', stelle: 'beides' }, // Spruchgrafik, Spruch-Grafik
  { wort: 'typografieposter', stelle: 'beides' },
];

/**
 * Mehrwort-Schreibweisen: „Spruch-Grafik" / „Spruch Grafik" zerfallen in zwei
 * Wörter. Deshalb zusätzlich auf dem Text ohne Trennzeichen prüfen.
 */
const POSTER_PHRASEN: readonly string[] = ['spruchgrafik', 'typografieposter'];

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

function enthaeltPhrase(text: string, phrasen: readonly string[]): boolean {
  const zusammen = text.toLowerCase().replace(/[^a-zäöüß0-9]+/gu, '');
  return phrasen.some((p) => zusammen.includes(p));
}

/**
 * Produktart aus Produkt-Idee (und optional dem Etsy-Titel) — deterministisch,
 * ohne Modellaufruf. Reihenfolge: 3D-Objekt → keine; 2D/Poster → poster;
 * alles Unklare → keine (fail-closed).
 */
export function produktartErkennen(produktIdee: string, etsyTitel?: string | null): PaketProduktart {
  const text = `${produktIdee ?? ''} ${etsyTitel ?? ''}`.trim();
  if (!text) return 'keine';
  if (enthaelt(text, STICHWORTE_3D)) return 'keine';
  if (enthaelt(text, STICHWORTE_POSTER) || enthaeltPhrase(text, POSTER_PHRASEN)) return 'poster';
  return 'keine';
}

/**
 * Mockup-Vorlage zur Produktart. `null` = es gibt keine passende Vorlage, das
 * Mockup bleibt aus (Hinweis `keine_vorlage`) — statt das Produkt falsch zu
 * rahmen. Mockups gibt es nur für flache 2D-Designs.
 */
export function mockupVorlageFuer(art: PaketProduktart): MockupVorlageId | null {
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
