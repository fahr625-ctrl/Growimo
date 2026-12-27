// ─────────────────────────────────────────────────────────────────────────────
// KI-Hintergrund-Stile (Owner-Entscheid 2026-12-27)
// ─────────────────────────────────────────────────────────────────────────────
// EINE Quelle für die drei Stil-Knöpfe: ID, de/en-Label und der Szene-Baustein
// für das Bildmodell. Genutzt vom Paket (`paket-server.ts`, `paket.tsx`) und
// vom Image Studio (`image-studio.tsx`) — damit Knopf, Prompt und Speicherform
// nie auseinanderlaufen.
//
// Kein Modellaufruf zur Klassifikation: die IDs sind eine feste Liste, alles
// andere lehnt der Server als `invalid_input` ab.
//
// Der Produkttreue-Baustein ist WÖRTLICH derselbe wie im Image Studio
// (`image_studio_prompt_reference_lock` aus `src/i18n/de.ts`) — eine zweite
// Formulierung würde am Produkt erfinden, was das Modell sonst nicht dürfte.
// ─────────────────────────────────────────────────────────────────────────────

import { de } from '~/i18n/de';

export const PAKET_HINTERGRUND_IDS = ['warmes-zuhause', 'helles-studio', 'natuerlicher-holztisch'] as const;

export type PaketHintergrundId = (typeof PAKET_HINTERGRUND_IDS)[number];

export interface PaketHintergrundStil {
  id: PaketHintergrundId;
  label: { de: string; en: string };
  /** Szenen-Baustein für das Bildmodell (das Produkt bleibt unangetastet). */
  szene: string;
}

export const PAKET_HINTERGRUND_STILE: readonly PaketHintergrundStil[] = [
  {
    id: 'warmes-zuhause',
    label: { de: 'Warmes Zuhause', en: 'Warm home' },
    szene:
      'Stelle das Produkt in eine warme, gemütliche Wohnszene: weiches Tageslicht von der Seite, Holz und eine Decke oder Kissen im unscharfen Hintergrund, warme Braun- und Beigetöne.',
  },
  {
    id: 'helles-studio',
    label: { de: 'Helles Studio', en: 'Bright studio' },
    szene:
      'Stelle das Produkt in ein helles, aufgeräumtes Fotostudio: weiße bis hellgraue Fläche, weiches gleichmäßiges Licht, dezenter Schattenwurf, nichts lenkt vom Produkt ab.',
  },
  {
    id: 'natuerlicher-holztisch',
    label: { de: 'Natürlicher Holztisch', en: 'Natural wooden table' },
    szene:
      'Stelle das Produkt auf eine natürliche Holztischplatte: sichtbare Holzmaserung, weiches Fensterlicht, ein paar getrocknete Gräser oder Leinen im Hintergrund, gedeckte Naturtöne.',
  },
] as const;

/** Ist der Wert eine der drei freigegebenen Stil-IDs? (fail-closed) */
export function istHintergrundStil(wert: unknown): wert is PaketHintergrundId {
  return typeof wert === 'string' && (PAKET_HINTERGRUND_IDS as readonly string[]).includes(wert);
}

/** Stil-Definition zu einer ID — `null` für alles Unbekannte. */
export function hintergrundStil(id: unknown): PaketHintergrundStil | null {
  if (!istHintergrundStil(id)) return null;
  return PAKET_HINTERGRUND_STILE.find((stil) => stil.id === id) ?? null;
}

/** Label für die Anzeige (de/en) — `null`, wenn die ID unbekannt ist. */
export function hintergrundStilLabel(id: unknown, locale: 'de' | 'en'): string | null {
  const stil = hintergrundStil(id);
  return stil ? stil.label[locale] : null;
}

/**
 * Szenen-Baustein OHNE Produkttreue-Sperre: für das Image Studio, wo
 * `composePromptWithReferenceLocks` die Sperre (`image_studio_prompt_reference_lock`)
 * ohnehin anhängt. Leerer String für eine unbekannte ID (fail-closed).
 */
export function hintergrundSzene(id: unknown): string {
  const stil = hintergrundStil(id);
  if (!stil) return '';
  return [
    'Aufgabe: Erzeuge aus dem Referenzfoto ein neues Bild mit demselben Produkt in einer neuen Szene.',
    `Szene: ${stil.szene}`,
    'Das Produkt selbst bleibt unverändert und vollständig sichtbar im Bild, nicht am Bildrand abgeschnitten.',
    'Fotorealistisch, natürliches Licht, ruhige und aufgeräumte Komposition, die untere Bildhälfte bleibt ruhig und gleichmäßig beleuchtet.',
    'Absolut kein Text, keine Buchstaben, keine Zahlen, keine Wörter, keine Logos, keine Wasserzeichen und keine Bedienelemente im Bild.',
  ].join(' ');
}

/**
 * Prompt für EIN Szenen-Bild im Paket: Szenen-Baustein + Produkttreue-Sperre
 * (wörtlich `image_studio_prompt_reference_lock`) — damit am Produkt nichts
 * erfunden wird. Leerer String für eine unbekannte ID (fail-closed).
 */
export function hintergrundSzenePrompt(id: unknown): string {
  const szene = hintergrundSzene(id);
  if (!szene) return '';
  return `${szene} ${de.image_studio_prompt_reference_lock}`;
}
