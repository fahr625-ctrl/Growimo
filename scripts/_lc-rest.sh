#!/usr/bin/env bash
# LAUNCH-CHECK Rest-Punkte: Preise, Billing, Bildgenerierung (1 echte Generierung, Owner-Override).
cd /home/team/shared/site
D=/home/team/shared/launch-check-ergebnis-2026-10-11
S=$D/screenshots
SK=/home/team/shared/skills/growimo-bild-latenz-messung

# ---- Punkt 4a: Preise (DE) ----
bash scripts/_lc-goto.sh /app/pricing 12 /tmp/lc-js-pricing.js /tmp/lc-p4-pricing.txt "$S/05-preise-de.png"
sleep 4
# ---- Punkt 4b: Billing ----
bash scripts/_lc-goto.sh /app/billing 14 /tmp/lc-js-billing.js /tmp/lc-p4-billing.txt "$S/06-billing-pro.png"
sleep 4
# ---- Punkt 5: Bildgenerierung im Studio ----
{
  echo "=== Studio betreten (In-App-Klick) ==="
  agent-browser --session lc eval "(()=>{const a=[...document.querySelectorAll('a')].find(x=>(x.getAttribute('href')||'').includes('/app/image-studio'));if(!a)return 'NO_ANCHOR';a.click();return 'CLICKED_ANCHOR'})()"
  sleep 10
  agent-browser --session lc get url
  echo "=== rig armieren ==="
  agent-browser --session lc eval "$(cat $SK/rig.js)"
  echo "=== Prompt setzen ==="
  agent-browser --session lc eval "$(cat /tmp/lc-js-setprompt.js)"
  sleep 2
  echo "=== Klick ==="
  agent-browser --session lc eval "$(cat $SK/click.js)"
  for i in 1 2 3 4 5 6 7; do
    sleep 20
    echo "--- poll $i ---"
    agent-browser --session lc eval "$(cat $SK/probe-end.js)"
  done
  agent-browser --session lc screenshot --full "$S/07-bildgenerierung.png"
} > /tmp/lc-p5-image.txt 2>&1
echo "IMAGE_DONE"

# ---- Nach-Zustand DB ----
bun --env-file=.env run scripts/_lc-snapshot.ts post >> /tmp/lc-rest.log 2>&1
echo "ALLDONE"
