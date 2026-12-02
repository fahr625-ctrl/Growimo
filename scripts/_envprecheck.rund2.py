import json, urllib.request, pathlib

tok = json.loads(pathlib.Path("/home/agent-lead/.local/share/com.vercel.cli/auth.json").read_text())["token"]
prj = json.loads(pathlib.Path("/home/team/shared/site/.vercel/project.json").read_text())
pid = prj["projectId"]
url = f"https://api.vercel.com/v9/projects/{pid}/env?decrypt=false&teamId={prj['orgId']}"
req = urllib.request.Request(url, headers={"Authorization": f"Bearer {tok}"})
d = json.loads(urllib.request.urlopen(req, timeout=60).read())

print("projectId:", pid, "orgId:", prj["orgId"])
for e in d.get("envs", []):
    if e["key"] not in ("STRIPE_WEBHOOK_SECRET", "STRIPE_SECRET_KEY"):
        continue
    print(json.dumps({
        "key": e["key"], "type": e.get("type"), "target": e.get("target"),
        "createdAt": e.get("createdAt"), "updatedAt": e.get("updatedAt"),
        "value": e.get("value", "<absent>"), "id": e.get("id"),
    }, ensure_ascii=False))
print("TOTAL envs:", len(d.get("envs", [])))
print("count STRIPE_WEBHOOK_SECRET:", sum(1 for e in d.get("envs", []) if e["key"] == "STRIPE_WEBHOOK_SECRET"))
