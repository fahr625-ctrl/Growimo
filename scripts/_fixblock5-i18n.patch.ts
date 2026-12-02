// FIX-BLOCK 5 (2026-10-08) — i18n-Patch (de/en): M4-Produktversprechen präzisieren.
// Anwenden: bun --env-file=.env run scripts/_fixblock5-i18n.patch.ts   (idempotent)
import { readFileSync, writeFileSync } from 'node:fs';

const here = new URL('.', import.meta.url).pathname;
const root = here + '../';

type Pair = [string, string];

function apply(file: string, pairs: Pair[]): void {
  const path = root + file;
  let src = readFileSync(path, 'utf8');
  let changed = 0;
  for (const [from, to] of pairs) {
    if (src.includes(to)) continue; // schon gepatcht
    if (!src.includes(from)) {
      console.log(`  ! Nicht gefunden in ${file}: ${JSON.stringify(from.slice(0, 60))}`);
      continue;
    }
    src = src.replace(from, to);
    changed += 1;
  }
  writeFileSync(path, src);
  console.log(`  ✓ ${file}: ${changed} Ersetzung(en)`);
}

console.log('[FIX-BLOCK 5] i18n-Patch');

apply('src/i18n/de.ts', [
  [
    `  diff_col2_item4: 'KI-Analyse und konkrete Empfehlungen',
  diff_col2_item5: 'Export und Wiederverwendung',`,
    `  // FIX-BLOCK 5 (Owner-Entscheidung 2026-10-08, Punkt M4): Der 0–100-Score wird
  // hier ausdrücklich an die Entscheidungs-/A/B-Funktion gebunden — nicht an
  // "jedes Ergebnis". Ein einzelnes Kachel-Ergebnis liefert Inhalt + Aktionsplan
  // (siehe strategy_score_scope_note im Kachel-Flow).
  diff_col2_item4: 'KI-Analyse mit 0–100-Score und konkreten Verbesserungen (über die A/B-Bewertung)',
  diff_col2_item5: 'Export und Wiederverwendung',
  diff_col2_item6: 'A/B-Varianten bewerten jede Alternative einzeln und empfehlen die beste — mit Score 0–100',`,
  ],
  [
    `  package_channels_subtitle:
    'Jeder Kanal nutzt denselben Kern — mit eigenem F1-Qualitäts-Score und einem Klick „Verbessern“.',`,
    `  package_channels_subtitle:
    'Alle Kanäle nutzen denselben Kern. Den 0–100-Score mit konkreten Verbesserungen liefert die Entscheidungs-Ebene — pro Kanal über „Verbessern“, im Vergleich über „A/B-Varianten“.',`,
  ],
]);

apply('src/i18n/en.ts', [
  [
    `  diff_col2_item4: 'AI analysis and concrete recommendations',
  diff_col2_item5: 'Export and reuse',`,
    `  // FIX-BLOCK 5 (owner decision 2026-10-08, item M4): the 0–100 score is tied to
  // the decision/A-B layer on purpose — not to "every result". A single tile
  // result delivers content + an action plan (see strategy_score_scope_note).
  diff_col2_item4: 'AI analysis with a 0–100 score and concrete improvements (via the A/B evaluation)',
  diff_col2_item5: 'Export and reuse',
  diff_col2_item6: 'A/B variants score each alternative separately and recommend the best — with a 0–100 score',`,
  ],
  [
    `  package_channels_subtitle:
    'Every channel uses the same core — with its own F1 quality score and a one-click “Improve”.',`,
    `  package_channels_subtitle:
    'All channels use the same core. The 0–100 score with concrete improvements comes from the decision layer — “Improve” per channel, “A/B variants” for the comparison.',`,
  ],
]);

// Neue Keys pro Sprache (jeweils genau EINMAL) — hinter den Kachel-Keys einsortiert.
const newKeys: Array<[string, string]> = [
  [
    'src/i18n/de.ts',
    `  strategy_tiles_selected: '%d von %d ausgewählt',`,
  ],
  [
    'src/i18n/en.ts',
    `  strategy_tiles_selected: '%d of %d selected',`,
  ],
];
const scopeDe = `  // FIX-BLOCK 5 (M4): Der Kachel-Lauf liefert Inhalt + Aktionsplan; der
  // 0–100-Score mit konkreten Verbesserungen kommt über die Entscheidungs-Ebene.
  strategy_score_scope_note:
    'Ein einzelnes Kachel-Ergebnis liefert dir den Inhalt und den Schritt-für-Schritt-Aktionsplan. Den 0–100-Qualitäts-Score mit konkreten Verbesserungsmaßnahmen liefert die Entscheidungs-Ebene: „A/B-Varianten“ bewerten jede Alternative einzeln und empfehlen die beste.',
`;
const scopeEn = `  // FIX-BLOCK 5 (M4): a tile run delivers content + an action plan; the 0–100
  // score with concrete improvements comes from the decision layer.
  strategy_score_scope_note:
    'A single tile result gives you the content and the step-by-step action plan. The 0–100 quality score with concrete improvements comes from the decision layer: “A/B variants” scores each alternative separately and recommends the best.',
`;
apply('src/i18n/de.ts', [[newKeys[0][1], scopeDe + newKeys[0][1]]]);
apply('src/i18n/en.ts', [[newKeys[1][1], scopeEn + newKeys[1][1]]]);

console.log('[FIX-BLOCK 5] fertig');
