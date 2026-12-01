// Einmal-Patch (2026-12-03): i18n de+en für die zwei Paket-Fixes.
// Grund: EditFile scheitert an der argv-Grenze bei den großen i18n-Dateien.
import { readFileSync, writeFileSync } from 'node:fs';

const de = 'src/i18n/de.ts';
const en = 'src/i18n/en.ts';

function patch(file: string, pairs: [string, string][]) {
  let text = readFileSync(file, 'utf8');
  for (const [from, to] of pairs) {
    if (!text.includes(from)) {
      console.error(`NICHT GEFUNDEN in ${file}: ${from.slice(0, 60)}`);
      process.exit(1);
    }
    text = text.replace(from, to);
  }
  writeFileSync(file, text);
}

patch(de, [
  [
    "  paket_foto_optional: 'Ohne Foto entstehen die drei Pins und die Etsy-Daten trotzdem — nur das Mockup braucht dein Foto.',",
    "  paket_foto_optional:\n    'Ohne Foto erzeugt die KI ein Produktbild zu deiner Idee und die drei Pins entstehen daraus — nur das Mockup braucht dein echtes Produktfoto.',",
  ],
  [
    "  paket_dauer: 'Dauer: meist 30 bis 60 Sekunden.',",
    "  paket_dauer: 'Dauer: meist 30 bis 60 Sekunden.',\n  paket_dauer_ohne_foto:\n    'Dauer: meist 60 bis 90 Sekunden — ohne Foto wird zusätzlich ein Produktbild erzeugt.',",
  ],
  [
    "  paket_pin_kein_foto: 'Ohne Foto entsteht kein Pin-Bild.',",
    "  paket_pin_kein_foto: 'Für dieses Pin-Bild liegt kein Produktbild vor.',",
  ],
  [
    "  paket_pins_block: 'Drei Pinterest-Pins',",
    "  paket_pins_block: 'Drei Pinterest-Pins',\n  paket_ki_bild_hinweis:\n    'Ohne Foto zeigen die drei Pins ein KI-erzeugtes Produktbild zu deiner Idee — kein Foto deines echten Produkts.',",
  ],
  [
    "  paket_mockup_ohne_foto: 'Für das Mockup brauchen wir dein Produktfoto.',",
    "  paket_mockup_ohne_foto:\n    'Ohne dein Produktfoto bleibt das Mockup aus: eine originalgetreue Komposition braucht das echte Produkt, ein KI-Bild wäre keine.',",
  ],
  [
    "  paket_phase_laeuft: 'Text, drei Pins und Mockup werden erstellt',",
    "  paket_phase_laeuft: 'Text, Produktbild und die drei Pins werden erstellt',",
  ],
]);

patch(en, [
  [
    "  paket_foto_optional: 'Without a photo you still get the three pins and the Etsy data — only the mockup needs your photo.',",
    "  paket_foto_optional:\n    'Without a photo the AI creates a product image from your idea and the three pins are built from it — only the mockup needs your real product photo.',",
  ],
  [
    "  paket_dauer: 'Takes about 30 to 60 seconds.',",
    "  paket_dauer: 'Takes about 30 to 60 seconds.',\n  paket_dauer_ohne_foto:\n    'Takes about 60 to 90 seconds — without a photo a product image is created as well.',",
  ],
  [
    "  paket_pin_kein_foto: 'No pin image without a photo.',",
    "  paket_pin_kein_foto: 'There is no product image for this pin.',",
  ],
  [
    "  paket_pins_block: 'Three Pinterest pins',",
    "  paket_pins_block: 'Three Pinterest pins',\n  paket_ki_bild_hinweis:\n    'Without a photo the three pins show an AI-generated product image of your idea — not a photo of your real product.',",
  ],
  [
    "  paket_mockup_ohne_foto: 'For the mockup we need your product photo.',",
    "  paket_mockup_ohne_foto:\n    'Without your product photo there is no mockup: a faithful composition needs the real product, an AI image would not be one.',",
  ],
  [
    "  paket_phase_laeuft: 'Text, three pins and mockup are being created',",
    "  paket_phase_laeuft: 'Text, product image and the three pins are being created',",
  ],
]);

console.log('i18n gepatcht: de.ts, en.ts');
