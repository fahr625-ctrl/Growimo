#!/usr/bin/env bash
# FIX-BLOCK 5 — Bestandssuiten + neue Suite sequenziell (RAM-schonend), Output je Suite.
set -u
cd /home/team/shared/site
OUT=/tmp/fb5-suites
mkdir -p "$OUT"
: > "$OUT/summary.txt"

run() {
  local name="$1"; shift
  local log="$OUT/${name}.log"
  echo "=== $name : $* ===" >> "$OUT/summary.txt"
  bun "$@" > "$log" 2>&1
  local code=$?
  local tail1
  tail1=$(grep -E "PASS / |FAIL|PASS" "$log" | tail -2 | tr '\n' ' ')
  echo "exit=$code | $tail1" >> "$OUT/summary.txt"
  echo "DONE $name exit=$code" >> "$OUT/progress.txt"
}

rm -f "$OUT/progress.txt"
run fix-block5-promise fix-block5-promise-test.ts
run fix-block4-de-tiktok fix-block4-de-tiktok-test.ts
run fix-block3-seo fix-block3-seo-test.ts
run fix-block2-export fix-block2-export-test.ts
run fix-block1-usage fix-block1-usage-test.ts
run usage-guard usage-guard-test.ts
run beta-end beta-end-test.ts
run phase43 stabilisierung-phase43-test.ts
run phase43b stabilisierung-phase43b-test.ts
echo "ALLDONE" >> "$OUT/progress.txt"
