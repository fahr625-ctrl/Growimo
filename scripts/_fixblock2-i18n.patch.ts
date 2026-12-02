// FIX-BLOCK 2: i18n-Keys de+en ergänzen (EditFile scheitert an der argv-Grenze
// der großen i18n-Dateien → kleiner Bun-Patch).
const DE = 'src/i18n/de.ts';
const EN = 'src/i18n/en.ts';

const patches: Array<[string, string, string]> = [
  [
    DE,
    `  proj_export_word: '📘 Word',`,
    `  proj_export_word: '📘 Word',
  // FIX-BLOCK 2 (2026-10-08): echter Markdown-Export in Projektseite + Dashboard
  proj_export_download: '📥 Herunterladen',
  proj_export_project: '📥 Projekt herunterladen',
  proj_export_latest_hint: 'Das neueste Projekt als Markdown-Datei speichern',
  proj_export_empty: 'Für dieses Projekt gibt es noch keine Ergebnisse zum Exportieren.',
  proj_export_error: 'Export fehlgeschlagen. Bitte versuche es erneut.',`,
  ],
  [
    EN,
    `  proj_export_word: '📘 Word',`,
    `  proj_export_word: '📘 Word',
  // FIX-BLOCK 2 (2026-10-08): real Markdown export on project page + dashboard
  proj_export_download: '📥 Download',
  proj_export_project: '📥 Download project',
  proj_export_latest_hint: 'Save the newest project as a Markdown file',
  proj_export_empty: 'This project has no results to export yet.',
  proj_export_error: 'Export failed. Please try again.',`,
  ],
];

for (const [path, from, to] of patches) {
  const src = await Bun.file(path).text();
  const count = src.split(from).length - 1;
  if (count !== 1) {
    console.error(`ABBRUCH: ${path}: Anker ${count}x gefunden (erwartet 1)`);
    process.exit(1);
  }
  await Bun.write(path, src.replace(from, to));
  console.log(`ok: ${path}`);
}

// Parität belegen
const de = await Bun.file(DE).text();
const en = await Bun.file(EN).text();
const keyOf = (line: string) => line.match(/^\s{2}([a-z0-9_]+):/)?.[1];
const keys = (text: string) => text.split('\n').map(keyOf).filter(Boolean) as string[];
const dk = keys(de);
const ek = keys(en);
console.log(`de keys=${dk.length} en keys=${ek.length}`);
console.log('nur de:', dk.filter((k) => !ek.includes(k)));
console.log('nur en:', ek.filter((k) => !dk.includes(k)));
