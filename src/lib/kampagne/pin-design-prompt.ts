// ─────────────────────────────────────────────────────────────────────────────
// KI-Pin-Design (Owner-Auftrag 29.12.2026) — EINE Quelle für den Prompt
// ─────────────────────────────────────────────────────────────────────────────
// Bis 28.12. lieferte die Bild-KI nur ein textfreies Hintergrund-/Szenen-Bild;
// Überschrift und Layout kamen danach aus dem deterministischen Renderer
// (`renderPinPng`, weißer Textbalken). Neu: die Bild-KI gestaltet das GANZE
// Pinterest-Pin-Design — Szene, Licht, Bokeh, feiner Rahmen und die Überschrift
// als integrierte Typografie direkt im Bild.
//
// Weil KI-Text im Bild nicht fehlerfrei ist (Owner-Beispiel 29.12.: „Natur
// trifftt Eleganz"), wird jedes so entstandene Bild geprüft
// (`pin-design-check.ts`, Vision) und bei falschem Text auf den heutigen Weg
// zurückgefallen. Dieser Baustein beschreibt nur das Bild; er prüft nichts.
//
// Mit Foto hängt die bestehende Produkttreue-Sperre
// (`image_studio_prompt_reference_lock`) hinten dran — wörtlich dieselbe wie im
// Image Studio, damit am Produkt nichts erfunden wird. Referenz ist das
// ORIGINALFOTO (nicht ein Szenen-Bild).
// ─────────────────────────────────────────────────────────────────────────────

import { de } from '~/i18n/de';
import { hintergrundStil, type PaketHintergrundId } from './paket-hintergrund';

/** Obergrenze des Prompts (die Route trimmt nur, sie begrenzt nicht). */
export const PIN_DESIGN_PROMPT_MAX = 2400;

export interface PinDesignPromptInput {
  /** Die Überschrift, die WÖRTLICH im Bild stehen soll. */
  headline: string;
  /** Optionale Unterzeile (ebenfalls wörtlich). */
  unterzeile?: string | null;
  /** Produktidee des Nutzers — das Motiv, nichts wird erfunden. */
  produktIdee?: string | null;
  /** KI-Hintergrund-Stil (eine der drei IDs) oder null/fehlend. */
  stil?: PaketHintergrundId | string | null;
  /** Markenfarben als Farbstimmung (kein Logo, keine Schriftart-Vorgabe). */
  markenfarben?: { primaryColor?: string | null; secondaryColor?: string | null } | null;
  /** true = ein Referenzfoto (Originalfoto) geht mit → Produkttreue-Sperre. */
  mitFoto?: boolean;
}

function klartext(value: string | null | undefined, max: number): string {
  return (value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

function hex(value: string | null | undefined): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : '';
}

/**
 * Der Prompt für EIN vollständiges KI-Pin-Design — `null`, wenn es keine
 * Überschrift gibt (fail-closed: ohne Text kein Design-Bild).
 */
export function pinDesignPrompt(input: PinDesignPromptInput): string | null {
  const headline = klartext(input.headline, 90);
  if (!headline) return null;
  const unterzeile = klartext(input.unterzeile, 90);
  const produkt = klartext(input.produktIdee, 400);
  const stil = hintergrundStil(input.stil ?? null);

  const primary = hex(input.markenfarben?.primaryColor);
  const secondary = hex(input.markenfarben?.secondaryColor);
  const farbZeile =
    primary && secondary
      ? `Farbstimmung der Marke: Hauptfarbe ${primary}, Akzentfarbe ${secondary} — dezent in Rahmen und Deko aufnehmen.`
      : primary
        ? `Farbstimmung der Marke: ${primary} — dezent in Rahmen und Deko aufnehmen.`
        : '';

  const teile = [
    'Gestalte ein vollständiges, hochwertiges Pinterest-Pin-Design im Hochformat 2:3 (1000 x 1500 px) — ein fertiges Bild mit integrierter Typografie.',
    produkt ? `Produkt im Mittelpunkt: ${produkt}.` : '',
    'Das Produkt ist originalgetreu und vollständig sichtbar, nicht am Bildrand abgeschnitten.',
    stil
      ? `Szene: ${stil.szene}`
      : 'Hintergrund: passend zum Produkt, weichgezeichnet und aufgewertet — ruhige Fläche, stimmungsvolles Licht, sanftes Bokeh.',
    'Licht und Atmosphäre: warmes, stimmungsvolles Licht, sanftes Bokeh im Hintergrund, hochwertige Bildwirkung.',
    `Integrierte Typografie direkt im Bild: Schreibe die Überschrift EXAKT und WÖRTLICH in Anführungszeichen: „${headline}".`,
    unterzeile ? `Zusätzlich die Unterzeile EXAKT und WÖRTLICH: „${unterzeile}".` : '',
    'Die Überschrift steht als hochwertige, in das Bild eingearbeitete Typografie im oberen und unteren Bildbereich — Serif-/Schreibschrift-Mix, feiner Goldrahmen, dezente Deko-Akzente (z. B. Tannenzweige, Bokeh-Lichter, zarte Linien).',
    'Rechtschreibung der Überschrift: exakt wie vorgegeben, kein Buchstabe mehr und keiner weniger.',
    farbZeile,
    'Sonst kein Text, keine weiteren Wörter, keine Logos, keine Wasserzeichen, keine Schaltflächen oder Bedienelemente im Bild.',
  ].filter(Boolean);

  const prompt = teile.join(' ');
  // Die Produkttreue-Sperre wird NIE abgeschnitten: erst den Prompt kürzen,
  // dann die Sperre vollständig anhängen (sonst fehlte bei langer Produktidee
  // das Ende der Sperre — und damit der Schutz des Produkts).
  const sperre = input.mitFoto ? ` ${de.image_studio_prompt_reference_lock}` : '';
  const basis = prompt.slice(0, Math.max(0, PIN_DESIGN_PROMPT_MAX - sperre.length));
  return `${basis}${sperre}`;
}
