/* Auto-Save E2E setup: synthetic Clerk user + beta_signups-Rabattzeile (direkt in der
 * DB — der öffentliche Signup-Endpoint ist seit dem Beta-Ende geschlossen) + sign-in token.
 * Run: bun --env-file=.env scripts/_autosave-e2e-setup.ts
 * Writes: /tmp/autosave-user.txt (clerk id), /tmp/autosave-ticket.txt (sign-in token).
 * Never touches the owner account or the demo user. */
import fs from "fs";

const SECRET = process.env.CLERK_SECRET_KEY!;
const API = "https://api.clerk.com/v1";
const STAMP = Date.now().toString(36).slice(-5);
const EMAIL = `e2e-autosave-${STAMP}@ctomail.io`;
const FIRST = "E2E";
const LAST = "Autosave";

async function clerk(path: string, init: RequestInit = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SECRET}`,
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

async function main() {
  if (!SECRET || !SECRET.startsWith("sk_test_")) {
    console.log("ABORT: no sk_test_ CLERK_SECRET_KEY in env");
    process.exit(1);
  }
  const u = await clerk("/users", {
    method: "POST",
    body: JSON.stringify({
      email_address: [EMAIL],
      first_name: FIRST,
      last_name: LAST,
      skip_password_requirement: true,
    }),
  });
  if (u.status !== 200 || !u.json?.id) {
    console.log("CREATE FAIL", u.status, (u.text || "").slice(0, 300));
    process.exit(1);
  }
  const userId: string = u.json.id;
  console.log("USER", userId, "email", EMAIL);

  // Beta-Ende (Owner-Auftrag 2026-10-08): POST /api/beta-signup antwortet nur
  // noch mit HTTP 410 und legt KEINE Zeile mehr an. Für den App-Zugriff ist die
  // Zeile ohnehin nicht mehr nötig (Gate offen); für den BETA50-Rabatt-Pfad
  // legen wir die approved-Zeile direkt in der DB an (explizit approved = TRUE,
  // weil der DB-Default jetzt FALSE ist).
  if (process.env.DATABASE_URL) {
    const { getDb } = await import("../src/db/index");
    const sql = getDb();
    await sql`INSERT INTO beta_signups (first_name, email, approved)
      VALUES (${FIRST + " " + LAST}, ${EMAIL}, TRUE)`;
    console.log("BETA_ROW inserted (approved=true, direct DB)");
  } else {
    console.log("BETA_ROW skipped (no DATABASE_URL in env)");
  }

  const t = await clerk("/sign_in_tokens", {
    method: "POST",
    body: JSON.stringify({ user_id: userId, expires_in_seconds: 3600 }),
  });
  if (t.status !== 200 || !t.json?.token) {
    console.log("TOKEN FAIL", t.status, (t.text || "").slice(0, 300));
    process.exit(1);
  }
  fs.writeFileSync("/tmp/autosave-user.txt", userId);
  fs.writeFileSync("/tmp/autosave-ticket.txt", t.json.token);
  fs.writeFileSync("/tmp/autosave-email.txt", EMAIL);
  console.log("TOKEN_LEN", t.json.token.length);
}
main().catch((e) => { console.error(e); process.exit(1); });
