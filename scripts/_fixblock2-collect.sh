#!/usr/bin/env bash
# Wartet auf tsc + Build und sammelt die Belege in /tmp/r/final.txt
cd /home/team/shared/site
OUT=/tmp/r
{
  echo "== warte auf tsc/build =="
  for i in $(seq 1 60); do
    sleep 5
    if ! pgrep -f "tsc --noEmit" > /dev/null 2>&1 && ! pgrep -f "vite build" > /dev/null 2>&1 && [ -f "$OUT/tsc-counts.txt" ]; then
      break
    fi
  done
  echo "== tsc-counter =="
  head -1 $OUT/tsc-counts.txt 2>&1
  echo "== tsc Fehler in FIX-BLOCK-2-Dateien =="
  grep -cE "^(src/utils/export|src/routes/app/index|src/routes/app/billing|src/i18n/(de|en)|fix-block|stabilisierung-phase43|usage-guard-test|src/routes/app/projects)" $OUT/tsc.log 2>&1
  grep -E "^(src/utils/export|src/routes/app/index|src/routes/app/billing|src/i18n/(de|en)|fix-block|stabilisierung-phase43|usage-guard-test|src/routes/app/projects)" $OUT/tsc.log 2>&1 | head -10
  echo "== tsc Exit =="
  tail -1 $OUT/tsc.log 2>&1
  echo "== build Tail =="
  tail -4 $OUT/build2.log 2>&1
  echo "== Bundle-Marker (frischer Build) =="
  for m in exportMarkdown buildMarkdownExport growimo- proj_export_download content-download-md project-card-download buildMarkdownExport; do
    n=$(grep -rl "$m" dist/ .vercel/output 2>/dev/null | wc -l)
    echo "$m : $n Dateien"
  done
  echo "== Artefakt-Zeitstempel =="
  ls -l --time-style=+%H:%M:%S dist/server/server.js .vercel/output/functions/render.func/index.mjs 2>&1
  echo DONE
} > $OUT/final.txt 2>&1
