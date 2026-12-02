#!/usr/bin/env bash
# LAUNCH-CHECK Browser-Schritt. Aufruf: bash scripts/_lc-br.sh <logfile> <js-datei>
LOG="${1:-/tmp/lc-br.txt}"
JSF="${2:-/tmp/lc-eval.js}"
exec > "$LOG" 2>&1
agent-browser --session lc get url
agent-browser --session lc eval "$(cat "$JSF")"
echo "RC=$?"
