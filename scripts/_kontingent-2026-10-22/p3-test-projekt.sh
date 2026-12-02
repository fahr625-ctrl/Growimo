#!/usr/bin/env bash
# P3-Gate Teil 2: Verbessern / Auf 80+ / Priorisieren auf der PROJEKTSEITE
# (ScoreCard + PrioritizeCard liegen dort) — Kontingent erschöpft (3/3).
set -u
S=kontingent22
E=/home/team/shared/kontingent-einmalig-2026-10-22
PID="${1:?project id}"
ab() { timeout 150 agent-browser --session "$S" "$@"; }
LOG=$E/logs/42-p3-gate-projekt.log
: > "$LOG"
echo "=== P3-GATE PROJEKT $PID $(date -u +%FT%TZ) ===" >> "$LOG"

# 1. SPA-Navigation auf die Projektseite (erst /app, dann Projekt -> Remount)
ab eval '(()=>{history.pushState({},"","/app");window.dispatchEvent(new PopStateEvent("popstate"));return "PUSHED_APP"})()' >> "$LOG" 2>&1
sleep 3
ab eval "(()=>{history.pushState({},'','/app/projects/$PID');window.dispatchEvent(new PopStateEvent('popstate'));return 'PUSHED_PROJ'})()" >> "$LOG" 2>&1
sleep 10

# 2. Lagebild: alle Buttons + Status-Texte
ab eval '(()=>{const bs=[...document.querySelectorAll("button")].map(b=>(b.textContent||"").replace(/\s+/g," ").trim()).filter(t=>t&&t.length<40);const st=[...document.querySelectorAll("[role=status],[role=alert]")].map(e=>e.innerText.replace(/\s+/g," ").trim());return "URL="+location.pathname+" bodyLen="+document.body.innerText.length+" BTNS=["+bs.join(" | ")+"] STATUSN="+st.length})()' >> "$LOG" 2>&1
ab screenshot "$E/shots/42-p3-projekt-vorher.png" >> "$LOG" 2>&1

# 3. "Verbessern" klicken
ab eval '(()=>{const b=[...document.querySelectorAll("button")].find(x=>/Verbessern/.test(x.textContent||"")&&!/80\+/.test(x.textContent||""));if(!b)return "NO_IMPROVE_BTN";if(b.disabled)return "IMPROVE_DISABLED";b.scrollIntoView({block:"center"});b.click();return "IMPROVE_CLICKED"})()' >> "$LOG" 2>&1
for i in 1 2 3 4 5 6; do
  sleep 5
  ab eval '(()=>{const t=document.body.innerText;const st=[...document.querySelectorAll("[role=status],[role=alert]")].map(e=>e.innerText.replace(/\s+/g," ").trim());const m=(t.match(/[^\n]{0,90}(aufgebraucht|Abo nötig|brauchst du ein Abo|subscription|Limit erreicht|fehlgeschlagen|Fehler|error)[^\n]{0,90}/gi)||[]).slice(0,3);return "P3POLL i='$i' STATUSN="+st.length+" STATUS=["+st.join(" || ").slice(0,300)+"] TREFFER=["+m.join(" // ").slice(0,400)+"]"})()' >> "$LOG" 2>&1
done
ab screenshot "$E/shots/42-p3-improve-blockiert.png" >> "$LOG" 2>&1

# 4. Priorisieren
ab eval '(()=>{const b=[...document.querySelectorAll("button")].find(x=>/Priorisier/.test(x.textContent||""));if(!b)return "NO_PRIORITIZE_BTN";if(b.disabled)return "PRIORITIZE_DISABLED";b.scrollIntoView({block:"center"});b.click();return "PRIORITIZE_CLICKED"})()' >> "$LOG" 2>&1
sleep 12
ab eval '(()=>{const t=document.body.innerText;const m=(t.match(/[^\n]{0,90}(aufgebraucht|Abo nötig|brauchst du ein Abo|subscription|Limit erreicht|fehlgeschlagen)[^\n]{0,90}/gi)||[]).slice(0,3);return "AFTER_PRIORITIZE TREFFER=["+m.join(" // ").slice(0,400)+"] bodyLen="+t.length})()' >> "$LOG" 2>&1
ab screenshot "$E/shots/42-p3-priorisieren.png" >> "$LOG" 2>&1
ab eval 'document.body.innerText' > "$E/logs/42-p3-projekt-body.txt" 2>&1

cd /home/team/shared/site && bun --env-file=.env run scripts/_kontingent-2026-10-22/state.ts state > "$E/logs/42-p3-gate-projekt-db.json" 2>&1
echo "P3B_ZAHLER: $(grep -E '"used"|"remaining"' "$E/logs/42-p3-gate-projekt-db.json" | tr -d ' ' | tr '\n' ' ')" >> "$LOG"
echo "FERTIG_P3B" >> "$LOG"
