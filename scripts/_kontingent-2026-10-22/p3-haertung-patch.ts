/**
 * P3-Härtung (Owner-Entscheidung 2026-10-22): die fünf 0-Einheiten-Pfade in
 * src/ai/server.ts dürfen Session-Fehler NICHT mehr schlucken.
 * Ersetzt try/catch durch direkte Guards (fail-closed) + aktualisiert Kommentare.
 * Idempotent: bricht ab, wenn die erwarteten Muster nicht (mehr) passen.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const FILE = 'src/ai/server.ts';
let src = readFileSync(FILE, 'utf8');
const log: string[] = [];

// --- 1) Kommentar-Block (4x generische Fassung) ---
const C_OLD =
  '    // P3 (Owner-Entscheidung 2026-10-22): 0-Einheiten-Pfad, aber bei\n' +
  '    // erschöpftem Kontingent fail-closed gesperrt (assertCanGenerate verbraucht\n' +
  '    // selbst nichts). Nur „keine Sitzung" bleibt wie bisher — der\n' +
  '    // UsageLimitError wird NIE geschluckt.\n';
const C_NEW =
  '    // P3 (Owner-Entscheidung 2026-10-22): 0-Einheiten-Pfad, aber FAIL-CLOSED —\n' +
  '    // ohne gültige Sitzung (weder Free- noch Pro-Nutzer) und bei erschöpftem\n' +
  '    // Kontingent wird der KI-Aufruf gar nicht erst erreicht. Kein catch mehr,\n' +
  '    // das den Session-Fehler schlucken könnte (P3-Härtung 2026-10-22).\n';
let nC = 0;
while (src.includes(C_OLD)) {
  src = src.replace(C_OLD, C_NEW);
  nC++;
}
log.push(`Kommentar-Blöcke (generisch) ersetzt: ${nC} (erwartet 4)`);

// --- 2) Kommentar-Block improveContent (Sonderfall mit try-Erklärung) ---
const I_OLD =
  '    // (assertCanGenerate, verbraucht selbst nichts). Nur der Fall „keine\n' +
  '    // Sitzung" bleibt wie bisher (kein harter Guard) — der UsageLimitError\n' +
  '    // wird NIE geschluckt.\n' +
  '    // Der Guard-Modul-Import liegt AUSSERHALB des try: nur so ist die Klasse\n' +
  '    // UsageLimitError im catch verfügbar und der Kontingent-Fehler wird\n' +
  '    // garantiert weitergeworfen (nie still geschluckt).\n';
const I_NEW =
  '    // (assertCanGenerate, verbraucht selbst nichts). FAIL-CLOSED: ein Aufruf\n' +
  '    // ohne gültige Sitzung ist weder Free- noch Pro-Nutzer und darf die KI\n' +
  '    // NICHT erreichen — deshalb kein catch mehr, das den Session-Fehler\n' +
  '    // schluckt (P3-Härtung, Owner 2026-10-22).\n';
const nI = src.includes(I_OLD) ? 1 : 0;
src = src.replace(I_OLD, I_NEW);
log.push(`Kommentar-Block improveContent ersetzt: ${nI} (erwartet 1)`);

// --- 3) try/catch → direkte Guards (5 Handler) ---
const RE =
  /const g = await usageGuard\(\);\n\s*try \{\n\s*const uid = await guardUserId\(\);\n\s*await g\.assertRateOk\(uid(, \{ lang: data\.lang \})?\);\n\s*await g\.assertCanGenerate\(uid(, data\.lang)?\);\n\s*\} catch \(err\) \{\n\s*if \(err instanceof g\.UsageLimitError\) throw err;\n\s*\/\*[^\n]*\*\/\n\s*\}/g;
let nG = 0;
src = src.replace(RE, (_m, a?: string, b?: string) => {
  nG++;
  return (
    'const g = await usageGuard();\n' +
    '    const uid = await guardUserId();\n' +
    `    await g.assertRateOk(uid${a ?? ''});\n` +
    `    await g.assertCanGenerate(uid${b ?? ''});`
  );
});
log.push(`try/catch → fail-closed Guards ersetzt: ${nG} (erwartet 5)`);

if (nC !== 4 || nI !== 1 || nG !== 5) {
  console.error('ABBRUCH — Muster passen nicht:\n' + log.join('\n'));
  process.exit(1);
}

writeFileSync(FILE, src);
log.push('geschrieben: ' + FILE);
console.log(log.join('\n'));

// --- 4) Nachkontrolle ---
const after = readFileSync(FILE, 'utf8');
const checks: Array<[string, boolean]> = [
  ['kein „ohne Sitzung"-Kommentar mehr', !after.includes('ohne Sitzung')],
  ['kein UsageLimitError-instanceof-catch mehr', !after.includes('instanceof g.UsageLimitError')],
  ['kein try { um guardUserId mehr', !/try \{\n\s*const uid = await guardUserId/.test(after)],
  ['5x fail-closed guardUserId im Handler-Kontext', (after.match(/const uid = await guardUserId\(\);/g) ?? []).length === 5],
];
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
if (checks.some(([, ok]) => !ok)) process.exit(1);
