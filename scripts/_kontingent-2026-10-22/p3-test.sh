#!/usr/bin/env bash
# P3-Gate-Test (Kontingent erschöpft): Verbessern / Auf 80+ / Priorisieren müssen
# fail-closed blockiert werden — ohne Verbrauch.
# Aufruf: bash scripts/_kontingent-2026-10-22/p3-test.sh
set -u
S=kontingent22
E=/home/team/shared/kontingent-einmalig-2026-10-22
ab() { timeout 120 agent-browser --session "$S" "$@"; }
LOG=$E/logs/40-p3-gate.log
: > "$LOG"
echo "=== P3-GATE $(date -u +%FT%TZ) ===" >> "$LOG"

# 0. Was ist auf dem Schirm? Welche Verbessern-/Priorisieren-Buttons gibt es?
ab eval '(()=>{const bs=[...document.querySelectorAll("button")];const hits=bs.filter(b=>/Verbessern|80\+|Priorisier/.test(b.textContent||"")).map(b=>(b.textContent||"").replace(/\s+/g," ").trim().slice(0,45)+"|disabled="+b.disabled);return "URL="+location.pathname+" bodyLen="+document.body.innerText.length+" BTNS=["+hits.join(" ;; ")+"]"})()' >> "$LOG" 2>&1

# 1. "⚡ Verbessern" klicken
ab eval '(()=>{const b=[...document.querySelectorAll("button")].find(x=>/Verbessern/.test(x.textContent||"")&&!/80\+/.test(x.textContent||""));if(!b)return "NO_IMPROVE_BTN";if(b.disabled)return "IMPROVE_DISABLED";b.click();return "IMPROVE_CLICKED"})()' >> "$LOG" 2>&1
sleep 3
# 2. Fehler-/Hinweistext einsammeln (mehrere Polls, weil ServerFn async)
for i in 1 2 3 4 5; do
  sleep 4
  ab eval '(()=>{const t=document.body.innerText;const st=[...document.querySelectorAll("[role=status],[role=alert]")].map(e=>e.innerText.replace(/\s+/g," ").trim()).filter(Boolean);const m=(t.match(/[^\n]{0,80}(aufgebraucht|Abo|Abo nötig|subscription|Limit erreicht|fehlgeschlagen|Fehler)[^\n]{0,80}/gi)||[]).slice(0,3);return "P3POLL i='$i' STATUSTEXT=["+st.join(" || ")+"] TREFFER=["+m.join(" // ")+"]"})()' >> "$LOG" 2>&1
done
ab screenshot "$E/shots/40-p3-improve-blockiert.png" >> "$LOG" 2>&1

# 3. "✨ Auf 80+ verbessern" (falls vorhanden) klicken
ab eval '(()=>{const b=[...document.querySelectorAll("button")].find(x=>/80\+/.test(x.textContent||""));if(!b)return "NO_AUTOIMPROVE_BTN";if(b.disabled)return "AUTOIMPROVE_DISABLED";b.click();return "AUTOIMPROVE_CLICKED"})()' >> "$LOG" 2>&1
sleep 10
ab eval '(()=>{const t=document.body.innerText;const m=(t.match(/[^\n]{0,80}(aufgebraucht|Abo nötig|subscription|Limit erreicht|fehlgeschlagen)[^\n]{0,80}/gi)||[]).slice(0,3);return "AFTER_AUTOIMPROVE TREFFER=["+m.join(" // ")+"] bodyLen="+t.length})()' >> "$LOG" 2>&1

# 4. Priorisieren (falls ein Button da ist)
ab eval '(()=>{const b=[...document.querySelectorAll("button")].find(x=>/Priorisier/.test(x.textContent||""));if(!b)return "NO_PRIORITIZE_BTN";if(b.disabled)return "PRIORITIZE_DISABLED";b.click();return "PRIORITIZE_CLICKED"})()' >> "$LOG" 2>&1
sleep 10
ab eval '(()=>{const t=document.body.innerText;const m=(t.match(/[^\n]{0,80}(aufgebraucht|Abo nötig|subscription|Limit erreicht|fehlgeschlagen)[^\n]{0,80}/gi)||[]).slice(0,3);return "AFTER_PRIORITIZE TREFFER=["+m.join(" // ")+"] bodyLen="+t.length})()' >> "$LOG" 2>&1
ab screenshot "$E/shots/41-p3-priorisieren-blockiert.png" >> "$LOG" 2>&1

# 5. DB: unverändert?
cd /home/team/shared/site && bun --env-file=.env run scripts/_kontingent-2026-10-22/state.ts state > "$E/logs/40-p3-gate-db.json" 2>&1
echo "P3_ZAHLER: $(grep -E '"used"|"remaining"' "$E/logs/40-p3-gate-db.json" | tr -d ' ' | tr '\n' ' ')" >> "$LOG"
echo "FERTIG_P3" >> "$LOG"
