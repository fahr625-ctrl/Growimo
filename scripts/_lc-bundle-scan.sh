#!/usr/bin/env bash
# Vollständiger Live-Bundle-Scan (read-only GET) — nulltest für pre-deploy-Gate-Marker.
set -u
exec > /tmp/lc-bundle-scan.txt 2>&1
D=/tmp/lc-allchunks
rm -rf "$D"; mkdir -p "$D"
# 1. Chunk-Namen aus dem Entry-Bundle und dem SSR-HTML sammeln (Transitiv: 2 Runden)
grep -rhao 'assets/[A-Za-z0-9_.-]*\.js' /tmp/lc-chunks 2>/dev/null | sort -u > /tmp/lc-all-list.txt
grep -ao 'assets/[A-Za-z0-9_.-]*\.js' /tmp/lc-root2.html | sort -u >> /tmp/lc-all-list.txt
sort -u /tmp/lc-all-list.txt -o /tmp/lc-all-list.txt
echo "Runde 1: $(wc -l < /tmp/lc-all-list.txt) Chunks"
n=0
while read -r c; do curl -s --compressed -o "$D/$(basename "$c")" "https://www.growimo.app/$c"; n=$((n+1)); done < /tmp/lc-all-list.txt
echo "geladen: $n"
for r in 1 2; do
  grep -rhao 'assets/[A-Za-z0-9_.-]*\.js' "$D" 2>/dev/null | sort -u > /tmp/lc-all-list2.txt
  NEW=$(comm -13 /tmp/lc-all-list.txt /tmp/lc-all-list2.txt | grep -v '^$' || true)
  if [ -n "$NEW" ]; then echo "$NEW" | while read -r c; do curl -s --compressed -o "$D/$(basename "$c")" "https://www.growimo.app/$c"; done
    cat /tmp/lc-all-list2.txt | sort -u > /tmp/lc-all-list.txt; echo "Runde $((r+1)): neu geladen"
  else echo "Runde $((r+1)): keine neuen Chunks"; break; fi
done
echo "Dateien: $(ls "$D" | wc -l)  Größe: $(du -sh "$D" | cut -f1)"
echo
echo "=== MARKER-TABELLE (Live-Bundle www.growimo.app) ==="
echo -n "Production-Key pk_live_Y2xlcmsuZ3Jvd2ltby5hcHAk (ERWARTET >0, Gate-PFLICHT): "; grep -rla 'pk_live_Y2xlcmsuZ3Jvd2ltby5hcHAk' "$D" | wc -l
echo -n "Dev-Instanz-Marker touching-catfish (ERWARTET 0):                               "; grep -rla 'touching-catfish' "$D" | wc -l
echo -n "Dev-Owner-ID user_3H2tr (ERWARTET 0):                                          "; grep -rla 'user_3H2tr' "$D" | wc -l
echo -n "Prod-Owner-ID user_3KQScMnVPi30zj12OTNSJluvNvK (ERWARTET >0):                  "; grep -rla 'user_3KQScMnVPi30zj12OTNSJluvNvK' "$D" | wc -l
echo -n "Owner-UI 'Owner / Administration' (ERWARTET >0):                               "; grep -rla 'Owner / Administration' "$D" | wc -l
echo -n "Owner-Badge-Key 'owner_badge' oder 'owner_access' (ERWARTET >0):               "; grep -rlao 'owner_badge\|owner_access\|ownerAdmin' "$D" | wc -l
echo -n "i18n beta_admin_title (ERWARTET >0):                                           "; grep -rla 'beta_admin_title' "$D" | wc -l
echo -n "M4-Fix-Marker: 'A/B-Varianten' im i18n (ERWARTET >0):                          "; grep -rla 'A/B-Varianten' "$D" | wc -l
echo
echo "=== exakte Trefferzahlen (Dateien) ==="
for m in 'pk_live_Y2xlcmsuZ3Jvd2ltby5hcHAk' 'user_3KQScMnVPi30zj12OTNSJluvNvK' 'Owner / Administration'; do
  echo "--- $m"; grep -rla "$m" "$D" | sed "s|$D/||"
done
echo "DONE"
