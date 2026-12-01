// ─────────────────────────────────────────────────────────────────────────────
// Modul 2 (2026-12-01) — 1-Klick-Kampagnen-Paket: der EINE Textaufruf
// ─────────────────────────────────────────────────────────────────────────────
// Ein Aufruf (GPT-4o, `response_format: json_object`) liefert das komplette
// Text-Paket: Etsy-Titel, Etsy-Beschreibung, 13 Tags, 3 Pins mit je Titel,
// Beschreibung und Keywords. Das Modell bekommt die Grenzen genannt — die
// DURCHSETZUNG passiert aber nicht hier, sondern in `paket.ts`
// (`normalizePaket`): Prompt ist Bitte, Backend ist Pflicht.
//
// Kein Bildaufruf: Pins und Mockup entstehen aus Foto + Renderer/Komposition.
// Kein zweiter Aufruf beim Bearbeiten oder Neuladen.
//
// Der Chat ist INJIZIERBAR (`PaketChat`) — Tests laufen mit einer Attrappe und
// kosten nichts (Auftrag: keine bezahlten Aufrufe ohne Owner-Freigabe).
// ─────────────────────────────────────────────────────────────────────────────

import { PAKET_LIMITS } from './paket';

export interface PaketTextEingabe {
  /** Produkt-Idee des Nutzers (Freitext) — das Thema des Pakets. */
  produktIdee: string;
  /** Wurde ein Produktfoto hochgeladen? (nur für die Formulierung der Pins) */
  hatFoto: boolean;
  /**
   * Markenkontext aus der Datenbank (Modul 1) — Farben, Schriftstil, Anrede,
   * Markenstimme. Leer = kein Brand Kit gespeichert.
   */
  brandContext: string;
}

export interface PaketPrompts {
  system: string;
  user: string;
}

/** Der Textaufruf. Gibt den ROHTEXT der Modellantwort zurück. */
export type PaketChat = (prompts: PaketPrompts) => Promise<string>;

export class PaketTextFehler extends Error {
  code: 'leer' | 'json' | 'absage' | 'aufruf';
  constructor(code: PaketTextFehler['code'], message: string) {
    super(message);
    this.name = 'PaketTextFehler';
    this.code = code;
  }
}

/**
 * System-Prompt: JSON-Vertrag, Grenzen, drei Blickwinkel, Fakten-Schutz.
 * Bewusst vollständig ausformuliert und ohne Nutzertext — der Nutzertext steht
 * ausschließlich im User-Prompt (Vorrang der Nutzereingabe).
 */
export const PAKET_SYSTEM_PROMPT = `Du erstellst ein komplettes Kampagnen-Paket für einen Etsy-Shop und Pinterest.

ANTWORTFORMAT (verbindlich): Antworte AUSSCHLIESSLICH mit einem JSON-Objekt, ohne Erklärung, ohne Markdown, ohne Code-Zäune. Genau diese Struktur:
{
  "etsy": {
    "titel": "…",
    "beschreibung": "…",
    "tags": ["…", "…"]
  },
  "pins": [
    { "titel": "…", "beschreibung": "…", "keywords": ["…"], "overlay": "…", "unterzeile": "…" },
    { "titel": "…", "beschreibung": "…", "keywords": ["…"], "overlay": "…", "unterzeile": "…" },
    { "titel": "…", "beschreibung": "…", "keywords": ["…"], "overlay": "…", "unterzeile": "…" }
  ]
}

HARTE GRENZEN (wer sie überschreitet, dessen Feld wird verworfen):
- etsy.titel: höchstens ${PAKET_LIMITS.titel} Zeichen, Keyword-reich, verkaufsorientiert, kein Klick-Bait.
- etsy.beschreibung: höchstens ${PAKET_LIMITS.beschreibung} Zeichen. Aufbau: GENAU EIN Einleitungssatz, danach höchstens vier kurze Abschnitte mit je ein bis zwei Sätzen. Keine Wiederholungen, keine Floskeln, keine Werbe-Superlative.
- etsy.tags: GENAU ${PAKET_LIMITS.tags} Tags. Jeder Tag höchstens ${PAKET_LIMITS.tagZeichen} Zeichen, klein geschrieben, ein Suchbegriff — KEIN Satzfragment, keine Aufzählungszeichen, keine Doppelten. Lieber ein kürzeres echtes Suchwort als ein abgeschnittener Satz.
- pins: GENAU 3 Einträge, jeder mit eigenem titel (höchstens ${PAKET_LIMITS.pinTitel} Zeichen), eigener beschreibung (höchstens ${PAKET_LIMITS.pinBeschreibung} Zeichen), ${PAKET_LIMITS.pinKeywords} oder weniger keywords (je höchstens ${PAKET_LIMITS.keywordZeichen} Zeichen), einem overlay (höchstens ${PAKET_LIMITS.overlay} Zeichen, höchstens 6 Wörter — das ist der Text, der groß auf dem Bild steht) und einer unterzeile (höchstens ${PAKET_LIMITS.unterzeile} Zeichen, darf leer sein).
- DREI VERSCHIEDENE BLICKWINKEL, nicht dreimal dieselbe Botschaft: Pin 1 = Anlass oder Saison, Pin 2 = Nutzen oder Material/Detail, Pin 3 = Geschenk oder Stil. Die Overlay-Texte dürfen sich nicht wiederholen.

FAKTEN-SCHUTZ (verbindlich): Verwende ausschließlich Fakten aus der Produkt-Idee und dem Markenkontext. Erfinde NICHTS: keine Preise, keine Lieferzeiten, keine Materialien, keine Maße, keine Bewertungen, keine Kundenstimmen, keine Trend-Behauptungen, keine Zertifikate. Wenn eine Angabe fehlt, formuliere ohne sie.

MARKENREGEL (verbindlich): Der Name der Plattform, auf der diese Texte erscheinen, gehört NIEMALS in die Texte. Schreibe „Growimo" (oder eine Schreibvariante davon, auch nicht als „von Growimo", „bei Growimo", „#Growimo" oder „growimo.app") in KEIN Feld: nicht in etsy.titel, etsy.beschreibung, etsy.tags, nicht in pins[].titel, pins[].beschreibung, pins[].keywords, pins[].overlay, pins[].unterzeile.
- Als Absender steht ausschließlich der Markenname aus dem Markenkontext (Feld „Marke").
- Fehlt dort ein Markenname, formuliere NEUTRAL ohne Absender — z. B. „handgefertigt in kleiner Auflage" statt „von [Marke]". Erfinde dabei KEINEN Markennamen.

SPRACHE: Deutsch. Tonalität und Anrede richten sich nach dem Markenkontext (Du oder Sie); ohne Markenkontext: Du-Form, warm und konkret.`;

/** User-Prompt: die Produkt-Idee steht als Gegenstand an erster Stelle. */
export function buildPaketPrompts(input: PaketTextEingabe): PaketPrompts {
  const ideen = (input.produktIdee ?? '').trim();
  const zeilen = [
    `Produkt-Idee: ${ideen}`,
    input.hatFoto
      ? 'Ein Produktfoto liegt vor: Die Pins zeigen dieses Produkt, das Mockup wird daraus zusammengesetzt. Beschreibe nur, was die Produkt-Idee hergibt.'
      : // Ohne Foto erzeugt der Lauf ein KI-Produktbild zur Idee (2026-12-03).
        // Deshalb darf der Text die Idee beschreiben — aber nichts behaupten, was
        // nur ein echtes Produktfoto belegen könnte (Detailtreue, Echtheit).
        'Es liegt KEIN Produktfoto vor: Die Pins zeigen ein KI-erzeugtes Produktbild zur Produkt-Idee. Beschreibe nur, was die Produkt-Idee hergibt, und behaupte nichts, was ein echtes Foto belegen müsste (z. B. Detailtreue oder Echtheit des abgebildeten Stücks). Das Etsy-Mockup entsteht in diesem Fall nicht.',
    'Erzeuge jetzt das komplette Paket als JSON.',
  ];
  if (input.brandContext.trim()) {
    zeilen.push('', input.brandContext.trim());
  }
  return { system: PAKET_SYSTEM_PROMPT, user: zeilen.join('\n') };
}

/**
 * JSON aus der Antwort schneiden: das Modell liefert gelegentlich Text um das
 * Objekt herum. Fail-closed — ohne parsebares Objekt gibt es kein Paket.
 */
export function extractPaketJson(text: string): unknown | null {
  const value = (text ?? '').trim();
  if (!value) return null;
  const first = value.indexOf('{');
  const last = value.lastIndexOf('}');
  const candidate = first >= 0 && last > first ? value.slice(first, last + 1) : value;
  try {
    const parsed = JSON.parse(candidate) as unknown;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** Der bezahlte Textaufruf über den injizierten Chat. */
export async function generatePaketText(
  input: PaketTextEingabe,
  chat: PaketChat,
): Promise<unknown> {
  const prompts = buildPaketPrompts(input);
  let text: string;
  try {
    text = await chat(prompts);
  } catch (err) {
    if (err instanceof PaketTextFehler) throw err;
    throw new PaketTextFehler('aufruf', (err as Error).message);
  }
  if (!text || !text.trim()) throw new PaketTextFehler('leer', 'Leere Antwort des Textmodells.');
  const parsed = extractPaketJson(text);
  if (!parsed) throw new PaketTextFehler('json', 'Antwort war kein JSON-Objekt.');
  return parsed;
}

/** Zeitlimit des Textaufrufs (der Lauf hat insgesamt 180 s im Stream-Pfad). */
export const PAKET_TEXT_DEADLINE_MS = 120_000;

/**
 * Echter Aufruf (GPT-4o). Nur der Serverpfad nutzt ihn; Tests injizieren eine
 * Attrappe. Eine Absage des Anbieters ist ein FEHLER, kein Ergebnis.
 */
export const paketChatOpenAI: PaketChat = async (prompts) => {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new PaketTextFehler('aufruf', 'OPENAI_API_KEY ist nicht gesetzt.');
  const { default: OpenAI } = await import('openai');
  const client = new OpenAI({ apiKey });
  const response = await client.chat.completions.create(
    {
      model: 'gpt-4o',
      messages: [
        { role: 'system', content: prompts.system },
        { role: 'user', content: prompts.user },
      ],
      temperature: 0.7,
      max_tokens: 2500,
      response_format: { type: 'json_object' },
    },
    { signal: AbortSignal.timeout(PAKET_TEXT_DEADLINE_MS) },
  );
  const choice = response.choices[0];
  const text = choice?.message?.content ?? '';
  const refusal = (choice?.message as { refusal?: string | null } | undefined)?.refusal;
  if (choice?.finish_reason === 'content_filter' || refusal) {
    throw new PaketTextFehler('absage', 'Der Anbieter hat die Anfrage abgelehnt.');
  }
  return text;
};
