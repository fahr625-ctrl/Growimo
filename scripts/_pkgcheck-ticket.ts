/* Mint a Clerk sign-in token for a given PROD user id (test accounts only). */
const id = process.argv[2];
const out = process.argv[3] ?? "/tmp/pkg-ticket.txt";
const key = process.env.CLERK_SECRET_KEY_PROD ?? "";
if (!key.startsWith("sk_live_")) { console.error("kein sk_live_ Key"); process.exit(1); }
if (id === "user_3KQScMnVPi30zj12OTNSJluvNvK") { console.error("Owner-Konto gesperrt"); process.exit(1); }
const H = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
const u = await fetch(`https://api.clerk.com/v1/users/${id}`, { headers: H });
const uj: any = await u.json();
if (!u.ok) { console.error("user lookup failed", u.status, uj?.errors?.[0]?.message); process.exit(1); }
const t = await fetch("https://api.clerk.com/v1/sign_in_tokens", { method: "POST", headers: H, body: JSON.stringify({ user_id: id, expires_in_seconds: 3600 }) });
const tj: any = await t.json();
if (!t.ok || !tj?.token) { console.error("token failed", t.status, tj?.errors?.[0]?.message); process.exit(1); }
await Bun.write(out, tj.token);
console.log(JSON.stringify({ id, email: uj.email_addresses?.[0]?.email_address, created: uj.created_at, banned: uj.banned, locked: uj.locked, tokenFile: out, tokenLen: tj.token.length }));
