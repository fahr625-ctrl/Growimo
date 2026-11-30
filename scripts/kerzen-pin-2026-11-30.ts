// ─────────────────────────────────────────────────────────────────────────────
// §3 Pinterest-Design: produktzentrierter, kleinere und harmonischere Textfläche.
// Vorher/Nachher am KERZENFOTO, alle fünf Designs, gemessen und bei 412 × 915.
// ─────────────────────────────────────────────────────────────────────────────
// Aufruf:  bun --env-file=.env run scripts/kerzen-pin-2026-11-30.ts vorher|nachher
//
// Kein KI-Bildaufruf, keine Einheit, keine Kosten: gerendert wird mit
// `renderPinPng` (sharp, deterministisch) aus dem vorhandenen Kerzenfoto
// `kampagne-ohne-foto-2026-11-18/grundbild-1000x1500.jpg`.
//
// Gemessen wird je Design:
//   • scrim.share  — deckkraft-gewichtete Textfläche in % der Pin-Fläche
//   • scrim.box    — Hüllrechteck der gezeichneten Fläche
//   • productBox   — erkanntes Motiv; daraus: wie viel davon die Textfläche
//                    verdeckt (Produkt bleibt sichtbar)
//   • minContrast  — Mindestkontrast Text ↔ Hintergrund (muss ≥ 4,5 bleiben)
//   • crop/emptyShare — die beiden harten Regeln (Motiv vollständig,
//                    Leerfläche ≤ 30 %) bleiben unverändert in Kraft
// ─────────────────────────────────────────────────────────────────────────────

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { ensurePinFonts } from '../src/lib/kampagne/pin-font';
import { PIN_FONT_STACKS } from '../src/lib/kampagne/pin-fonts';
import {
  PIN_DESIGN_IDS,
  PIN_DESIGN_NAMES,
  PIN_HEIGHT,
  PIN_WIDTH,
  renderPinPng,
  type PinLayoutId,
} from '../src/lib/kampagne/pin-render';

const PHASE = process.argv[2] === 'nachher' ? 'nachher' : 'vorher';
const OUT = `/home/team/shared/kerzen-pin-2026-11-30/${PHASE}`;
const FOTO = '/home/team/shared/kampagne-ohne-foto-2026-11-18/grundbild-1000x1500.jpg';

/** Überschrift, die Produkt UND Anlass benennt (Kerze, Herbstabend). */
const TITEL = 'Duftkerze für den Herbstabend';
const UNTERTITEL = 'Warmes Licht, wenn es draußen früh dunkel wird.';

/** Mobiler Rahmen: 412 × 915 (Owner-Abnahme). */
const MOBIL_B = 412;
const MOBIL_H = 915;

interface Zeile {
  design: PinLayoutId;
  designName: string;
  datei: string;
  mobilDatei: string;
  ok: boolean;
  fehler?: string;
  scrimShare?: number;
  scrimBox?: { x: number; y: number; width: number; height: number } | null;
  panel?: { x: number; y: number; width: number; height: number };
  produktBox?: { left: number; right: number; top: number; bottom: number } | null;
  produktFlaecheProzent?: number;
  produktVerdecktProzent?: number;
  minContrast?: number;
  textColor?: string;
  panelColor?: string;
  fontScale?: number;
  cropNote?: string;
  emptyShare?: number;
  bytes?: number;
}

const flaeche = (w: number, h: number) => w * h;
const PIN_FLAECHE = flaeche(PIN_WIDTH, PIN_HEIGHT);

function ueberlappung(a: { x: number; y: number; width: number; height: number }, b: { left: number; right: number; top: number; bottom: number }) {
  const l = Math.max(a.x, b.left);
  const r = Math.min(a.x + a.width, b.right + 1);
  const t = Math.max(a.y, b.top);
  const btm = Math.min(a.y + a.height, b.bottom + 1);
  return Math.max(0, r - l) * Math.max(0, btm - t);
}

/** Pin im mobilen Rahmen 412 × 915 — so, wie der Owner ihn auf dem Handy sieht. */
async function mobilRahmen(pin: Buffer): Promise<Buffer> {
  // Nur das Bild im mobilen Rahmen: der Pin mit 412 px Breite (618 px hoch) auf
  // neutralem Grund — genau die Größe, in der der Owner ihn auf dem Handy sieht.
  const pinB = MOBIL_B;
  const pinH = Math.round((pinB * PIN_HEIGHT) / PIN_WIDTH); // 618
  const top = Math.round((MOBIL_H - pinH) / 2); // 148
  const skaliert = await sharp(pin).resize(pinB, pinH, { fit: 'fill' }).png().toBuffer();
  return sharp({
    create: { width: MOBIL_B, height: MOBIL_H, channels: 3, background: '#ECECEC' },
  })
    .composite([{ input: skaliert, top, left: 0 }])
    .png()
    .toBuffer();
}

async function main() {
  await ensurePinFonts();
  mkdirSync(OUT, { recursive: true });
  const foto = readFileSync(FOTO);
  const zeilen: Zeile[] = [];

  for (const design of PIN_DESIGN_IDS) {
    const name = PIN_DESIGN_NAMES[design] ?? design;
    const datei = `kerze-${design}-${PHASE}-1000x1500.png`;
    const mobilDatei = `kerze-${design}-${PHASE}-412x915.png`;
    const zeile: Zeile = { design, designName: name, datei, mobilDatei, ok: false };
    try {
      const r = await renderPinPng({ photo: foto, layout: design, title: TITEL, subtitle: UNTERTITEL });
      if (r.width !== PIN_WIDTH || r.height !== PIN_HEIGHT) {
        throw new Error(`${r.width}×${r.height} statt ${PIN_WIDTH}×${PIN_HEIGHT}`);
      }
      writeFileSync(join(OUT, datei), r.png);
      const pBox = r.productCrop?.productBox ?? null;
      const verdeckt = pBox ? ueberlappung(r.panel, pBox) : 0;
      zeile.ok = true;
      zeile.scrimShare = r.scrim.share;
      zeile.scrimBox = r.scrim.box;
      zeile.panel = r.panel;
      zeile.produktBox = pBox;
      zeile.produktFlaecheProzent = pBox
        ? Math.round((flaeche(pBox.right - pBox.left + 1, pBox.bottom - pBox.top + 1) / PIN_FLAECHE) * 1000) / 10
        : undefined;
      zeile.produktVerdecktProzent = pBox
        ? Math.round((verdeckt / flaeche(pBox.right - pBox.left + 1, pBox.bottom - pBox.top + 1)) * 1000) / 10
        : undefined;
      zeile.minContrast = Math.round(r.minContrast * 100) / 100;
      zeile.textColor = r.textColor;
      zeile.panelColor = r.panelColor;
      zeile.fontScale = r.fontScale;
      zeile.cropNote = r.productCrop?.note;
      zeile.emptyShare = r.productCrop?.emptyShare;
      zeile.bytes = r.bytes;
      writeFileSync(join(OUT, mobilDatei), await mobilRahmen(r.png));
    } catch (e) {
      zeile.fehler = e instanceof Error ? e.message : String(e);
    }
    zeilen.push(zeile);
    console.log(
      `${name.padEnd(10)} ${zeile.ok ? 'OK ' : 'FEHLER'} ` +
        (zeile.ok
          ? `Fläche ${zeile.scrimShare!.toFixed(2)} % (Box ${zeile.scrimBox!.width}×${zeile.scrimBox!.height}) · ` +
            `Motiv ${zeile.produktFlaecheProzent} % des Pins, davon ${zeile.produktVerdecktProzent} % verdeckt · ` +
            `Kontrast ${zeile.minContrast} : 1 · Leerfläche ${(zeile.emptyShare! * 100).toFixed(1)} %`
          : zeile.fehler),
    );
  }

  writeFileSync(
    join(OUT, 'messwerte.json'),
    JSON.stringify(
      { phase: PHASE, foto: FOTO, titel: TITEL, untertitel: UNTERTITEL, pin: `${PIN_WIDTH}×${PIN_HEIGHT}`, mobil: `${MOBIL_B}×${MOBIL_H}`, zeilen },
      null,
      2,
    ),
  );
}

await main();
