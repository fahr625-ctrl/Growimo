// LAUNCH-CHECK: Owner-Sign-in-Token minten (KEIN Impersonation — Owner-Konto selbst, freigegeben).
// Key ausschließlich aus process.env. Es wird NIE Key-Material ausgegeben (nur Präfix + Länge).
// Aufruf: bun run scripts/_lc-ticket.ts   (Key muss in der Umgebung liegen)
const OWNER = "user_3KQScMnVPi30zj12OTNSJluvNvK";
const CANDIDATES = ["CLERK_SECRET_KEY_PROD", "CLERK_SECRET_KEY"];
let key = "";
let src = "";
// Bevorzugt einen LIVE-Key; erst danach irgendeinen sk_-Key (Instanz wird ohnehin geprüft).
for (const n of CANDIDATES) {
  const v = process.env[n];
  if (v && v.startsWith("sk_live_")) { key = v; src = n; break; }
}
if (!key) for (const n of CANDIDATES) {
  const v = process.env[n];
  if (v && v.startsWith("sk_")) { key = v; src = n; break; }
}
if (!key) { console.error("FAIL: kein Clerk-Secret-Key in der Umgebung (geprüft: " + CANDIDATES.join(", ") + ")"); process.exit(2); }
console.log(`key source=${src} prefix=${key.slice(0, 8)} len=${key.length}`);

const H = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

const inst = await fetch("https://api.clerk.com/v1/instance", { headers: H });
console.log("instance http=" + inst.status);
const ij: any = await inst.json();
console.log("instance id=" + ij.id + " env=" + ij.environment_type);
if (ij.environment_type !== "production") { console.error("FAIL: nicht die Production-Instanz"); process.exit(3); }

const u = await fetch(`https://api.clerk.com/v1/users/${OWNER}`, { headers: H });
console.log("owner lookup http=" + u.status);
if (u.status === 200) {
  const uj: any = await u.json();
  console.log("owner emails=" + (uj.email_addresses || []).map((e: any) => e.email_address).join(","));
}

const t = await fetch("https://api.clerk.com/v1/sign_in_tokens", {
  method: "POST", headers: H,
  body: JSON.stringify({ user_id: OWNER, expires_in_seconds: 1800 }),
});
console.log("sign_in_token http=" + t.status);
const tj: any = await t.json();
if (!tj.token) { console.error("FAIL: kein Token: " + JSON.stringify(tj).slice(0, 200)); process.exit(4); }
await Bun.write("/tmp/lc-ticket.txt", tj.token);
console.log("WROTE /tmp/lc-ticket.txt len=" + tj.token.length);
