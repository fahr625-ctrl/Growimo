#!/usr/bin/env bash
cd /home/team/shared/site
D=/home/team/shared/launch-check-ergebnis-2026-10-11
S=$D/screenshots
bash scripts/_lc-goto.sh /app/admin-tracking 14 /tmp/lc-js-admin.js /tmp/lc-p3-tracking.txt "$S/02-owner-admin-tracking.png"
sleep 5
bash scripts/_lc-goto.sh /app/admin-analytics 16 /tmp/lc-js-admin.js /tmp/lc-p3-analytics.txt "$S/03-owner-admin-analytics.png"
sleep 5
bash scripts/_lc-goto.sh /app/settings 10 /tmp/lc-js-settings.js /tmp/lc-p3-settings.txt "$S/04-owner-settings-badge.png"
echo ALLDONE
