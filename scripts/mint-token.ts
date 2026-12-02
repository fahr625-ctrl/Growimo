import { getDb } from "../src/db/index";
const SECRET = process.env.CLERK_SECRET_KEY!;
const API = "https://api.clerk.com/v1";
const USER_ID = "user_3IYfD4pQhQ1HKjH6pb7tlLkQnAo";
async function main() {
  const res = await fetch(`${API}/sign_in_tokens`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` },
    body: JSON.stringify({ user_id: USER_ID, expires_in_seconds: 3600 }),
  });
  const text = await res.text();
  console.log("STATUS", res.status);
  console.log("TOKEN", text);
  const sql = getDb();
  const b = await sql`SELECT id,email,approved FROM beta_signups WHERE LOWER(email)='e2e-pinterest@ctomail.io'`;
  console.log("BETA", JSON.stringify(b));
}
main().catch(e=>{console.error("ERR",e);process.exit(1);});
