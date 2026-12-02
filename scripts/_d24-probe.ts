/**
 * Vorher-Messung für Runde 2 (2026-11-24). Wird NACH der Änderung gelöscht.
 * Aufruf: bun run scripts/_d24-probe.ts <out.json>
 */
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { ensurePinFonts } from '../src/lib/kampagne/pin-font';
import {
  PIN_DESIGN_IDS,
  PIN_DESIGN_NAMES,
  PIN_WIDTH,
  PIN_HEIGHT,
  cropToPinFrame,
  renderPinPng,
} from '../src/lib/kampagne/_pin-render-vorher';
import { candidateWindow } from '../src/lib/kampagne/pin-crop-attention';

const TITEL = 'Deine Idee, fertig für Pinterest';
const UNTERTITEL = 'In wenigen Klicks zum eigenen Pin.';

const QUELLEN: { id: string; pfad: string }[] = [
  { id: 'kerze', pfad: '/home/team/shared/kampagne-ohne-foto-2026-11-18/grundbild-1000x1500.jpg' },
  {
    id: 'poster',
    pfad: '/home/team/shared/mockups-2026-11-23/vorlage-1-poster-schwarz-passepartout.png',
  },
  { id: 'tasse', pfad: '/home/team/shared/mockups-2026-11-23/vorlage-3-tasse-griff-rechts.png' },
];

/** Mittlere Helligkeit (0…255, Luma) eines Rechtecks im Pin. */
async function meanLuma(buf: Buffer, r: { x: number; y: number; width: number; height: number }) {
  const left = Math.max(0, Math.round(r.x));
  const top = Math.max(0, Math.round(r.y));
  const width = Math.min(PIN_WIDTH - left, Math.round(r.width));
  const height = Math.min(PIN_HEIGHT - top, Math.round(r.height));
  if (width < 2 || height < 2) return null;
  const { data, info } = await sharp(buf)
    .extract({ left, top, width, height })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let sum = 0;
  const n = info.width * info.height;
  for (let i = 0; i < n; i++) sum += data[i * info.channels];
  return Math.round((sum / n) * 100) / 100;
}

await ensurePinFonts();
const out: Record<string, unknown>[] = [];

for (const quelle of QUELLEN) {
  const foto = Buffer.from(await sharp(quelle.pfad).png().toBuffer());
  for (const layout of PIN_DESIGN_IDS) {
    try {
      const r = await renderPinPng({
        photo: foto,
        layout,
        title: TITEL,
        subtitle: UNTERTITEL,
        overlay: null,
      });
      const panelShare = Math.round(((r.panel.width * r.panel.height) / (PIN_WIDTH * PIN_HEIGHT)) * 10000) / 100;
      // Produktbereich: erkannter Motivkasten, in Pin-Koordinaten umgerechnet.
      let luma: { base: number | null; final: number | null } = { base: null, final: null };
      if (r.productCrop) {
        const w = candidateWindow(r.crop.zoom, r.crop.focus);
        const b = r.productCrop.productBox;
        const rect = {
          x: ((b.left - w.x) / w.width) * PIN_WIDTH,
          y: ((b.top - w.y) / w.height) * PIN_HEIGHT,
          width: ((b.right - b.left) / w.width) * PIN_WIDTH,
          height: ((b.bottom - b.top) / w.height) * PIN_HEIGHT,
        };
        // Produktbereich endet an der Oberkante der Textfläche: die Fläche ist
        // gewollte Gestaltung, nicht „das Produkt wurde abgedunkelt".
        const clipped = {
          ...rect,
          height: Math.min(rect.height, Math.max(0, r.panel.y - rect.y)),
        };
        const region = clipped.height >= 60 ? clipped : rect;
        const base = await cropToPinFrame(sharp as any, foto, r.crop);
        luma = { base: await meanLuma(base, region), final: await meanLuma(r.png, region) };
      }
      out.push({
        quelle: quelle.id,
        layout,
        name: PIN_DESIGN_NAMES[layout],
        ok: true,
        panel: r.panel,
        panelShare: panelShare, scrimShare: (r as any).scrim?.share, scrimBox: (r as any).scrim?.box,
        minContrast: r.minContrast,
        textColor: r.textColor,
        panelColor: r.panelColor,
        crop: r.crop,
        emptyShare: r.productCrop ? r.productCrop.emptyShare : null,
        luma,
        bytes: r.bytes,
      });
      console.log(
        `OK   ${quelle.id}/${layout} Kasten ${panelShare}% gezeichnet ${(r as any).scrim?.share}% Kontrast ${r.minContrast} ` +
          `Zuschnitt ${r.crop.zoom}/${r.crop.focus} leer ${r.productCrop?.emptyShare ?? '-'} Luma ${luma.base}→${luma.final}`,
      );
    } catch (err) {
      out.push({ quelle: quelle.id, layout, ok: false, fehler: (err as Error).message });
      console.log(`FAIL ${quelle.id}/${layout}: ${(err as Error).message.slice(0, 160)}`);
    }
  }
}

writeFileSync(process.argv[2] ?? '/home/team/shared/designs-2026-11-24/vorher.json', JSON.stringify(out, null, 2));
console.log('geschrieben');
