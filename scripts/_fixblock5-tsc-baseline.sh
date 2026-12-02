#!/usr/bin/env bash
# FIX-BLOCK 5 — tsc-Baseline-Vergleich (Basis acced25) im Stil von gate-baseline-vergleich.
# Vergleicht die tsc-Fehler MENGE, eingeschraenkt auf die in git getrackten Dateien,
# zwischen dem Arbeitsbaum (nach dem Fix) und dem Basis-Commit — so sind die
# bekannten Fehler aus untracked Scratch-Skripten kein Rauschen.
set -u
cd /home/team/shared/site
OUT=/tmp/fb5-tsc
mkdir -p "$OUT"

# 1) Baseline-Klon (nur getrackte Dateien von acced25) + node_modules-Symlink
rm -rf /tmp/fb5-base
mkdir -p /tmp/fb5-base
git archive acced25 | tar -x -C /tmp/fb5-base
ln -s /home/team/shared/site/node_modules /tmp/fb5-base/node_modules

echo "BASE-TSC-START" > "$OUT/progress.txt"
( cd /tmp/fb5-base && bunx tsc --noEmit > "$OUT/baseline.raw" 2>&1; echo "EXIT=$?" >> "$OUT/baseline.raw" )
echo "BASE-TSC-DONE" >> "$OUT/progress.txt"

bunx tsc --noEmit > "$OUT/current.raw" 2>&1
echo "CURRENT-TSC-DONE" >> "$OUT/progress.txt"

# 2) Nur Fehlerzeilen, Dateipfad relativ, sortiert
norm() { grep -E "error TS" "$1" | sed -E 's/^([^(]*\.(ts|tsx))\(([0-9]+),[0-9]+\):.*error (TS[0-9]+):.*/\1|\4/' | sort; }
norm "$OUT/baseline.raw" > "$OUT/baseline.norm"
norm "$OUT/current.raw"  > "$OUT/current.norm"

echo "=== Zaehlung (alle Fehler, ungefiltert) ==="
echo "baseline: $(wc -l < "$OUT/baseline.norm")  current: $(wc -l < "$OUT/current.norm")"
echo "=== Nur getrackte Dateien ==="
git ls-files > "$OUT/tracked.txt"
awk -F'|' 'NR==FNR{t[$0]=1;next}{ if (t[$1]) print }' "$OUT/tracked.txt" "$OUT/baseline.norm" > "$OUT/baseline.tracked"
awk -F'|' 'NR==FNR{t[$0]=1;next}{ if (t[$1]) print }' "$OUT/tracked.txt" "$OUT/current.norm"  > "$OUT/current.tracked"
echo "baseline(getrackt): $(wc -l < "$OUT/baseline.tracked")  current(getrackt): $(wc -l < "$OUT/current.tracked")"
diff "$OUT/baseline.tracked" "$OUT/current.tracked" > "$OUT/tracked.diff" 2>&1
echo "DIFF-EXIT=$?"
echo "=== Fehler in den geaenderten Dateien (current) ==="
grep -E "^src/(i18n/(de|en)\.ts|components/LandingPage\.tsx|routes/app/new-project\.tsx)\|" "$OUT/current.norm" || echo "(keine)"
echo "=== Fehler in der neuen Suite (current) ==="
grep -E "^fix-block5-promise-test\.ts\|" "$OUT/current.norm" || echo "(keine)"
echo "ALLDONE" >> "$OUT/progress.txt"
