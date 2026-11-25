// ─────────────────────────────────────────────────────────────────────────────
// Etsy-Produktbilder — fünf feste Szenen (2026-11-25)
// ─────────────────────────────────────────────────────────────────────────────
// Der Nutzer hat sein Etsy-Listing schon fertig. Dieser Baustein baut NUR den
// Prompt für EIN optionales Produktbild je Szene — kein Netz, kein Modell, keine
// Kosten. Die Bilder selbst entstehen erst im Block (`EtsyProduktbilder`) über
// die vorhandene Streaming-Route (`/api/image/stream`), und nur, wenn der Block
// freigeschaltet ist.
//
// Warum fünf feste Szenen statt fünf Varianten desselben Prompts: `generate.ts`
// kennt weder `seed` noch `n > 1`. Fünf identische Prompts ergäben fünf fast
// gleiche Bilder; fünf verschiedene Kompositionsvorgaben ergeben fünf
// verschiedene Präsentationen.
//
// Nichts wird erfunden: das Motiv besteht ausschließlich aus den Worten des
// Nutzers (Produktidee). Fehlt die Idee, gibt es KEINEN Prompt und damit kein
// Bild (fail-closed) — statt einer austauschbaren Stock-Szene, die der Nutzer
// nie beschrieben hat.
//
// Zwei harte Regeln im Prompt, für JEDE Szene:
//   • kein Text, keine Buchstaben, keine Logos, keine Wasserzeichen
//     (das Modell zeichnet keinen Text — Architektur-Regel),
//   • quadratisches Bild 1:1 (Etsy-Listing-Format).
// ─────────────────────────────────────────────────────────────────────────────

/** Die fünf Szenen in der Reihenfolge, in der sie erzeugt werden. */
export const ETSY_PRODUKTBILD_SZENEN = [
  'freisteller',
  'lifestyle',
  'nahaufnahme',
  'arrangement',
  'werkstatt',
] as const;

export type EtsyProduktbildSzene = (typeof ETSY_PRODUKTBILD_SZENEN)[number];

/** Anzahl der Bilder eines Satzes (5) — eine Quelle für UI und Sperre. */
export const ETSY_PRODUKTBILD_ANZAHL = ETSY_PRODUKTBILD_SZENEN.length;

/** Seitenverhältnis der Bilder (Etsy-Listing: quadratisch). */
export const ETSY_PRODUKTBILD_FORMAT = '1:1';

/** Obergrenze des Prompts (die Route trimmt nur, sie begrenzt nicht). */
export const ETSY_PRODUKTBILD_PROMPT_MAX = 1600;

/**
 * Kompositionsvorgabe je Szene. Bewusst nur BESCHREIBUNGEN der Aufnahme-Situation
 * — keine Produkteigenschaften, keine Materialien, keine Maße: was das Produkt
 * ist, steht ausschließlich in der Produktidee des Nutzers.
 */
const SZENEN_TEXT: Record<EtsyProduktbildSzene, string> = {
  freisteller:
    'Product shot on a plain seamless light grey studio background, the product centered and fully visible, soft even studio light, subtle contact shadow, nothing else in the frame.',
  lifestyle:
    'Lifestyle shot of the product in use inside a bright, tidy living room, natural window light, warm neutral tones, the product as the clear focal point, calm background without clutter.',
  nahaufnahme:
    'Close-up macro shot of the product from a low three-quarter angle, shallow depth of field, the surface texture and edges in sharp focus, soft daylight, background gently blurred.',
  arrangement:
    'Overhead flat-lay of the product arranged with a few neutral props (linen cloth, dried branch, wooden board) on a light surface, soft diffused daylight, generous even spacing.',
  werkstatt:
    'The product on a clean workbench in a bright craft workshop, tools and raw materials softly out of focus behind it, warm daylight from the side, honest handmade atmosphere.',
};

/** Ist der Wert eine der fünf Szenen-IDs? (fail-closed für Fremdeingaben.) */
export function isEtsyProduktbildSzene(value: unknown): value is EtsyProduktbildSzene {
  return (
    typeof value === 'string' &&
    (ETSY_PRODUKTBILD_SZENEN as readonly string[]).includes(value)
  );
}

/**
 * Anführungszeichen entfernen: sie lesen sich für ein Bildmodell wie Text, der
 * gezeichnet werden soll — und Text im Bild ist hier ausdrücklich verboten.
 */
function words(value: string | null | undefined, max: number): string {
  return (value ?? '')
    .replace(/["„“”'‚‘’«»`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/**
 * Der Prompt für EIN Produktbild — `null`, wenn es nichts zu beschreiben gibt
 * (leere Produktidee) oder die Szene unbekannt ist. Kein Prompt ⇒ kein Bild.
 */
export function buildEtsyProduktbildPrompt(
  idee: string | null | undefined,
  szene: EtsyProduktbildSzene,
): string | null {
  const produkt = words(idee, 500);
  if (!produkt) return null;
  if (!isEtsyProduktbildSzene(szene)) return null;

  const parts = [
    'Square 1:1 product photograph for an Etsy listing.',
    `Product: ${produkt}.`,
    SZENEN_TEXT[szene],
    'Photorealistic, sharp focus on the product, natural colors, no people, no faces, no hands, no packaging text, no signage, no price tags.',
    'Absolutely no text, no letters, no numbers, no words, no logos, no watermarks, no brand marks, no UI elements in the image.',
  ];

  return parts.join(' ').slice(0, ETSY_PRODUKTBILD_PROMPT_MAX);
}
