/**
 * Bestands-Suiten auf die neue Kontingent-Semantik (Owner 2026-10-22):
 * Free = 3 EINMALIG (Periode 'once'), Pro = 200/Monat.
 */
const fs = await import('node:fs');
const jobs: { file: string; label: string; from: string; to: string }[] = [];

const UG = 'usage-guard-test.ts';
jobs.push({
  file: UG, label: 'ug: OWNER_ID aus einer Quelle',
  from: `const OWNER_ID = 'user_3H2trJXHwzXmJF2XTGQ2PMEwjkD';`,
  to: `// Owner-Clerk-ID aus der EINZIGEN Quelle (src/lib/owner-id.ts, über den Guard
// exportiert) statt einer Kopie im Test — die Kopie war veraltet und erzeugte
// zwei Dauer-Fails (2026-10-22).
const OWNER_ID = [...ADMIN_OVERRIDE_USER_IDS][0]!;`,
});
jobs.push({
  file: UG, label: 'ug: Import FREE_ONCE_PERIOD',
  from: `  currentPeriod,
  isAdminOverride,`,
  to: `  currentPeriod,
  FREE_ONCE_PERIOD,
  usagePeriodForPlan,
  getUsageInfo,
  isAdminOverride,`,
});
jobs.push({
  file: UG, label: 'ug: [1] Free 3 einmalig',
  from: `  // ── 1. Free-Limit: 5/5 verbraucht → 6. blockiert ───────────────────────────
  console.log('\\n[1] Free-Limit (5/Monat)');
  let p = currentPeriod();
  const first = await assertCanGenerate(TEST_USER, 'de');
  check(first.ok === true && first.remaining === 5, 'frischer Nutzer: assertCanGenerate ok, remaining=5');
  for (let i = 0; i < 5; i++) await recordGeneration(TEST_USER, 'de');
  const used5 = await qGetUsage(TEST_USER, p);
  check(used5 === 5, \`5 recordGeneration → Zähler=\${used5}/5\`);
  const blockErr = await expectThrow(
    () => recordGeneration(TEST_USER, 'de'),
    'USAGE_LIMIT',
    '6. recordGeneration blockiert mit UsageLimitError',
  );
  if (blockErr instanceof UsageLimitError) {
    check(blockErr.remaining === 0 && blockErr.limit === 5, 'Fehler trägt remaining=0/limit=5');
    check(
      blockErr.message.includes('5/Monat') && blockErr.message.includes('200'),
      \`Fehlermeldung mit Limit-Hinweis: "\${blockErr.message.slice(0, 70)}…"\`,
    );
  }`,
  to: `  // ── 1. Free-Kontingent: 3 EINMALIG verbraucht → 4. blockiert ───────────────
  // Owner-Entscheidung 2026-10-22: Free = 3 Generierungen einmalig pro Nutzer,
  // Periode 'once' (kein Monats-Rollover, kein Reset nach Kündigung).
  console.log('\\n[1] Free-Kontingent (3 einmalig, Periode "once")');
  const p = FREE_ONCE_PERIOD;
  check(usagePeriodForPlan('free') === 'once', 'usagePeriodForPlan(free) === "once"');
  const first = await assertCanGenerate(TEST_USER, 'de');
  check(first.ok === true && first.remaining === 3, 'frischer Nutzer: assertCanGenerate ok, remaining=3');
  for (let i = 0; i < 3; i++) await recordGeneration(TEST_USER, 'de');
  const used3 = await qGetUsage(TEST_USER, p);
  check(used3 === 3, \`3 recordGeneration → Zähler=\${used3}/3 (Periode "once")\`);
  const blockErr = await expectThrow(
    () => recordGeneration(TEST_USER, 'de'),
    'USAGE_LIMIT',
    '4. recordGeneration blockiert mit UsageLimitError',
  );
  if (blockErr instanceof UsageLimitError) {
    check(blockErr.remaining === 0 && blockErr.limit === 3, 'Fehler trägt remaining=0/limit=3');
    check(
      blockErr.message.includes('aufgebraucht') && blockErr.message.includes('19'),
      \`Fehlermeldung ohne "monatlich", mit Abo-Hinweis: "\${blockErr.message.slice(0, 70)}…"\`,
    );
  }`,
});
jobs.push({
  file: UG, label: 'ug: [3] kein Monats-Reset für Free',
  from: `  // ── 3. Monatswechsel: alte Periode zählt nicht ──────────────────────────────
  console.log('\\n[3] Monatswechsel');
  const oldPeriod = '2099-01';
  await sql\`INSERT INTO usage_monthly (user_id, period, count) VALUES ((SELECT id FROM users WHERE clerk_id=\${TEST_USER}), \${oldPeriod}, 5)
            ON CONFLICT (user_id, period) DO UPDATE SET count = 5\`;
  const cur = await qGetUsage(TEST_USER, currentPeriod());
  const rem = (await assertCanGenerate(TEST_USER, 'de')).remaining;
  check(cur < 5 && rem === 5 - cur, \`Verbrauch alter Periode (\${oldPeriod}) zählt nicht (remaining=\${rem})\`);
  await sql\`DELETE FROM usage_monthly WHERE user_id=(SELECT id FROM users WHERE clerk_id=\${TEST_USER}) AND period=\${oldPeriod}\`;`,
  to: `  // ── 3. KEIN Monats-Reset für Free (Periode 'once') ──────────────────────────
  console.log('\\n[3] Monats-Reset (Free: keiner)');
  // (a) Eine ALTE Monatszeile ('2099-01') darf das einmalige Kontingent nicht
  // berühren — Free liest ausschließlich die 'once'-Zeile.
  const oldPeriod = '2099-01';
  await sql\`INSERT INTO usage_monthly (user_id, period, count) VALUES ((SELECT id FROM users WHERE clerk_id=\${TEST_USER}), \${oldPeriod}, 5)
            ON CONFLICT (user_id, period) DO UPDATE SET count = 5\`;
  const onceCount = await qGetUsage(TEST_USER, p);
  const rem = (await assertCanGenerate(TEST_USER, 'de')).remaining;
  check(onceCount === 0 && rem === 3, \`Monatszeile (\${oldPeriod}) zählt für Free nicht (remaining=\${rem}/3)\`);
  await sql\`DELETE FROM usage_monthly WHERE user_id=(SELECT id FROM users WHERE clerk_id=\${TEST_USER}) AND period=\${oldPeriod}\`;
  // (b) Monatswechsel (Date-Mock): Free bleibt 'once', Pro rollt weiter.
  const dec = new Date(2026, 11, 31, 23, 59, 59);
  const jan = new Date(2027, 0, 1, 0, 0, 1);
  check(
    usagePeriodForPlan('free', dec) === 'once' && usagePeriodForPlan('free', jan) === 'once',
    'Monatswechsel: Free-Periode bleibt konstant "once" (31.12. → 01.01.)',
  );
  check(
    usagePeriodForPlan('pro', dec) === '2026-12' && usagePeriodForPlan('pro', jan) === '2027-01',
    'Monatswechsel: Pro-Periode rollt 2026-12 → 2027-01',
  );
  // (c) getUsageInfo: Free liefert {limit:3, period:'once'}.
  const infoFree = await getUsageInfo(TEST_USER);
  check(
    infoFree.limit === 3 && infoFree.period === 'once' && infoFree.planTier === 'free',
    \`getUsageInfo(free) → limit=\${infoFree.limit}, period="\${infoFree.period}", remaining=\${infoFree.remaining}\`,
  );`,
});
jobs.push({
  file: UG, label: 'ug: [4] Pro nutzt Monats-Periode',
  from: `  for (let i = 0; i < 200; i++) {
    const n = await qIncrementUsage(proUser, p, 200);`,
  to: `  const pPro = usagePeriodForPlan('pro'); // 'YYYY-MM' — Pro rollt monatlich
  check(pPro === currentPeriod(), \`Pro-Periode = aktueller Monat (\${pPro})\`);
  for (let i = 0; i < 200; i++) {
    const n = await qIncrementUsage(proUser, pPro, 200);`,
});
jobs.push({
  file: UG, label: 'ug: [4] Pro-Zähler liest Monats-Periode',
  from: `  const proUsed = await qGetUsage(proUser, p);`,
  to: `  const proUsed = await qGetUsage(proUser, pPro);`,
});

// ═══════════════════════════════════════════════════════════════════════════
const SE = 'usage-semantics-test.ts';
jobs.push({
  file: SE, label: 'se: OWNER_ID aus einer Quelle',
  from: `const OWNER_ID = 'user_3H2trJXHwzXmJF2XTGQ2PMEwjkD';`,
  to: `// Owner-Clerk-ID aus der EINZIGEN Quelle (src/lib/owner-id.ts via Guard).
const OWNER_ID = [...ADMIN_OVERRIDE_USER_IDS][0]!;`,
});
jobs.push({
  file: SE, label: 'se: Import FREE_ONCE_PERIOD',
  from: `  currentPeriod,
  isAdminOverride,`,
  to: `  currentPeriod,
  FREE_ONCE_PERIOD,
  isAdminOverride,`,
});
jobs.push({
  file: SE, label: 'se: Free-Periode',
  from: `  const period = currentPeriod();`,
  to: `  // Free-Kontingent (Owner-Entscheidung 2026-10-22): 3 EINMALIG, Periode 'once'.
  const period = FREE_ONCE_PERIOD;`,
});
jobs.push({
  file: SE, label: 'se: A1 Free 3',
  from: `  for (let i = 2; i <= 5; i++) await withGenerationGuard(u1, succeed, 'de');
  check((await qGetUsage(u1, period)) === 5, '5 Einzel-Assets erfolgreich → Zähler exakt 5 (Free-Limit erreicht)');
  const err1 = await expectThrow(() => withGenerationGuard(u1, succeed, 'de'), 'USAGE_LIMIT', '6. Einzel-Asset blockiert (UsageLimitError)');
  if (err1 instanceof UsageLimitError) check(err1.limit === 5, 'Einzel-Asset-Limit-Fehler trägt limit=5');`,
  to: `  for (let i = 2; i <= 3; i++) await withGenerationGuard(u1, succeed, 'de');
  check((await qGetUsage(u1, period)) === 3, '3 Einzel-Assets erfolgreich → Zähler exakt 3 (Free-Kontingent erreicht)');
  const err1 = await expectThrow(() => withGenerationGuard(u1, succeed, 'de'), 'USAGE_LIMIT', '4. Einzel-Asset blockiert (UsageLimitError)');
  if (err1 instanceof UsageLimitError) check(err1.limit === 3, 'Einzel-Asset-Limit-Fehler trägt limit=3');`,
});
jobs.push({
  file: SE, label: 'se: A2 Paket-Semantik auf Limit 3',
  from: `  check(
    resultsAll.filter(Boolean).length === 5 && (await qGetUsage(up, period)) === 5,
    'Paket mit 5 erfolgreichen Kanälen → Zähler exakt 5 (je Kanal 1)',
  );
  // Hist 2: 1 Kanal schlägt fehl → nur erfolgreiche zählen (Fehler isoliert).
  await resetUsage(up);
  const resultsMixed = await Promise.all([
    withGenerationGuard(up, succeed, 'de').catch(() => null),
    withGenerationGuard(up, failOnce, 'de').catch(() => null),
    withGenerationGuard(up, succeed, 'de').catch(() => null),
    withGenerationGuard(up, succeed, 'de').catch(() => null),
    withGenerationGuard(up, succeed, 'de').catch(() => null),
  ]);
  check(
    resultsMixed.filter(Boolean).length === 4 && (await qGetUsage(up, period)) === 4,
    'Paket mit 1 fehlgeschlagenem Kanal → Zähler exakt 4 (nur erfolgreiche; Fehler isoliert, 0 Verbrauch)',
  );
  // Hist 3: Limit exakt einhalten bei PARALLELEN Kanälen (Rest 4, 5 Kanäle):
  // 4 dürfen durch, der 5. erhält USAGE_LIMIT — Zähler nie über dem Limit.
  await resetUsage(up);
  await withGenerationGuard(up, succeed, 'de'); // Verbrauch = 1, Rest = 4
  const parallel = await Promise.all(
    CHANNELS.map(() => withGenerationGuard(up, succeed, 'de').catch((e: unknown) => e)),
  );
  const blocked = parallel.filter((r) => r instanceof UsageLimitError).length;
  const won = parallel.filter((r) => r === 'fertig').length;
  check(
    won === 4 && blocked === 1 && (await qGetUsage(up, period)) === 5,
    \`5 parallele Kanäle bei Rest 4 → genau 4 Erfolge (Zähler 5) + 1 USAGE_LIMIT (blocked=\${blocked})\`,
  );`,
  to: `  // Owner-Entscheidung 2026-10-22: Free-Kontingent = 3. Ein 5-Kanal-Paket wird
  // deshalb bei 3 Erfolgen gedeckelt — der Beweis „je Kanal genau 1, Limit nie
  // überschritten" wird damit sogar strenger (3 von 5 statt 5 von 5).
  const allOk = resultsAll.filter(Boolean).length;
  check(
    allOk === 3 && (await qGetUsage(up, period)) === 3,
    \`Paket mit 5 Kanälen bei Free-Limit 3 → genau 3 Erfolge (Zähler \${await qGetUsage(up, period)}, je Kanal 1)\`,
  );
  // Hist 2: 1 Kanal schlägt fehl → nur erfolgreiche zählen (Fehler isoliert).
  await resetUsage(up);
  const resultsMixed = await Promise.all([
    withGenerationGuard(up, succeed, 'de').catch(() => null),
    withGenerationGuard(up, failOnce, 'de').catch(() => null),
    withGenerationGuard(up, succeed, 'de').catch(() => null),
  ]);
  check(
    resultsMixed.filter(Boolean).length === 2 && (await qGetUsage(up, period)) === 2,
    'Paket mit 1 fehlgeschlagenem Kanal (3 Kanäle) → Zähler exakt 2 (nur erfolgreiche; Fehler isoliert, 0 Verbrauch)',
  );
  // Hist 3: Limit exakt einhalten bei PARALLELEN Kanälen (Rest 2, 5 Kanäle):
  // 2 dürfen durch, die übrigen erhalten USAGE_LIMIT — Zähler nie über dem Limit.
  await resetUsage(up);
  await withGenerationGuard(up, succeed, 'de'); // Verbrauch = 1, Rest = 2
  const parallel = await Promise.all(
    CHANNELS.map(() => withGenerationGuard(up, succeed, 'de').catch((e: unknown) => e)),
  );
  const blocked = parallel.filter((r) => r instanceof UsageLimitError).length;
  const won = parallel.filter((r) => r === 'fertig').length;
  check(
    won === 2 && blocked === 3 && (await qGetUsage(up, period)) === 3,
    \`5 parallele Kanäle bei Rest 2 → genau 2 Erfolge (Zähler 3) + 3 USAGE_LIMIT (blocked=\${blocked})\`,
  );`,
});
jobs.push({
  file: SE, label: 'se: A6 Owner-Label 3/3',
  from: `  console.log('\\n[A6] Owner-Override (user_3H2tr…): immer erlaubt — auch bei count = Limit');`,
  to: `  console.log('\\n[A6] Owner-Override (Owner-Clerk-ID): immer erlaubt — auch bei count = Limit');`,
});

// ═══════════════════════════════════════════════════════════════════════════
const FB = 'fix-block1-usage-test.ts';
jobs.push({
  file: FB, label: 'fb1: Free-Periode',
  from: `const period = currentPeriod();`,
  to: `// Owner-Entscheidung 2026-10-22: Free-Kontingent liegt in der Periode 'once'.
const period = FREE_ONCE_PERIOD;`,
});
jobs.push({
  file: FB, label: 'fb1: Import FREE_ONCE_PERIOD',
  from: `  currentPeriod,`,
  to: `  currentPeriod,
  FREE_ONCE_PERIOD,`,
});
jobs.push({
  file: FB, label: 'fb1: Labels ohne harte 5',
  from: `  check(limitUsed === FREE_LIMIT, \`5 Verbräuche → Zähler \${limitUsed}/\${FREE_LIMIT}\`);`,
  to: `  check(limitUsed === FREE_LIMIT, \`\${FREE_LIMIT} Verbräuche → Zähler \${limitUsed}/\${FREE_LIMIT}\`);`,
});
jobs.push({
  file: FB, label: 'fb1: Label blockierter Verbrauch',
  from: `    \`Ledger hat genau \${FREE_LIMIT} Zeilen (blockierter 6. Verbrauch schreibt nichts: \${limitEvents.length})\`,`,
  to: `    \`Ledger hat genau \${FREE_LIMIT} Zeilen (blockierter nächster Verbrauch schreibt nichts: \${limitEvents.length})\`,`,
});

const cache = new Map<string, string>();
for (const j of jobs) {
  let src = cache.get(j.file) ?? fs.readFileSync(j.file, 'utf8');
  const n = src.split(j.from).length - 1;
  if (n !== 1) throw new Error(`${j.label}: erwartet 1 Treffer, gefunden ${n}`);
  cache.set(j.file, src.replace(j.from, j.to));
  console.log(`ok  ${j.label}`);
}
for (const [file, src] of cache) {
  fs.writeFileSync(file, src);
  console.log(`geschrieben: ${file}`);
}
