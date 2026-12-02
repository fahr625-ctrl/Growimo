#!/usr/bin/env bash
set -u
cd /home/team/shared/site
OUT=/tmp/fb5-tb
mkdir -p "$OUT"
: > "$OUT/progress.txt"
bunx tsc --noEmit > "$OUT/tsc.raw" 2>&1
echo "TSC_EXIT=$? errors=$(grep -c 'error TS' "$OUT/tsc.raw") tracked_errors=$(grep -E 'error TS' "$OUT/tsc.raw" | grep -cE '^src/|^serve\.ts')" >> "$OUT/progress.txt"
grep -E "error TS" "$OUT/tsc.raw" | grep -E "^src/(i18n/(de|en)\.ts|components/LandingPage\.tsx|routes/app/new-project\.tsx)" > "$OUT/changed-files-errors.txt" 2>&1
echo "changed_file_errors=$(wc -l < "$OUT/changed-files-errors.txt")" >> "$OUT/progress.txt"
bash build-vercel.sh > "$OUT/build.log" 2>&1
echo "BUILD_EXIT=$?" >> "$OUT/progress.txt"
for m in "strategy-score-scope-note" "A/B-Varianten bewerten jede Alternative" "decision layer" "growimo-strategy-tiles-v1"; do
  echo "MARKER[$m]=$(grep -rl -- "$m" .vercel/output dist 2>/dev/null | head -2 | tr '\n' ' ')" >> "$OUT/progress.txt"
done
echo "TBDONE" >> "$OUT/progress.txt"
