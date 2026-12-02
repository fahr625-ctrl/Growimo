#!/usr/bin/env bash
# LAUNCH-CHECK read-only HTTP-Proben gegen die LIVE-App (kein Write, kein Deploy).
set -u
OUT="${1:-/tmp/lc-http-out.txt}"
exec > "$OUT" 2>&1
echo "=== [1] Clerk-Production-Instanz: Registrierungsmodus (öffentliche Frontend-API, kein Secret) ==="
curl -s --compressed -o /tmp/lc-env.json -w 'http=%{http_code}\n' 'https://clerk.growimo.app/v1/environment?_clerk_js_version=6'
python3 - <<'PY'
import json
d=json.load(open('/tmp/lc-env.json'))
us=d.get('user_settings',{})
print('application_name      =', d.get('display_config',{}).get('application_name'))
print('sign_up.mode          =', us.get('sign_up',{}).get('mode'))
print('sign_up.required_flds =', [f.get('id') for f in us.get('sign_up',{}).get('attributes',{}).get('email_address',{}).get('used_for_first_factor',[]) ] if False else us.get('sign_up',{}).get('attributes',{}).get('email_address',{}).get('required'))
print('restrictions          =', json.dumps(us.get('restrictions')))
print('allowed_sign_up_modes =', us.get('sign_up',{}).get('mode'))
print('sign_in.mode          =', us.get('sign_in',{}).get('mode'))
PY

echo
echo "=== [2] Beta-Endpunkt (POST, Dummy-Adresse; Guard liest Body nicht und schreibt nicht) ==="
curl -s --compressed -o /tmp/lc-bs-410.json -w 'POST /api/beta-signup http=%{http_code}\n' \
  -X POST -H 'Content-Type: application/json' \
  -H 'Origin: https://www.growimo.app' \
  --data '{"first_name":"LaunchCheck","last_name":"Probe","email":"launch-check-probe-2026-10-11@ctomail.io"}' \
  https://www.growimo.app/api/beta-signup
cat /tmp/lc-bs-410.json; echo
echo "POST ohne Origin-Header (Kontrollprobe):"
curl -s --compressed -o /dev/null -w 'http=%{http_code}\n' -X POST -H 'Content-Type: application/json' --data '{"email":"launch-check-probe2-2026-10-11@ctomail.io"}' https://www.growimo.app/api/beta-signup

echo
echo "=== [3] Geschützte Endpunkte ohne Session (erwartet 401) ==="
for p in /api/beta-signups /api/tracking-events /api/analytics-events; do
  printf '%-24s ' "$p"; curl -s --compressed -o /dev/null -w 'http=%{http_code}\n' "https://www.growimo.app$p"
done

echo
echo "=== [4] Routen-Status (erwartet 200/307, keine 404) ==="
for p in / /app/pricing /app/sign-in /app/sign-up /app/admin-analytics /app/beta-signups /app/admin-tracking /app/billing /app/settings /app/tiktok /app/new-project /app/image-studio /robots.txt /sitemap.xml /nonexistent-404-probe; do
  printf '%-28s ' "$p"; curl -s --compressed -o /dev/null -w 'http=%{http_code}\n' "https://www.growimo.app$p"
done

echo
echo "=== [5] Live-Bundle-Scan: Production-Clerk-Key + Dev-Marker ==="
curl -s --compressed -o /tmp/lc-root2.html https://www.growimo.app/
mkdir -p /tmp/lc-chunks && rm -f /tmp/lc-chunks/*
grep -ao '/assets/[A-Za-z0-9_.-]*\.js' /tmp/lc-root2.html | sort -u > /tmp/lc-chunklist.txt
echo "chunks im HTML: $(wc -l < /tmp/lc-chunklist.txt)"
# zusätzlich: Modulpreload + alle im SSR-HTML genannten Chunks
grep -ao 'assets/[A-Za-z0-9_.-]*\.js' /tmp/lc-root2.html | sort -u >> /tmp/lc-chunklist.txt
sort -u /tmp/lc-chunklist.txt -o /tmp/lc-chunklist.txt
echo "chunks total (unique): $(wc -l < /tmp/lc-chunklist.txt)"
i=0
while read -r c; do
  i=$((i+1))
  curl -s --compressed -o "/tmp/lc-chunks/$(basename "$c")" "https://www.growimo.app${c}"
done < /tmp/lc-chunklist.txt
echo "heruntergeladen: $(ls /tmp/lc-chunks | wc -l) Dateien, $(du -sh /tmp/lc-chunks | cut -f1)"
echo -n "pk_live_Y2xlcmsuZ3Jvd2ltby5hcHAk  Treffer: "; grep -rlao 'pk_live_Y2xlcmsuZ3Jvd2ltby5hcHAk' /tmp/lc-chunks | wc -l
echo -n "Dateien mit pk_live_:            "; grep -rla 'pk_live_' /tmp/lc-chunks | wc -l
echo -n "Dev-Marker touching-catfish:     "; grep -rla 'touching-catfish' /tmp/lc-chunks | wc -l
echo -n "pk_test_ irgendwo:               "; grep -rla 'pk_test_' /tmp/lc-chunks | wc -l
echo -n "Dev-Owner-ID user_3H2tr:         "; grep -rla 'user_3H2tr' /tmp/lc-chunks | wc -l
echo -n "Prod-Owner-ID 3KQScMn:           "; grep -rla 'user_3KQScMnVPi30zj12OTNSJluvNvK' /tmp/lc-chunks | wc -l
echo -n "Owner-UI-Marker 'Owner / Administration' (i18n chunk): "; grep -rla 'Owner / Administration' /tmp/lc-chunks | wc -l
echo -n "i18n-Marker 'beta_admin_title':  "; grep -rla 'beta_admin_title' /tmp/lc-chunks | wc -l
echo
echo "=== [6] Gate-Status auf dem Live-Bundle (nur Anzeige, kein Build) ==="
echo "siehe [5]"
echo "DONE"
