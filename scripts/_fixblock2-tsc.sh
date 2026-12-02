#!/usr/bin/env bash
# FIX-BLOCK 2: tsc-Lauf + Fehler-Zählung (getrackt vs. untracked).
cd /home/team/shared/site
OUT=/tmp/r
bunx tsc --noEmit > $OUT/tsc.log 2>&1
echo "TSC_EXIT=$?" >> $OUT/tsc.log
grep -cE "error TS" $OUT/tsc.log > $OUT/tsc-counts.txt 2>&1
echo "--- Fehlerzeilen in den von FIX-BLOCK 2 berührten Dateien ---" >> $OUT/tsc-counts.txt
grep -E "^(src/utils/export|src/routes/app/index|src/routes/app/billing|src/i18n/(de|en)|fix-block|stabilisierung-phase43|usage-guard-test|src/routes/app/projects)" $OUT/tsc.log >> $OUT/tsc-counts.txt 2>&1
echo "--- alle getrackten Fehlerdateien (Top 25) ---" >> $OUT/tsc-counts.txt
grep -oE "^[^(]+\(" $OUT/tsc.log | sort | uniq -c | sort -rn | head -25 >> $OUT/tsc-counts.txt 2>&1
echo DONE >> $OUT/tsc-counts.txt
