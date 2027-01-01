// ─────────────────────────────────────────────────────────────────────────────
// Foto-zu-Pin → KI-Studio-Vorschau (Owner-Auftrag 2027-01-01)
// ─────────────────────────────────────────────────────────────────────────────
// NUR serverseitig. Aus dem Produktfoto entsteht EIN KI-Bild mit echtem
// Studio-Hintergrund — mit demselben Szenen-Baustein + derselben
// Produkttreue-Sperre wie im Paket (`hintergrundSzenePrompt`). Kein zweiter
// Bildaufruf, keine Einheit.
//
// Zwei Ausgaben aus demselben Original:
//   · das ORIGINAL (volle Auflösung, KEIN Wasserzeichen) bleibt in der DB und
//     geht nur über die Freigabe (Clerk-Sitzung + Token) an den Besucher,
//   · die ÖFFENTLICHE VORSCHAU: mit sharp auf ≤ 720 px verkleinert und mit dem
//     diagonalen Wasserzeichen „VORSCHAU · GROWIMO.APP" versehen — serverseitig
//     gerechnet, nicht per CSS.
// ─────────────────────────────────────────────────────────────────────────────

import {
  FOTO_PIN_KI_STIL_DEFAULT,
  FOTO_PIN_KI_TAGESLIMIT_DEFAULT,
  FOTO_PIN_KI_TAGESLIMIT_ENV,
  FOTO_PIN_KI_VORSCHAU_BREITE,
  FOTO_PIN_KI_WASSERZEICHEN,
  FOTO_PIN_TAGESLIMIT_ENV,
} from './grenzen';
import {
  PAKET_HINTERGRUND_IDS,
  hintergrundSzenePrompt,
  istHintergrundStil,
  type PaketHintergrundId,
} from '~/lib/kampagne/paket-hintergrund';

/** Stil-ID aus dem Request: unbekannt oder leer → Standard („Warmes Zuhause"). */
export function kiStilAusWert(wert: unknown): PaketHintergrundId {
  return istHintergrundStil(wert) ? wert : (FOTO_PIN_KI_STIL_DEFAULT as PaketHintergrundId);
}

/** Der EINE Prompt-Baustein je Vorschau (Szene + Produkttreue-Sperre). */
export function kiVorschauPrompt(stil: PaketHintergrundId): string {
  return hintergrundSzenePrompt(stil);
}

/** Alle drei freigegebenen Stil-IDs — für die Stil-Auswahl der Startseite. */
export const KI_VORSCHAU_STIL_IDS = PAKET_HINTERGRUND_IDS;

/**
 * Globaler Tages-Kill-Switch der KI-Vorschau: `FOTO_PIN_KI_TAGESLIMIT`,
 * Rückfall auf das bisherige `FOTO_PIN_TAGESLIMIT`, sonst 100.
 */
export function kiTagesLimit(): number {
  const roh =
    process.env[FOTO_PIN_KI_TAGESLIMIT_ENV] ??
    process.env[FOTO_PIN_TAGESLIMIT_ENV] ??
    process.env.FOTO_PIN_DAILY_LIMIT;
  const zahl = Number.parseInt(String(roh ?? ''), 10);
  if (!Number.isFinite(zahl) || zahl <= 0) return FOTO_PIN_KI_TAGESLIMIT_DEFAULT;
  return zahl;
}

/**
 * Das KI-Ergebnis als ORIGINAL speichern: volle Auflösung, kein Wasserzeichen,
 * JPEG ohne EXIF (Orientierung angewendet, Metadaten verworfen).
 */
export async function originalAlsJpeg(bytes: Uint8Array): Promise<Buffer> {
  const { default: sharp } = await import('sharp');
  return sharp(bytes).rotate().jpeg({ quality: 92 }).toBuffer();
}

/**
 * Öffentliche Vorschau: auf ≤ 720 px Breite verkleinert und mit dem deutlichen
 * diagonalen Wasserzeichen „VORSCHAU · GROWIMO.APP" versehen. Serverseitig mit
 * sharp gerechnet (drei Zeilen, gedreht, mit dunkler Kontur für helle Stellen).
 */
export async function wasserzeichenVorschau(
  original: Uint8Array,
  breite: number = FOTO_PIN_KI_VORSCHAU_BREITE,
): Promise<{ jpeg: Buffer; breite: number; hoehe: number }> {
  const { default: sharp } = await import('sharp');
  const { ensurePinFonts, PIN_FONT_FAMILY } = await import('~/lib/kampagne/pin-font');
  await ensurePinFonts();
  const basis = sharp(original).rotate().resize({ width: breite, withoutEnlargement: true });
  const { data: klein, info } = await basis
    .jpeg({ quality: 90 })
    .toBuffer({ resolveWithObject: true });
  const b = info.width;
  const h = info.height;
  const mitteX = Math.round(b / 2);
  const mitteY = Math.round(h / 2);
  const schrift = Math.max(22, Math.round(b * 0.062));
  const zeilen = [0.3, 0.5, 0.7].map((anteil) => Math.round(h * anteil));
  const texte = zeilen
    .map(
      (y) =>
        `<text x="${mitteX}" y="${y}" text-anchor="middle">${FOTO_PIN_KI_WASSERZEICHEN}</text>`,
    )
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${b}" height="${h}" viewBox="0 0 ${b} ${h}">
  <g transform="rotate(-30 ${mitteX} ${mitteY})" font-family="${PIN_FONT_FAMILY}" font-size="${schrift}" font-weight="700" letter-spacing="${Math.round(schrift * 0.06)}" fill="#ffffff" fill-opacity="0.62" stroke="#000000" stroke-opacity="0.38" stroke-width="1.6">${texte}</g>
</svg>`;
  const jpeg = await sharp(klein)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .jpeg({ quality: 80 })
    .toBuffer();
  return { jpeg, breite: b, hoehe: h };
}
