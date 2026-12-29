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

/**
 * Text in Zeilen umbrechen, wie er im Bild stehen soll: an Wortgrenzen,
 * höchstens `maxZeilen` Zeilen. Die Bild-KI bekommt Überschrift und Unterzeile
 * so als mehrzeiligen Textblock genannt — und zeichnet deshalb keine
 * Anführungszeichen und keine Satzzeichen-Deko mit (Owner-Befund 29.12.2026:
 * Pin 1 „Festlicher Glanz", „Ideal für Ihre Weihnachtsdekoration", Pin 2
 * „Stilvoller Akzent").
 */
export function pinTextZeilen(text: string, maxZeilen = 3): string[] {
  const worte = text.split(' ').filter(Boolean);
  if (worte.length <= 1) return worte.length ? worte : [text];
  const anzahl = text.length <= 16 ? 1 : text.length <= 40 ? 2 : Math.min(maxZeilen, 3);
  if (anzahl <= 1) return [text];
  const n = worte.length;
  const k = Math.min(anzahl, n);
  const laenge = (a: number, b: number) => worte.slice(a, b).join(' ').length;
  // Alle Schnitte durchprobieren (n klein, k <= 3): die Zeilen werden so
  // ausgewogen wie möglich — längste Zeile minimal, bei Gleichstand kleinste Spanne.
  let beste: { max: number; span: number; schnitte: number[] } | null = null;
  const suche = (start: number, rest: number, schnitte: number[]) => {
    if (rest === 1) {
      const s = [...schnitte, n];
      const ls: number[] = [];
      let von = 0;
      for (const bis of s) {
        ls.push(laenge(von, bis));
        von = bis;
      }
      const max = Math.max(...ls);
      const span = max - Math.min(...ls);
      if (!beste || max < beste.max || (max === beste.max && span < beste.span)) {
        beste = { max, span, schnitte: s };
      }
      return;
    }
    for (let i = start + 1; i <= n - (rest - 1); i++) suche(i, rest - 1, [...schnitte, i]);
  };
  suche(0, k, []);
  const zeilen: string[] = [];
  let von = 0;
  // TS sieht die Zuweisung in `suche` nicht — deshalb über unknown gelesen.
  const gewaehlt = beste as unknown as { schnitte: number[] } | null;
  for (const bis of (gewaehlt ?? { schnitte: [n] }).schnitte) {
    zeilen.push(worte.slice(von, bis).join(' '));
    von = bis;
  }
  return zeilen;
}

/**
 * Frühlings-/Sommer-Motive (Owner-Korrektur 29.12.2026): Ein Pin zu Ostern,
 * Frühling oder Sommer bekam Tannenzweige als „Deko-Akzente" vorgeschlagen —
 * die Bild-KI malte dann Weihnachtsdeko an ein Frühlingsprodukt. Erkennung nur
 * über Wörter (kein Modellaufruf, 0 €); geprüft werden Produkt-Idee, Überschrift
 * und Unterzeile. Wortanfang nötig, damit „Poster" nicht als „Oster…" zählt.
 */
const FRUEHLING_SOMMER_RE =
  /(?:^|[^a-zäöüß])(?:ostern?|osterei\w*|osterschmuck|ostergeschenk|ostermotiv\w*|frühling\w*|fruehling\w*|frühlings\w*|sommer\w*|schneeglöckchen|schneegloeckchen|easter|spring|summer\w*)/i;

/**
 * Winter-/Weihnachts-Motive — dort bleiben Tannenzweige erlaubt. „Schnee" und
 * „Tanne" stehen bewusst NICHT hier: „Schneeglöckchen" ist ein Frühlingsmotiv.
 */
const WINTER_WEIHNACHT_RE =
  /(?:^|[^a-zäöüß])(?:weihnacht\w*|weihnachten|xmas\w*|christmas|advent\w*|winter\w*|nikolaus)/i;

/**
 * true = MINDESTENS EIN Text beschreibt ein Frühlings-/Sommer-Motiv und
 * enthält selbst kein Winter-/Weihnachtswort. Pro Text geprüft, damit z. B.
 * eine Oster-Überschrift zu einer winterlichen Produktidee nicht untergeht.
 */
export function istFruehlingOderSommer(...texte: (string | null | undefined)[]): boolean {
  return texte.some((text) => {
    const s = (text ?? '').toLowerCase();
    if (WINTER_WEIHNACHT_RE.test(s)) return false;
    return FRUEHLING_SOMMER_RE.test(s);
  });
}

/** Deko-Baustein: mit Tannenzweigen (Winter/Weihnachten) oder neutral mit Verbot. */
export const PIN_DESIGN_DEKO_WINTER =
  'dezente Deko-Akzente (z. B. Tannenzweige, Bokeh-Lichter, zarte Linien), aber keine Satzzeichen um den Text.';

export const PIN_DESIGN_DEKO_FRUEHLING =
  'dezente Deko-Akzente (z. B. zarte Blüten, Bokeh-Lichter, zarte Linien), aber keine Satzzeichen um den Text. KEINE Tannenzweige, keine Weihnachtskugeln, kein Schnee, keine Zapfen, kein Weihnachtsstern und keine Winter- oder Weihnachtsdekoration im Bild — die Szene bleibt frühlingshaft, sommerlich oder neutral, niemals weihnachtlich.';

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
  // Frühlings-/Sommer-Motiv (Ostern, Frühling, Sommer) → keine Tannenzweige,
  // keine Weihnachtsdeko. Geprüft werden Produkt-Idee, Überschrift, Unterzeile.
  const fruehlingSommer = istFruehlingOderSommer(produkt, headline, unterzeile);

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
    `Integrierte Typografie direkt im Bild. Die Überschrift steht EXAKT und WÖRTLICH im Bild, in genau diesen Zeilen (Zeilenumbruch wie hier):\n${pinTextZeilen(headline).join('\n')}`,
    unterzeile
      ? `Zusätzlich die Unterzeile EXAKT und WÖRTLICH im Bild, in genau diesen Zeilen (Zeilenumbruch wie hier):\n${pinTextZeilen(unterzeile).join('\n')}`
      : '',
    'KEINE Anführungszeichen im Bild: Überschrift und Unterzeile erscheinen ohne Anführungszeichen (weder doppelte noch einfache, auch keine Guillemets) und ohne sonstige Satzzeichen-Deko — keine Sternchen, keine Ausrufe- oder Fragezeichen, keine Bindestriche, keine Unterstreichungen, keine Nummerierung. Nur die Wörter selbst, so wie oben in den Zeilen genannt.',
    `Die Überschrift steht als hochwertige, in das Bild eingearbeitete Typografie im oberen und unteren Bildbereich — Serif-/Schreibschrift-Mix, feiner Goldrahmen, ${
      fruehlingSommer ? PIN_DESIGN_DEKO_FRUEHLING : PIN_DESIGN_DEKO_WINTER
    }`,
    'Rechtschreibung der Überschrift: exakt wie vorgegeben, kein Buchstabe mehr und keiner weniger — und keine Zeichen ergänzen.',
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
