import sharp from 'sharp';
import { ensurePinFonts } from '../src/lib/kampagne/pin-font';
import { chooseProductCrop } from '../src/lib/kampagne/pin-crop-attention';

await ensurePinFonts();
const pfad = '/home/team/shared/mockups-2026-11-23/vorlage-3-tasse-griff-rechts.png';
const foto = Buffer.from(await sharp(pfad).png().toBuffer());
const meta = await sharp(foto).metadata();
console.log('Quelle', meta.width, meta.height);
for (const panel of [null, { x: 300, y: 1130, width: 700, height: 300 }]) {
  const r = await chooseProductCrop(sharp as any, foto, { panel });
  console.log('panel', panel ? 'gesetzt' : 'keins', 'ok', r.ok, 'box', r.productBox);
  for (const a of r.attempts.filter((a) => a.zoom === 1)) console.log('  zoom1', a.focus, a.productInside, a.emptyShare);
  console.log('  note', r.note.slice(0, 200));
}
