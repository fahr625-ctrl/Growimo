// Einmal-Patch: Einwilligungstext für Bildpakete (bildpaket_*) in de.ts/en.ts.
import { readFileSync, writeFileSync } from 'node:fs';

const DE_ANCHOR =
  "  widerruf_consent_required:\n" +
  "    'Bitte bestätige den Beginn vor Ablauf der Widerrufsfrist, um das Abo abzuschließen.',";

const DE_NEW =
  DE_ANCHOR +
  "\n" +
  '  // Einmalkauf (Bildpaket, Owner-Entscheid 2026-12-02): eigener Wortlaut, weil\n' +
  '  // beim Guthaben-Kauf das Widerrufsrecht mit der Bereitstellung erlischt und\n' +
  '  // kein Abo/Wertersatz im Spiel ist. Wortlaut = WIDERRUF_CONSENT_TEXT_PAKET_DE.\n' +
  '  widerruf_consent_label_paket:\n' +
  "    'Ich stimme ausdrücklich zu, dass Growimo vor Ablauf der 14-tägigen Widerrufsfrist mit der Bereitstellung der Generierungs-Guthaben beginnt. Mir ist bekannt, dass ich dadurch mein Widerrufsrecht verliere, sobald das Guthaben bereitgestellt wurde.',";

const EN_ANCHOR =
  "  widerruf_consent_required:\n" +
  "    'Please confirm that the service may begin before the withdrawal period expires in order to complete the subscription.',";

const EN_NEW =
  EN_ANCHOR +
  "\n" +
  '  // One-off purchase (image package, owner decision 2026-12-02): own wording,\n' +
  '  // because for credits the right of withdrawal ends once they are provided.\n' +
  '  // Wording = WIDERRUF_CONSENT_TEXT_PAKET_EN.\n' +
  '  widerruf_consent_label_paket:\n' +
  "    'I expressly agree that Growimo begins providing the generation credits before the 14-day withdrawal period has expired. I am aware that I thereby lose my right of withdrawal as soon as the credits have been provided.',";

function patch(file: string, anchor: string, next: string) {
  const src = readFileSync(file, 'utf8');
  if (src.includes('widerruf_consent_label_paket:')) {
    console.log(`${file}: bereits vorhanden — nichts geändert`);
    return;
  }
  if (!src.includes(anchor)) {
    console.error(`${file}: ANKER NICHT GEFUNDEN — abgebrochen`);
    process.exit(1);
  }
  writeFileSync(file, src.replace(anchor, next), 'utf8');
  console.log(`${file}: gepatcht`);
}

patch('src/i18n/de.ts', DE_ANCHOR, DE_NEW);
patch('src/i18n/en.ts', EN_ANCHOR, EN_NEW);
