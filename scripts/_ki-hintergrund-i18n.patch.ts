// Einmaliger Patch: i18n-Strings für die KI-Hintergrund-Stile (27.12.2026).
import { readFileSync, writeFileSync } from 'node:fs';

type Paar = [string, string, string]; // [datei, alt, neu]

const deAdd = `
  paket_hintergrund_titel: 'KI-Hintergrund für die Pins',
  paket_hintergrund_original: 'Originalfoto behalten',
  paket_hintergrund_hinweis:
    'Mit einem Stil wird dein Produktfoto per KI in eine Szene gesetzt — die Pins entstehen daraus, das Mockup bleibt dein Originalfoto.',
  paket_hintergrund_chip: 'KI-Hintergrund: %s',
  paket_kosten_grund_mit_stil:
    'Mit deinem Foto und KI-Hintergrund: ein KI-Bild für die Szene, deshalb %d Einheiten.',
  paket_dauer_mit_stil:
    'Dauer: meist 60 bis 90 Sekunden — mit KI-Hintergrund wird zusätzlich ein Szenenbild erzeugt.',
  image_studio_hintergrund_titel: 'KI-Hintergrund-Stil',
  image_studio_hintergrund_hinweis:
    'Ein Klick ergänzt den Prompt um die Szene — erneuter Klick hebt die Auswahl auf. Der Preis bleibt 1 Einheit je Bild.',
`;

const enAdd = `
  paket_hintergrund_titel: 'AI background for the pins',
  paket_hintergrund_original: 'Keep original photo',
  paket_hintergrund_hinweis:
    'With a style, your product photo is placed into a scene by AI — the pins are made from it, the mockup stays your original photo.',
  paket_hintergrund_chip: 'AI background: %s',
  paket_kosten_grund_mit_stil:
    'With your photo and AI background: one AI image for the scene, therefore %d units.',
  paket_dauer_mit_stil:
    'Takes about 60 to 90 seconds — with an AI background one extra scene image is generated.',
  image_studio_hintergrund_titel: 'AI background style',
  image_studio_hintergrund_hinweis:
    'One click adds the scene to the prompt — clicking again clears the selection. The price stays 1 unit per image.',
`;

const patches: Paar[] = [
  // ── DE: neue Keys nach dem Paket-Kostenblock ────────────────────────────────
  [
    'src/i18n/de.ts',
    `  paket_kosten_grund_ohne_foto:\n    'Ohne Foto: darin enthalten ist die Erzeugung eines Produktbildes, deshalb %d Einheiten.',\n`,
    `  paket_kosten_grund_ohne_foto:\n    'Ohne Foto: darin enthalten ist die Erzeugung eines Produktbildes, deshalb %d Einheiten.',\n${deAdd}`,
  ],
  // ── EN ─────────────────────────────────────────────────────────────────────
  [
    'src/i18n/en.ts',
    `  paket_kosten_grund_ohne_foto:\n    'Without a photo: this includes creating a product image, which is why it is %d units.',\n`,
    `  paket_kosten_grund_ohne_foto:\n    'Without a photo: this includes creating a product image, which is why it is %d units.',\n${enAdd}`,
  ],
  // ── Tipp unter der Gratis-Pin-Box ──────────────────────────────────────────
  [
    'src/i18n/de.ts',
    `  fp_lead_note: '100 % kostenlos · Keine Kreditkarte nötig · Inkl. 3 Gratis-Generierungen',\n`,
    `  fp_lead_note: '100 % kostenlos · Keine Kreditkarte nötig · Inkl. 3 Gratis-Generierungen',\n  fp_ki_hintergrund_tipp:\n    '💡 Tipp: Nach der kostenlosen Registrierung kannst du auch den Hintergrund deines Produktfotos per KI in eine stimmungsvolle Szene verwandeln!',\n`,
  ],
  [
    'src/i18n/en.ts',
    `  fp_lead_note: '100 % free · No credit card required · Includes 3 free generations',\n`,
    `  fp_lead_note: '100 % free · No credit card required · Includes 3 free generations',\n  fp_ki_hintergrund_tipp:\n    '💡 Tip: After the free registration you can also turn the background of your product photo into a moody scene with AI!',\n`,
  ],
  // ── Bestehende Preistexte um den Stil ergänzen ─────────────────────────────
  [
    'src/i18n/de.ts',
    `Ein komplettes Paket kostet 3 Einheiten (mit eigenem Foto 2).`,
    `Ein komplettes Paket kostet 3 Einheiten (mit eigenem Foto 2, mit KI-Hintergrund 3).`,
  ],
  [
    'src/i18n/en.ts',
    `A full package costs 3 units (2 with your own photo).`,
    `A full package costs 3 units (2 with your own photo, 3 with an AI background).`,
  ],
  [
    'src/i18n/de.ts',
    `  home_adv_paket_note: '3 Einheiten ohne Foto, 2 mit Foto — vor dem Klick sichtbar.',`,
    `  home_adv_paket_note: '3 Einheiten ohne Foto, 2 mit Foto, 3 mit KI-Hintergrund — vor dem Klick sichtbar.',`,
  ],
  [
    'src/i18n/en.ts',
    `  home_adv_paket_note: '3 units without a photo, 2 with a photo — visible before the click.',`,
    `  home_adv_paket_note: '3 units without a photo, 2 with a photo, 3 with an AI background — visible before the click.',`,
  ],
];

for (const [datei, alt, neu] of patches) {
  const text = readFileSync(datei, 'utf8');
  const n = text.split(alt).length - 1;
  if (n !== 1) {
    console.error(`ANCHOR ${n}× in ${datei}: ${alt.slice(0, 70).replace(/\n/g, '\\n')}`);
    process.exit(1);
  }
  writeFileSync(datei, text.replace(alt, neu));
  console.log(`ok ${datei}: ${alt.slice(0, 50).replace(/\n/g, '\\n')}`);
}
