// Teil C (29.12.2026): Vorher-Nachher-Beispiel über der Test-Box und der
// KI-Pin-Design-Knopf direkt unter der Gratis-Vorschau. Quell- und Bildprüfung,
// keine Netzwerk- oder Modellaufrufe.
import { existsSync, readFileSync, statSync } from 'node:fs';
import sharp from 'sharp';

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (!cond) {
    failures++;
    console.log('FAIL:', name, detail ? '— ' + detail : '');
  } else console.log('PASS:', name);
}

const box = readFileSync('src/components/FotoPinBox.tsx', 'utf8');
const de = readFileSync('src/i18n/de.ts', 'utf8');
const en = readFileSync('src/i18n/en.ts', 'utf8');

const BUTTON_DE =
  '✨ Jetzt mit vollem KI-Pin-Design veredeln (1× gratis nach 1-Klick-Google-Login)';

// 1. Wortlaut des Knopfs exakt (DE) und vorhanden (EN)
check('DE-Knopftext exakt', de.includes(`'${BUTTON_DE}'`));
check(
  'EN-Knopftext vorhanden',
  /fp_veredeln_button:\n\s+'✨ Upgrade now to the full AI pin design \(1× free after 1-click Google login\)',/.test(
    en,
  ),
);
check('Knopf benutzt den Key', box.includes('{t.fp_veredeln_button}'));

// 2. Beschriftungen Vorher/Nachher + Hinweis Beispiel
check('DE Vorher/Nachher/Beispiel', [
  "fp_vergleich_vorher: 'Vorher'",
  "fp_vergleich_nachher: 'Nachher'",
  "fp_vergleich_beispiel: 'Beispiel'",
].every((s) => de.includes(s)));
check('EN Before/After/Example', [
  "fp_vergleich_vorher: 'Before'",
  "fp_vergleich_nachher: 'After'",
  "fp_vergleich_beispiel: 'Example'",
].every((s) => en.includes(s)));

// 3. Bildpaar: echte Dateien, WebP, ~600 px breit, Reihenfolge links=vorher rechts=nachher
for (const [datei, key] of [
  ['public/pin-design/vorher.webp', 'fp_vergleich_alt_vorher'],
  ['public/pin-design/nachher.webp', 'fp_vergleich_alt_nachher'],
] as const) {
  check(`Bild vorhanden: ${datei}`, existsSync(datei));
  const meta = await sharp(datei).metadata();
  check(
    `${datei} ist WebP, 600 px breit, 2:3`,
    meta.format === 'webp' && meta.width === 600 && meta.height === 900,
    `${meta.format} ${String(meta.width)}x${String(meta.height)}`,
  );
  check(
    `${datei} unter 150 KB`,
    statSync(datei).size < 150 * 1024,
    `${statSync(datei).size} B`,
  );
  check(`${datei} wird mit alt-Key ${key} eingebunden`, box.includes(`alt={t.${key}}`));
}
const posVorher = box.indexOf('src="/pin-design/vorher.webp"');
const posNachher = box.indexOf('src="/pin-design/nachher.webp"');
check('vorher steht links (vor nachher)', posVorher > 0 && posNachher > posVorher);

// 4. Reihenfolge: Beispiel über der Test-Box, Knopf unter der Box
const posFigure = box.indexOf('data-testid="fotopin-vorher-nachher"');
const posBox = box.indexOf('rounded-3xl border border-gray-200 bg-white p-6');
const posCta = box.indexOf('data-testid="fotopin-ki-pin-design-cta"');
const posTipp = box.indexOf('data-testid="fotopin-ki-hintergrund-tipp"');
check(
  'Beispiel über der Test-Box',
  posFigure > 0 && posBox > posFigure,
  `${posFigure} < ${posBox}`,
);
check(
  'Knopf direkt unter der Box (vor dem Tipp)',
  posCta > posBox && posTipp > posCta,
  `${posBox} < ${posCta} < ${posTipp}`,
);
check('Beispiel im Abschnitt #foto-pin', posFigure > box.indexOf('<section id="foto-pin"'));

// 5. Link: mit Token /app/sign-up?fotopin=<TOKEN>, ohne Token ohne Parameter
check(
  'Link mit Token',
  box.includes('`/app/sign-up?fotopin=${encodeURIComponent(letzterToken)}`'),
);
check("Link ohne Token: '/app/sign-up'", box.includes(": '/app/sign-up';"));
check('Knopf sichtbar ohne erzeugten Pin (nicht an zustand gebunden)', (() => {
  const block = box.slice(posCta - 400, posCta);
  return !/zustand === 'fertig'/.test(block);
})());

// 6. Keine Wirkungsaussage über das Gratis-Kontingent hinaus
const buttons = [BUTTON_DE, '✨ Upgrade now to the full AI pin design (1× free after 1-click Google login)'];
check(
  'keine weiteren Zahlen im Knopftext',
  buttons.every((b) => !/\d+\s*(Einheit|Generation|Gratis|free|unit)/i.test(b.replace('1×', ''))),
);

console.log(
  failures === 0
    ? `=== startseite-pin-design-beispiel-test: ALLE PASS ===`
    : `=== startseite-pin-design-beispiel-test: ${failures} FAIL ===`,
);
process.exit(failures === 0 ? 0 : 1);
