#!/usr/bin/env bash
# FIX-BLOCK 2: Suite-Läufe sequenziell, je Suite eigene Logdatei.
cd /home/team/shared/site
OUT=/tmp/r
: > $OUT/suites-summary.txt
for s in stabilisierung-phase43-test stabilisierung-phase43b-test fix-block2-export-test usage-guard-test fix-block1-usage-test usage-semantics-test; do
  START=$(date -u +%H:%M:%S)
  if [ "$s" = "usage-guard-test" ] || [ "$s" = "fix-block1-usage-test" ] || [ "$s" = "usage-semantics-test" ]; then
    bun --env-file=.env "$s.ts" > $OUT/suite-$s.log 2>&1
  else
    bun "$s.ts" > $OUT/suite-$s.log 2>&1
  fi
  EXIT=$?
  END=$(date -u +%H:%M:%S)
  SUMMARY=$(grep -E "^=== " $OUT/suite-$s.log | tail -1)
  echo "$s | start=$START end=$END exit=$EXIT | $SUMMARY" >> $OUT/suites-summary.txt
done
echo DONE >> $OUT/suites-summary.txt
