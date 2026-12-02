#!/usr/bin/env bash
# Kontingent 2026-10-22: EIN Kachel-Lauf (Pinterest) im bereits angemeldeten Browser.
# Aufruf: bash scripts/_kontingent-2026-10-22/run-tile.sh <nr> <ok|blocked> "<Idee>"
# Marker werden als KLARTEXT-Tokens zurueckgegeben (agent-browser escaped JSON-Quotes!).
set -u
S=kontingent22
E=/home/team/shared/kontingent-einmalig-2026-10-22
N="$1"; EXPECT="$2"; IDEA="$3"
ab() { timeout 120 agent-browser --session "$S" "$@"; }
enc() { python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))" "$1"; }
LOG=$E/logs/10-run-$N.log
: > "$LOG"
echo "=== RUN $N (erwartet: $EXPECT) $(date -u +%FT%TZ) ===" >> "$LOG"

# 0. Checkpoint-Probe
ab eval '(()=>{const t=document.body.innerText;return "CP url="+location.pathname+" bodyLen="+t.length+" cp="+(t.includes("verifying your browser")||t.includes("Failed to verify")||t.includes("Security Checkpoint")||document.title.includes("Security Checkpoint"))})()' >> "$LOG" 2>&1

# 1. SPA-Navigation (kein Dokument-Request -> kein Vercel-Checkpoint).
#    WICHTIG: erst auf eine ANDERE Route (unmount der Ergebnisansicht), sonst bleibt
#    bei nur geaenderter Query der alte step=2-State stehen und es gibt keine Kacheln.
ab eval "(()=>{history.pushState({},'','/app');window.dispatchEvent(new PopStateEvent('popstate'));return 'PUSHED_APP'})()" >> "$LOG" 2>&1
sleep 4
ab eval "(()=>{history.pushState({},'','/app/new-project?idea=$(enc "$IDEA")');window.dispatchEvent(new PopStateEvent('popstate'));return 'PUSHED'})()" >> "$LOG" 2>&1
sleep 7

# 2. Auswahlseite: Kacheln, CTA, Kontingent-Anzeige
ab eval '(()=>{const els=[...document.querySelectorAll("[data-strategy-tile]")];const cta=[...document.querySelectorAll("button")].find(b=>/Strategie erstellen/.test(b.textContent||""));const t=document.body.innerText;const m=(t.match(/\d+\s+von\s+\d+[^\n]{0,45}/g)||[]).slice(0,3);return "TILES="+els.map(b=>b.getAttribute("data-strategy-tile")).join(",")+" CTA_DISABLED="+(cta?cta.disabled:null)+" QUOTA=["+m.join(" | ")+"]"})()' >> "$LOG" 2>&1

# 3. Kachel Pinterest waehlen (Abbruch, wenn die Auswahlseite nicht da ist)
TILE=$(ab eval '(()=>{const b=document.querySelector("[data-strategy-tile=\"pinterest\"]");if(!b)return "NO_TILE";b.click();return "TILE_CLICKED"})()' 2>&1)
echo "$TILE" >> "$LOG"
if echo "$TILE" | grep -q 'NO_TILE'; then echo "ABORT_NO_TILES" >> "$LOG"; exit 2; fi
sleep 2
ab screenshot "$E/shots/10-run-$N-auswahl.png" >> "$LOG" 2>&1

# 4. CTA klicken
CTA=$(ab eval '(()=>{const c=[...document.querySelectorAll("button")].find(b=>/Strategie erstellen/.test(b.textContent||""));if(!c)return "NO_CTA";if(c.disabled)return "CTA_DISABLED";c.click();return "CTA_CLICKED"})()' 2>&1)
echo "$CTA" >> "$LOG"
if echo "$CTA" | grep -q 'NO_CTA\|CTA_DISABLED'; then echo "ABORT_CTA" >> "$LOG"; exit 3; fi

# 5. Pollen (Klartext-Marker)
for i in $(seq 1 40); do
  sleep 5
  R=$(ab eval '(()=>{const t=document.body.innerText;const st=[...document.querySelectorAll("[role=status]")].map(e=>e.innerText.replace(/\s+/g," ").trim()).filter(Boolean);const err=(t.match(/Generierung fehlgeschlagen[^\n]*/)||t.match(/Limit erreicht[^\n]*/)||t.match(/[^\n]{0,60}aufgebraucht[^\n]*/)||[])[0];return "POLL i='$i' len="+t.length+" DONE="+(/W(ö|o)rter insgesamt/.test(t)?"YES":"NO")+" BANNER="+(st.length?"YES":"NO")+" STATUSTEXT="+(st[0]||"-")+" ERR="+(err||"-")})()' 2>&1)
  echo "$R" >> "$LOG"
  echo "$R" | grep -q 'DONE=YES' && break
  echo "$R" | grep -qE 'BANNER=YES' && break
  if [ "$EXPECT" = "blocked" ] && [ "$i" -ge 10 ]; then break; fi
done
sleep 2

# 6. Abschluss
ab eval '(()=>{const t=document.body.innerText;const st=[...document.querySelectorAll("[role=status]")].map(e=>e.innerText.replace(/\s+/g," ").trim()).filter(Boolean);const q=(t.match(/\d+\s+von\s+\d+[^\n]{0,45}/g)||[]).slice(0,4);return "FINAL url="+location.pathname+" bodyLen="+t.length+" DONE="+(/W(ö|o)rter insgesamt/.test(t)?"YES":"NO")+" BANNER="+(st.length?"YES":"NO")+" STATUSTEXT=["+st.join(" || ")+"] QUOTA=["+q.join(" | ")+"]"})()' >> "$LOG" 2>&1
ab screenshot "$E/shots/10-run-$N-ergebnis.png" >> "$LOG" 2>&1
ab eval 'document.body.innerText' > "$E/logs/10-run-$N-body.txt" 2>&1

# 7. DB-Zaehler direkt danach
cd /home/team/shared/site && bun --env-file=.env run scripts/_kontingent-2026-10-22/state.ts state > "$E/logs/10-run-$N-db.json" 2>&1
echo "ZAHLER_RUN_$N: $(grep -E '"used"|"remaining"|"period"|"planTier"' "$E/logs/10-run-$N-db.json" | tr -d ' ' | tr '\n' ' ')" >> "$LOG"
echo "FERTIG_RUN_$N" >> "$LOG"
