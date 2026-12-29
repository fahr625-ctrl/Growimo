// ─────────────────────────────────────────────────────────────────────────────
// KI-Pin-Design: Textprüfung (Vision) + Ausgabe als 1000×1500-PNG
// ─────────────────────────────────────────────────────────────────────────────
// Owner-Auftrag 29.12.2026, Punkt A.4: KI-Text im Bild ist nicht fehlerfrei
// (belegt am Owner-Beispiel: „Natur trifftt Eleganz"). Deshalb wird NACH jedem
// KI-Pin-Bild die Überschrift aus dem Bild transkribiert und normalisiert
// verglichen. Stimmt sie nicht, gibt es genau EINEN Wiederholungsaufruf
// (macht der Aufrufer); stimmt sie dann noch nicht, fällt der Pin auf den
// heutigen Weg zurück (Renderer mit Textbalken). Ein Bild mit falschem Text
// geht NIE hinaus.
//
// Die Prüfung ist ein Textaufruf (gpt-4o-mini, Cent-Bereich), kein Bildaufruf.
// Muster wie die Moderation in `foto-pin/kern.ts`: verkleinertes Bild als
// `image_url`-Data-URL, `fetch` mit Timeout, fail-closed bei jedem Fehler.
//
// Server-only, aber OHNE statische native Imports: `sharp` kommt über
// `sharp-loader` (dynamisch), damit diese Datei nie `sharp` ins Client-Bundle
// zieht.
// ─────────────────────────────────────────────────────────────────────────────

/** Günstigstes Textmodell mit Bildverständnis; per Env tauschbar. */
export const PIN_DESIGN_VISION_MODELL = process.env.PIN_DESIGN_VISION_MODELL ?? 'gpt-4o-mini';

/** Höchstens dieses Bild geht an die Textprüfung (sie ist kein Renderer). */
const PRUEFUNG_MAX_KANTE = 1024;

/** Zielmaß des fertigen Pins (wie `PIN_WIDTH` × `PIN_HEIGHT`). */
const PIN_BREITE = 1000;
const PIN_HOEHE = 1500;

/**
 * Vergleichsform für Überschrift und Transkription: Groß/Klein egal, Umlaute
 * und ß ausgeschrieben (ä→ae, ö→oe, ü→ue, ß→ss), Satzzeichen und doppelte
 * Leerzeichen egal. So ist „Für stylvolle Akzente" gleich „FÜR STYLVOLLE
 * AKZENTE" — aber „trifftt" bleibt ungleich „trifft".
 */
export function normalisierePinText(wert: string | null | undefined): string {
  return (wert ?? '')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const VISION_SYSTEM = `Du liest Text aus einem Bild ab (Transkription). Antworte AUSSCHLIESSLICH mit JSON in dieser Form: {"headline": "..."}
Regeln:
- headline: die große Überschrift, die im Bild steht — WÖRTLICH, Buchstabe für Buchstabe, mit allen Rechtschreibfehlern, die im Bild zu sehen sind. Nichts korrigieren, nichts ergänzen, nichts weglassen.
- Stehen mehrere Zeilen, mit einem Leerzeichen verbinden.
- Steht keine Überschrift im Bild, leerer String.`;

export interface PinDesignTextPruefung {
  /** true = die erwartete Überschrift steht (normalisiert) im Bild. */
  ok: boolean;
  /** Was die Prüfung im Bild gelesen hat (leer bei Fehler). */
  transkript: string;
}

/**
 * Überschrift im Bild transkribieren und mit der erwarteten vergleichen.
 * Fail-closed: kein Schlüssel, Netzfehler, Timeout oder unlesbare Antwort
 * ⇒ `ok: false` (dann greift der Rückfall — nie ein ungeprüftes Bild).
 */
export async function pruefePinDesignText(
  bild: Uint8Array,
  erwartet: string,
): Promise<PinDesignTextPruefung> {
  const soll = normalisierePinText(erwartet);
  if (!soll) return { ok: false, transkript: '' };
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return { ok: false, transkript: '' };

  // Verkleinert mitschicken: die Prüfung liest den Text, nicht die Auflösung.
  let klein = Buffer.from(bild);
  let kleinMime = 'image/png';
  try {
    const { loadSharp } = await import('./sharp-loader');
    const sharp = await loadSharp();
    klein = await sharp(Buffer.from(bild))
      .rotate()
      .resize({ width: PRUEFUNG_MAX_KANTE, height: PRUEFUNG_MAX_KANTE, fit: 'inside' })
      .jpeg({ quality: 85 })
      .toBuffer();
    kleinMime = 'image/jpeg';
  } catch {
    // Nicht skalierbar ⇒ Original prüfen (nichts wird ungeprüft durchgelassen).
  }

  try {
    const antwort = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: PIN_DESIGN_VISION_MODELL,
        temperature: 0,
        max_tokens: 200,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: VISION_SYSTEM },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Transkribiere die Überschrift im Bild.' },
              {
                type: 'image_url',
                image_url: { url: `data:${kleinMime};base64,${klein.toString('base64')}` },
              },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!antwort.ok) {
      console.warn('[pin-design] Textprüfung HTTP', antwort.status);
      return { ok: false, transkript: '' };
    }
    const daten = (await antwort.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const inhalt = daten.choices?.[0]?.message?.content ?? '';
    let transkript = '';
    try {
      const json = JSON.parse(inhalt) as { headline?: unknown };
      transkript = typeof json.headline === 'string' ? json.headline : '';
    } catch {
      transkript = inhalt;
    }
    const ist = normalisierePinText(transkript);
    if (!ist) return { ok: false, transkript: '' };
    // Enthaltensein statt Gleichheit: eine zusätzliche Zeile (z. B. die
    // Unterzeile) ist kein falscher Text — ein anderer Wortlaut schon.
    return { ok: ist.includes(soll), transkript };
  } catch (err) {
    console.warn('[pin-design] Textprüfung fehlgeschlagen:', (err as Error).message);
    return { ok: false, transkript: '' };
  }
}

/**
 * Das KI-Bild als fertigen Pin: exakt 1000 × 1500 px PNG (2:3 wie das Modell,
 * also ohne Beschnitt — nur skaliert). Kein Textbalken, kein Renderer.
 */
export async function pinDesignAlsPng(bild: Uint8Array): Promise<Uint8Array> {
  const { loadSharp } = await import('./sharp-loader');
  const sharp = await loadSharp();
  const png = await sharp(Buffer.from(bild))
    .rotate()
    .resize({ width: PIN_BREITE, height: PIN_HOEHE, fit: 'cover', position: 'centre' })
    .png({ compressionLevel: 9 })
    .toBuffer();
  return new Uint8Array(png);
}
