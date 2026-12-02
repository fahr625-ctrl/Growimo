#!/bin/bash
# P3-Nachher-Beleg: Auswertung + Cleanup in EINEM Lauf (Bash-Konsole laggt).
set -u
cd /home/team/shared/site || exit 1
source /etc/profile.d/cto-env-vars.sh
L=/home/team/shared/kontingent-einmalig-2026-10-22/logs
OUT=/tmp/p3_eval.txt
: > "$OUT"

echo "=== DB-SNAPSHOTS ===" >> "$OUT"
python3 - >> "$OUT" 2>&1 <<'PY'
import json, os
L='/home/team/shared/kontingent-einmalig-2026-10-22/logs'
files=['201-p3-nachher-db-01-vorher-teil1.json','204-p3-nachher-db-02-nachher-teil1.json',
       '205-p3-nachher-db-03-set-used3.json','206-p3-nachher-db-04-vorher-teil2.json',
       '209-p3-nachher-db-05-nachher-teil2.json']
for f in files:
    p=os.path.join(L,f)
    if not os.path.exists(p):
        print(f,'MISSING'); continue
    d=json.load(open(p))
    if 'label' in d:
        print(f"{f} | label={d['label']} plan={d['planTier']} period={d['period']} used={d['used']} remaining={d['remaining']} evTotal={d['usageEventsTotal']} usageMonthly={json.dumps(d['usageMonthly'])} subs={len(d['subscriptions'])} projects={d['projectsTotal']}")
    else:
        print(f"{f} | MODE {json.dumps(d)[:240]}")
PY

echo "" >> "$OUT"
echo "=== ROHANTWORTEN TEIL 1 (ohne Session) ===" >> "$OUT"
python3 - >> "$OUT" 2>&1 <<'PY'
import json
d=json.load(open('/home/team/shared/kontingent-einmalig-2026-10-22/logs/202-p3-nachher-teil1-nosession.json'))
print('summary:',json.dumps(d['summary']))
for r in d['rows']:
    if r['variant']=='nocookie' or r['fn']=='improveByScoreServer':
        print(f"[{r['variant']}/{r['fn']}] HTTP {r['http']} {r['ms']}ms -> {r['raw'][:260]}")
PY

echo "" >> "$OUT"
echo "=== ROHANTWORTEN TEIL 2 (Session + 3/3) ===" >> "$OUT"
python3 - >> "$OUT" 2>&1 <<'PY'
import json
d=json.load(open('/home/team/shared/kontingent-einmalig-2026-10-22/logs/207-p3-nachher-teil2-limit.json'))
print('summary:',json.dumps(d['summary']))
print('session:',json.dumps(d['session']))
for r in d['rows']:
    print(f"[{r['fn']}] HTTP {r['http']} {r['ms']}ms verdict={r['verdict']} -> {r['raw'][:300]}")
PY

echo "" >> "$OUT"
echo "=== CLEANUP ===" >> "$OUT"
bun --env-file=.env run scripts/_kontingent-2026-10-22/state.ts cleanup --apply --cutoff=2026-10-23T19:00:00Z >> "$OUT" 2>&1
echo "RC_CLEANUP=$?" >> "$OUT"
echo "" >> "$OUT"
echo "=== ENDSTATE ===" >> "$OUT"
bun --env-file=.env run scripts/_kontingent-2026-10-22/state.ts state > "$L/210-p3-nachher-db-06-endstate-cleanup.json" 2>&1
python3 - >> "$OUT" 2>&1 <<'PY'
import json
d=json.load(open('/home/team/shared/kontingent-einmalig-2026-10-22/logs/210-p3-nachher-db-06-endstate-cleanup.json'))
print(f"label={d['label']} plan={d['planTier']} period={d['period']} used={d['used']} remaining={d['remaining']} evTotal={d['usageEventsTotal']} usageMonthly={json.dumps(d['usageMonthly'])} subs={len(d['subscriptions'])}")
PY
echo "FERTIG" >> "$OUT"
