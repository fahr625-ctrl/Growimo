#!/usr/bin/env bash
# FIX-BLOCK 5 — Restbelege: Rest-Suiten (mit DB-Env), tsc, Build. Sequenziell (RAM).
set -u
cd /home/team/shared/site
OUT=/tmp/fb5-final
mkdir -p "$OUT"
: > "$OUT/progress.txt"

run() {
  local name="$1"; shift
  bun --env-file=.env "$@" > "$OUT/$name.log" 2>&1
  local code=$?
  echo "$name exit=$code | $(grep -E 'PASS / |PASS, |FAIL' "$OUT/$name.log" | tail -1)" >> "$OUT/progress.txt"
}

run usage-guard usage-guard-test.ts
run beta-end beta-end-test.ts
run phase43 stabilisierung-phase43-test.ts
run phase43b stabilisierung-phase43b-test.ts

bunx tsc --noEmit > "$OUT/tsc-current.raw" 2>&1
echo "tsc-current exit=$? lines=$(grep -c 'error TS' "$OUT/tsc-current.raw")" >> "$OUT/progress.txt"

bash build-vercel.sh > "$OUT/build.log" 2>&1
echo "BUILD_EXIT=$?" >> "$OUT/progress.txt"
for m in partial_images /api/image/stream growimo-strategy-tiles-v1 strategy-score-scope-note "A/B-Varianten bewerten jede Alternative" "decision layer"; do
  echo "MARKER[$m] -> $(grep -rl -- "$m" dist .vercel/output 2>/dev/null | head -3 | tr '\n' ' ')" >> "$OUT/progress.txt"
done
echo "ALLDONE" >> "$OUT/progress.txt"
