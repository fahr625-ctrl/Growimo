/* F2 click-through E2E setup: synthetic Clerk user + beta approval + sign-in token.
 * Run: bun --env-file=.env scripts/_f2-setup.ts   (writes ticket to /home/team/shared/e2e/abn-ticket.txt)
 * Never touches the owner account. */
import { getDb } from "../src/db/index";
import fs from "fs";

const SECRET = process.env.CLERK_SECRET_KEY!;
const API = "https://api.clerk.com/v1";
const STAMP = Date.now().toString(36).slice(-5);
const TEST_EMAIL = `e2e-abn-${STAMP}@ctomail.io`;
const FIRST = "E2E";
const LAST = "F2Bot";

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
      email_address: [TEST_EMAIL],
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
  console.log("USER_PREFIX", userId.slice(0, 10) + "…", "email", TEST_EMAIL);

  // Beta-Rabatt (Beta-Ende 2026-10-08: Zugang ist offen; diese Zeile hält nur
  // den lebenslangen BETA50-Rabatt für den Testnutzer am Leben).
  // Beta-Ende (Owner-Auftrag 2026-10-08): `approved` MUSS hier explizit TRUE sein —
    // der DB-Default ist jetzt FALSE (keine Auto-Freischaltung mehr). Ohne diesen
    // expliziten Wert gäbe es für den Testnutzer keinen BETA50-Rabatt mehr.
  const sql = getDb();
  try {
    await sql`INSERT INTO beta_signups (first_name, email, approved)
      VALUES (${FIRST + " " + LAST}, ${TEST_EMAIL}, TRUE)`;
    console.log("BETA row inserted");
  } catch (e: any) {
    console.log("BETA insert warn:", String(e.message).slice(0, 160));
  }
  const rows: any = await sql`SELECT email, approved FROM beta_signups WHERE email = ${TEST_EMAIL}`;
  console.log("BETA check:", JSON.stringify(rows));

  const t = await clerk("/sign_in_tokens", {
    method: "POST",
    body: JSON.stringify({ user_id: userId, expires_in_seconds: 3600 }),
  });
  if (t.status !== 200 || !t.json?.token) {
    console.log("TOKEN FAIL", t.status, (t.text || "").slice(0, 300));
    process.exit(1);
  }
  fs.mkdirSync("/home/team/shared/e2e", { recursive: true });
  fs.writeFileSync("/home/team/shared/e2e/abn-ticket.txt", t.json.token);
  fs.writeFileSync("/home/team/shared/e2e/abn-user.txt", userId);
  console.log("TOKEN_LEN", t.json.token.length, "written to /home/team/shared/e2e/abn-ticket.txt");
}
main().catch((e) => { console.error(e); process.exit(1); });
