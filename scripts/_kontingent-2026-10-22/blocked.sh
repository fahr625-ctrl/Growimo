#!/usr/bin/env bash
# TESTPUNKT 3: 4. Generierung bei 3/3 — muss fail-closed blockiert werden UND
# einen SICHTBAREN Banner (quota_subscription_required) zeigen.
# Unterscheidung: der bestehende UsageStatus-Banner ist schon vor dem Klick da
# (Baseline) — der NEUE, laufbezogene Banner enthaelt "Kontingent erschöpft".
set -u
S=kontingent22
E=/home/team/shared/kontingent-einmalig-2026-10-22
IDEA="${1:-Personalisierte Kerze aus Sojawachs}"
ab() { timeout 150 agent-browser --session "$S" "$@"; }
enc() { python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))" "$1"; }
LOG=$E/logs/30-blockiert.log
: > "$LOG"
echo "=== BLOCKIERTE 4. GENERIERUNG $(date -u +%FT%TZ) ===" >> "$LOG"

ab eval '(()=>{history.pushState({},"","/app");window.dispatchEvent(new PopStateEvent("popstate"));return "PUSHED_APP"})()' >> "$LOG" 2>&1
sleep 3
ab eval "(()=>{history.pushState({},'','/app/new-project?idea=$(enc "$IDEA")');window.dispatchEvent(new PopStateEvent('popstate'));return 'PUSHED'})()" >> "$LOG" 2>&1
sleep 8

# BASELINE vor dem Klick
ab eval '(()=>{const t=document.body.innerText;const st=[...document.querySelectorAll("[role=status],[role=alert]")].map(e=>e.innerText.replace(/\s+/g," ").trim());const q=(t.match(/\d+\s+von\s+\d+[^\n]{0,45}/g)||[]).slice(0,3);const tiles=[...document.querySelectorAll("[data-strategy-tile]")].map(b=>b.getAttribute("data-strategy-tile"));return "BASELINE tiles="+tiles.length+" QUOTA=["+q.join(" | ")+"] STATUSN="+st.length+" STATUS=["+st.join(" || ").slice(0,300)+"]"})()' >> "$LOG" 2>&1
ab screenshot "$E/shots/30-blockiert-baseline.png" >> "$LOG" 2>&1

ab eval '(()=>{const b=document.querySelector("[data-strategy-tile=\"pinterest\"]");if(!b)return "NO_TILE";b.click();return "TILE_CLICKED"})()' >> "$LOG" 2>&1
sleep 2
ab eval '(()=>{const c=[...document.querySelectorAll("button")].find(b=>/Strategie erstellen/.test(b.textContent||"")&&b.offsetParent!==null);if(!c)return "NO_CTA";if(c.disabled)return "CTA_DISABLED";c.click();return "CTA_CLICKED"})()' >> "$LOG" 2>&1

for i in $(seq 1 12); do
  sleep 5
  R=$(ab eval '(()=>{const t=document.body.innerText;const st=[...document.querySelectorAll("[role=status],[role=alert]")].map(e=>e.innerText.replace(/\s+/g," ").trim());const err=(t.match(/[^\n]{0,90}(Kontingent ersch|aufgebraucht|Abo nötig|brauchst du ein Abo|Generierung fehlgeschlagen|Limit erreicht)[^\n]{0,90}/gi)||[]).slice(0,4);return "POLL i='$i' len="+t.length+" STATUSN="+st.length+" QUOTA_BANNER="+(/Kontingent ersch/.test(t)?"YES":"NO")+" STATUS=["+st.join(" || ").slice(0,300)+"] TREFFER=["+err.join(" // ").slice(0,400)+"]"})()' 2>&1)
  echo "$R" >> "$LOG"
  echo "$R" | grep -q 'QUOTA_BANNER=YES' && break
done
sleep 2
ab screenshot "$E/shots/30-blockiert-banner.png" >> "$LOG" 2>&1
ab eval 'document.body.innerText' > "$E/logs/30-blockiert-body.txt" 2>&1

cd /home/team/shared/site && bun --env-file=.env run scripts/_kontingent-2026-10-22/state.ts state > "$E/logs/30-blockiert-db.json" 2>&1
echo "BLOCKIERT_ZAHLER: $(grep -E '"used"|"remaining"' "$E/logs/30-blockiert-db.json" | tr -d ' ' | tr '\n' ' ')" >> "$LOG"
echo "FERTIG_BLOCKIERT" >> "$LOG"
