import { readFileSync, writeFileSync } from 'fs';

// Move the etsy_mockup_bild_* block behind the last etsy_bilder_* key so the
// five-image key group stays in one piece.
function move(file: string, startMarker: string, endMarker: string, lastLine: string) {
  const src = readFileSync(file, 'utf8');
  const start = src.indexOf(startMarker);
  const last = src.indexOf(lastLine);
  if (start < 0 || last < 0) throw new Error('marker missing in ' + file);
  if (last < start) {
    console.log('already in order:', file);
    return;
  }
  const end = src.indexOf(endMarker, start);
  if (end < 0) throw new Error('end marker missing in ' + file);
  const block = src.slice(start, end);
  const rest = src.slice(0, start) + src.slice(end);
  const lastIdx = rest.indexOf(lastLine);
  const insertAt = lastIdx + lastLine.length + 1;
  const out = rest.slice(0, insertAt) + '\n' + block.trimEnd() + '\n' + rest.slice(insertAt);
  writeFileSync(file, out);
  console.log('moved:', file);
}

move(
  'src/i18n/de.ts',
  '  // ── EIN optionales Produktbild im Etsy-Generator',
  "  etsy_bilder_szene_werkstatt: 'Werkstatt',",
  "  etsy_bilder_szene_werkstatt: 'Werkstatt',",
);
move(
  'src/i18n/en.ts',
  '  // ── ONE optional product image in the Etsy generator',
  "  etsy_bilder_szene_werkstatt: 'Workshop',",
  "  etsy_bilder_szene_werkstatt: 'Workshop',",
);
