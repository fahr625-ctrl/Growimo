import json, sys
p = sys.argv[1] if len(sys.argv) > 1 else "/home/team/shared/launch-check-ergebnis-2026-10-11/db-snapshot-pre.json"
d = json.load(open(p))["data"]
keys = sys.argv[2].split(",") if len(sys.argv) > 2 else None
for k, v in d.items():
    if keys and k not in keys:
        continue
    s = json.dumps(v, indent=1, ensure_ascii=False)
    if len(s) > 2500:
        s = s[:2500] + " …TRUNC"
    print("### " + k)
    print(s)
print("### ERRS")
for k, v in d.items():
    if isinstance(v, str) and v.startswith("ERR"):
        print("  ", k, v[:160])
