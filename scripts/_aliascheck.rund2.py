import json, urllib.request, pathlib

tok = json.loads(pathlib.Path("/home/agent-lead/.local/share/com.vercel.cli/auth.json").read_text())["token"]
prj = json.loads(pathlib.Path("/home/team/shared/site/.vercel/project.json").read_text())
tid = prj["orgId"]
for host in ["site-84753zczw-growimo.vercel.app", "site-qgs6gks7h-growimo.vercel.app"]:
    url = f"https://api.vercel.com/v13/deployments/{host}?teamId={tid}"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {tok}"})
    d = json.loads(urllib.request.urlopen(req, timeout=60).read())
    print(json.dumps({
        "url": d.get("url"), "id": d.get("id"), "readyState": d.get("readyState"),
        "target": d.get("target"), "createdAt": d.get("createdAt"),
        "aliasAssigned": d.get("aliasAssigned"), "alias": d.get("alias"),
        "projectId": d.get("projectId"),
    }, ensure_ascii=False))

# Alias -> welches Deployment
url = f"https://api.vercel.com/v4/aliases?teamId={tid}&limit=50"
req = urllib.request.Request(url, headers={"Authorization": f"Bearer {tok}"})
a = json.loads(urllib.request.urlopen(req, timeout=60).read())
for al in a.get("aliases", []):
    if "growimo" in (al.get("alias") or "") and al.get("deploymentId"):
        print(json.dumps({"alias": al.get("alias"), "deploymentId": al.get("deploymentId"),
                          "projectId": al.get("projectId"), "createdAt": al.get("createdAt")}, ensure_ascii=False))
