/**
 * P3-Gate (Owner-Entscheidung 2026-10-22): alle 5 0-Einheiten-Pfade in
 * src/ai/server.ts fail-closed bei erschöpftem Kontingent.
 * Idempotent-frei: jede Ersetzung muss exakt die erwartete Anzahl treffen,
 * sonst Abbruch ohne Schreiben.
 */
const path = 'src/ai/server.ts';
const fs = await import('node:fs');
let src = fs.readFileSync(path, 'utf8');
const before = src;

function must(label: string, re: RegExp, expected: number, repl: (m: string) => string) {
  const hits = src.match(re);
  const n = hits ? hits.length : 0;
  if (n !== expected) {
    throw new Error(`${label}: erwartet ${expected} Treffer, gefunden ${n}`);
  }
  src = src.replace(re, (m) => repl(m));
  console.log(`${label}: ${n} ersetzt`);
}

// ── 1) improveContent (bereits begonnen, aber mit undefiniertem isUsageLimitError) ──
must(
  'improveContent',
  /    try \{\n      const g = await usageGuard\(\);\n      const uid = await guardUserId\(\);\n      await g\.assertRateOk\(uid\);\n      await g\.assertCanGenerate\(uid\);\n    \} catch \(err\) \{\n      if \(isUsageLimitError\(err\)\) throw err;\n      \/\* ohne Sitzung: Verbessern läuft wie bisher \(kein harter Guard\) \*\/\n    \}/g,
  1,
  () =>
    `    // Der Guard-Modul-Import liegt AUSSERHALB des try: nur so ist die Klasse
    // UsageLimitError im catch verfügbar und der Kontingent-Fehler wird
    // garantiert weitergeworfen (nie still geschluckt).
    const g = await usageGuard();
    try {
      const uid = await guardUserId();
      await g.assertRateOk(uid);
      await g.assertCanGenerate(uid);
    } catch (err) {
      if (err instanceof g.UsageLimitError) throw err;
      /* ohne Sitzung: Verbessern läuft wie bisher (kein harter Guard) */
    }`,
);

// ── 2+3) improveByScore + improveToScore (identischer Block, 2 Vorkommen) ──
must(
  'improveByScore+improveToScore',
  /(    \/\/ Phase 8\.2 — [^\n]*\n)    try \{\n      const g = await usageGuard\(\);\n      const uid = await guardUserId\(\);\n      await g\.assertRateOk\(uid\);\n    \} catch \{ \/\* ohne Sitzung unverändert laufen lassen \*\/ \}/g,
  2,
  (m) => {
    const comment = m.split('\n')[0];
    return `${comment}
    // P3 (Owner-Entscheidung 2026-10-22): 0-Einheiten-Pfad, aber bei
    // erschöpftem Kontingent fail-closed gesperrt (assertCanGenerate verbraucht
    // selbst nichts). Nur „keine Sitzung" bleibt wie bisher — der
    // UsageLimitError wird NIE geschluckt.
    const g = await usageGuard();
    try {
      const uid = await guardUserId();
      await g.assertRateOk(uid);
      await g.assertCanGenerate(uid);
    } catch (err) {
      if (err instanceof g.UsageLimitError) throw err;
      /* ohne Sitzung unverändert laufen lassen */
    }`;
  },
);

// ── 4+5) autoImproveSection + prioritize (mit lang) ──
must(
  'autoImproveSection+prioritize',
  /(    \/\/ Phase 8\.2 — [^\n]*\n)    try \{\n      const g = await usageGuard\(\);\n      const uid = await guardUserId\(\);\n      await g\.assertRateOk\(uid, \{ lang: data\.lang \}\);\n    \} catch \{ \/\* ohne Sitzung unverändert laufen lassen \*\/ \}/g,
  2,
  (m) => {
    const comment = m.split('\n')[0];
    return `${comment}
    // P3 (Owner-Entscheidung 2026-10-22): 0-Einheiten-Pfad, aber bei
    // erschöpftem Kontingent fail-closed gesperrt (assertCanGenerate verbraucht
    // selbst nichts). Nur „keine Sitzung" bleibt wie bisher — der
    // UsageLimitError wird NIE geschluckt.
    const g = await usageGuard();
    try {
      const uid = await guardUserId();
      await g.assertRateOk(uid, { lang: data.lang });
      await g.assertCanGenerate(uid, data.lang);
    } catch (err) {
      if (err instanceof g.UsageLimitError) throw err;
      /* ohne Sitzung unverändert laufen lassen */
    }`;
  },
);

if (src === before) throw new Error('keine Änderung');
fs.writeFileSync(path, src);
console.log('geschrieben');
