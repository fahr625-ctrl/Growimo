#!/usr/bin/env bash
# Aufruf: bash scripts/_lc-goto.sh <pfad> <sleep-s> <js-datei> <logdatei> [screenshot]
S="$1"; SL="$2"; JSF="$3"; LOG="$4"; SHOT="${5:-}"
{
  agent-browser --session lc eval "location.assign('$S')"
  sleep "$SL"
  agent-browser --session lc get url
  agent-browser --session lc eval "$(cat "$JSF")"
  if [ -n "$SHOT" ]; then agent-browser --session lc screenshot "$SHOT"; fi
} > "$LOG" 2>&1
echo "RC=$?"
