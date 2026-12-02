// ─────────────────────────────────────────────────────────────────────────────
// §4 Pinterest-Kampagne: die fünf DESIGNS statt der alten Layouts, Produkt
// sichtbar, fünf verschiedene kurze Botschaften.
// ─────────────────────────────────────────────────────────────────────────────
// Aufruf:  bun --env-file=.env run scripts/kampagne-designs-2026-11-30.ts vorher|nachher
//
// Kein KI-Aufruf, keine Einheit, 0 €: gerendert wird mit `renderPinPng` (sharp,
// deterministisch) aus dem vorhandenen Demo-Produktfoto.
//
// Der Skript geht durch DENSELBEN Weg wie die Kampagne: `buildPinDrafts` baut
// die fünf Entwürfe aus den Nutzerangaben, `renderPinPng` setzt jeden Entwurf.
// „vorher" rendert mit dem Stand VOR der Änderung (alte Layouts, alte
// Textbildung — Kopie aus HEAD unter src/lib/kampagne/_vorher/), „nachher" mit
// dem aktuellen Code. Beide Phasen benutzen dieselben Nutzerangaben.
//
// Gemessen wird je Entwurf:
//   • scrim.share   — deckkraftgewichtete Textfläche in % der Pin-Fläche
//   • Produktbox    — am Foto erkannt; wie viel davon die Textfläche verdeckt
//   • minContrast   — Mindestkontrast Text ↔ Hintergrund
//   • Wörter        — Überschrift ≤ 5, Unterzeile ≤ 8; Wiederholungen
// ─────────────────────────────────────────────────────────────────────────────

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { ensurePinFonts } from '../src/lib/kampagne/pin-font';
import { loadSharp } from '../src/lib/kampagne/sharp-loader';
import { chooseProductCrop } from '../src/lib/kampagne/pin-crop-attention';
import {
  DESIGN_PANEL_MAX_SHARE,
  PIN_DESIGN_NAMES,
  PIN_HEIGHT,
  PIN_WIDTH,
  renderPinPng,
  type PinLayoutId,
} from '../src/lib/kampagne/pin-render';

const PHASE = process.argv[2] === 'nachher' ? 'nachher' : 'vorher';
const OUT = `/home/team/shared/kampagne-designs-2026-11-30/${PHASE}`;
const FOTO = '/home/team/shared/kampagne-ohne-foto-2026-11-18/grundbild-1000x1500.jpg';

/** Nutzerangaben des Demo-Produkts (Duftkerze im Glas) — keine KI im Spiel. */
const SOURCE = {
  product: 'Handgegossene Duftkerze aus Sojawachs im Glas',
  audience: 'Menschen, die gemütliche Abende lieben',
  message:
    'Warmes Licht für lange Herbstabende. Zimt und Orange im Raum. Auch ein schönes Geschenk. Schlichtes Design für moderne Wohnungen. Handgegossen in kleinen Chargen. Der Docht brennt ruhig und gleichmäßig.',
};

const MOBIL_B = 412;
const MOBIL_H = 915;

const flaeche = (w: number, h: number) => w * h;
const PIN_FLAECHE = flaeche(PIN_WIDTH, PIN_HEIGHT);

function ueberlappung(
  a: { x: number; y: number; width: number; height: number },
  b: { left: number; top: number; right: number; bottom: number },
) {
  const l = Math.max(a.x, b.left);
  const r = Math.min(a.x + a.width, b.right + 1);
  const t = Math.max(a.y, b.top);
  const btm = Math.min(a.y + a.height, b.bottom + 1);
  return Math.max(0, r - l) * Math.max(0, btm - t);
}

/** Pin im mobilen Rahmen 412 × 915 — so, wie der Owner ihn auf dem Handy sieht. */
async function mobilRahmen(pin: Buffer): Promise<Buffer> {
  const pinH = Math.round((MOBIL_B * PIN_HEIGHT) / PIN_WIDTH);
  const top = Math.round((MOBIL_H - pinH) / 2);
  const skaliert = await sharp(pin).resize(MOBIL_B, pinH, { fit: 'fill' }).png().toBuffer();
  return sharp({ create: { width: MOBIL_B, height: MOBIL_H, channels: 3, background: '#ECECEC' } })
    .composite([{ input: skaliert, top, left: 0 }])
    .png()
    .toBuffer();
}

const woerter = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const norm = (s: string) =>
  s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();

interface Zeile {
  entwurf: string;
  design: string;
  designName: string;
  ueberschrift: string;
  unterzeile: string;
  woerterUeberschrift: number;
  woerterUnterzeile: number;
  datei: string;
  mobilDatei: string;
  ok: boolean;
  fehler?: string;
  flaecheProzent?: number;
  flaecheBox?: { x: number; y: number; width: number; height: number };
  produktFlaecheProzent?: number;
  produktVerdecktProzent?: number;
  minContrast?: number;
  leerflaecheProzent?: number;
  zuschnitt?: string;
  bytes?: number;
}

async function main() {
  await ensurePinFonts();
  mkdirSync(OUT, { recursive: true });
  const foto = readFileSync(FOTO);

  // Der Code-Stand der Phase: „vorher" = Kopie aus HEAD (alte Layouts/alte
  // Textbildung), „nachher" = aktueller Baum.
  const renderFn =
    PHASE === 'nachher'
      ? renderPinPng
      : ((await import('../src/lib/kampagne/_vorher/pin-render')) as { renderPinPng: typeof renderPinPng })
          .renderPinPng;
  const buildDrafts =
    PHASE === 'nachher'
      ? ((await import('../src/lib/kampagne/pin-drafts')) as typeof import('../src/lib/kampagne/pin-drafts'))
          .buildPinDrafts
      : (
          (await import('../src/lib/kampagne/_vorher/pin-drafts')) as typeof import('../src/lib/kampagne/pin-drafts')
        ).buildPinDrafts;

  // Produktbox EINMAL am Foto bestimmen (gleiche Messung für vorher und nachher).
  const produkt = await chooseProductCrop(await loadSharp(), foto, {});
  const pBox = produkt.productBox;

  const drafts = buildDrafts(SOURCE);
  const zeilen: Zeile[] = [];

  for (const draft of drafts) {
    const design: PinLayoutId = draft.layout;
    const name = PIN_DESIGN_NAMES[design] ?? design;
    const datei = `kampagne-${draft.id}-${design}-${PHASE}-1000x1500.png`;
    const mobilDatei = `kampagne-${draft.id}-${design}-${PHASE}-412x915.png`;
    const zeile: Zeile = {
      entwurf: draft.id,
      design,
      designName: name,
      ueberschrift: draft.headline,
      unterzeile: draft.subline,
      woerterUeberschrift: woerter(draft.headline),
      woerterUnterzeile: woerter(draft.subline),
      datei,
      mobilDatei,
      ok: false,
    };
    try {
      const input = {
        photo: foto,
        layout: design,
        overlay: { textColor: draft.textColor, align: draft.align, offsetY: draft.offsetY },
        title: draft.headline,
        subtitle: draft.subline || null,
      } as Parameters<typeof renderPinPng>[0];
      // Genau die Grenze, die die Kampagne setzt (fail-closed im Renderer).
      if (PHASE === 'nachher') {
        input.panelLimit = { maxShare: DESIGN_PANEL_MAX_SHARE, forbidProductCover: true };
      }
      const r = await renderFn(input);
      if (r.width !== PIN_WIDTH || r.height !== PIN_HEIGHT) {
        throw new Error(`${r.width}×${r.height} statt ${PIN_WIDTH}×${PIN_HEIGHT}`);
      }
      writeFileSync(join(OUT, datei), r.png);
      writeFileSync(join(OUT, mobilDatei), await mobilRahmen(r.png));
      const verdeckt = ueberlappung(r.panel, pBox);
      const pFlaeche = flaeche(pBox.right - pBox.left + 1, pBox.bottom - pBox.top + 1);
      zeile.ok = true;
      zeile.flaecheProzent = Math.round(r.scrim.share * 100) / 100;
      zeile.flaecheBox = r.scrim.box;
      zeile.produktFlaecheProzent = Math.round((pFlaeche / PIN_FLAECHE) * 1000) / 10;
      zeile.produktVerdecktProzent = Math.round((verdeckt / pFlaeche) * 1000) / 10;
      zeile.minContrast = Math.round(r.minContrast * 100) / 100;
      zeile.leerflaecheProzent = r.productCrop
        ? Math.round(r.productCrop.emptyShare * 1000) / 10
        : undefined;
      zeile.zuschnitt = `zoom ${r.crop.zoom} / ${r.crop.focus}`;
      zeile.bytes = r.bytes;
    } catch (e) {
      zeile.fehler = e instanceof Error ? e.message : String(e);
    }
    zeilen.push(zeile);
    console.log(
      `${draft.id} ${name.padEnd(9)} ${zeile.ok ? 'OK    ' : 'FEHLER'} ` +
        (zeile.ok
          ? `Fläche ${zeile.flaecheProzent!.toFixed(2)} % · Produkt ${zeile.produktVerdecktProzent} % verdeckt · ` +
            `Kontrast ${zeile.minContrast}:1 · "${zeile.ueberschrift}" (${zeile.woerterUeberschrift} W.) / "${zeile.unterzeile}" (${zeile.woerterUnterzeile} W.)`
          : zeile.fehler),
    );
  }

  // ── Prüfungen: Wortgrenzen und Wiederholungen ──────────────────────────────
  const ueberschriften = zeilen.map((z) => norm(z.ueberschrift)).filter(Boolean);
  const unterzeilen = zeilen.map((z) => norm(z.unterzeile)).filter(Boolean);
  const alle = [...ueberschriften, ...unterzeilen];
  const doppelt = alle.filter((s, i) => alle.indexOf(s) !== i);
  const teilwort = alle.filter((s, i) =>
    alle.some((other, j) => i !== j && other !== s && (other.includes(s) || s.includes(other))),
  );
  const zuLang = zeilen
    .filter((z) => z.woerterUeberschrift > 5)
    .map((z) => z.entwurf)
    .concat(zeilen.filter((z) => z.woerterUnterzeile > 8).map((z) => `${z.entwurf}-unterzeile`));

  const pruefungen = {
    wortgrenzen: zuLang.length === 0,
    wortgrenzenBefund: zuLang,
    keineDoppelten: doppelt.length === 0,
    doppelte: doppelt,
    keineTeilwiederholung: teilwort.length === 0,
    teilwiederholungen: teilwort,
    alleFuenfGerendert: zeilen.every((z) => z.ok),
    flaecheUnter25: zeilen.every((z) => (z.flaecheProzent ?? 100) <= 25),
    produktUnverdeckt: zeilen.every((z) => (z.produktVerdecktProzent ?? 100) === 0),
  };

  writeFileSync(
    join(OUT, 'messwerte.json'),
    JSON.stringify(
      {
        phase: PHASE,
        foto: FOTO,
        quelle: SOURCE,
        produktBox: pBox,
        pin: `${PIN_WIDTH}×${PIN_HEIGHT}`,
        mobil: `${MOBIL_B}×${MOBIL_H}`,
        zeilen,
        pruefungen,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify(pruefungen, null, 2));
}

await main();
