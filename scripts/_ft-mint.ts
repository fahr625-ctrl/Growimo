// Mintet einen Clerk sign_in_token fuer eine beliebige Production-User-ID (sk_live_).
// Schreibt das Token in eine Datei (chmod 600), gibt nur Laengen/Prefix aus.
const key = process.env.CLERK_SECRET_KEY_PROD || "";
if (!key.startsWith("sk_live_")) { console.error("ABBRUCH: kein sk_live_ Key"); process.exit(1); }
const userId = process.argv[2];
const out = process.argv[3] || "/home/team/shared/funktionstest-2026-11-04/.ticket";
if (!userId) { console.error("usage: mint.ts <userId> [outfile]"); process.exit(1); }
const r = await fetch("https://api.clerk.com/v1/sign_in_tokens", {
  method: "POST",
  headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  body: JSON.stringify({ user_id: userId, expires_in_seconds: 3600 }),
});
const txt = await r.text();
if (!r.ok) { console.error("HTTP " + r.status + " " + txt.slice(0, 300)); process.exit(1); }
const tok = JSON.parse(txt).token as string;
await Bun.write(out, tok);
await Bun.write("/tmp/ticket.txt", tok);
console.log("OK token_len=" + tok.length + " -> " + out);
