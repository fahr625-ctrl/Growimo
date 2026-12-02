#!/usr/bin/env bash
# Kontingent-Umstellung 2026-10-22 — Suiten-Lauf (Beweise in $OUT)
set -u
cd /home/team/shared/site || exit 1
OUT=/home/team/shared/kontingent-einmalig-2026-10-22/suiten
mkdir -p "$OUT"
: > "$OUT/SUMMARY.txt"
for t in kontingent-once-test usage-guard-test usage-semantics-test fix-block1-usage-test db-init-split-test saved-images-client-test image-streaming-test; do
  f="$t.ts"
  [ -f "$f" ] || { echo "MISSING $f" >> "$OUT/SUMMARY.txt"; continue; }
  bun --env-file=.env run "$f" > "$OUT/$t.log" 2>&1
  rc=$?
  tail_line=$(grep -E "===.*PASS|PASS, |Ergebnis|alle Checks" "$OUT/$t.log" | tail -1)
  echo "$t exit=$rc | $tail_line" >> "$OUT/SUMMARY.txt"
done
echo FERTIG >> "$OUT/SUMMARY.txt"
