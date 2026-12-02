import { getDb } from "../src/db/index";
const sql = getDb();
const u = await sql`SELECT id,email FROM users WHERE email='e2e-pinterest@ctomail.io'`;
console.log("USER", JSON.stringify(u));
if (u.length) {
  const p = await sql`SELECT id,title,created_at FROM projects WHERE user_id=${u[0].id} ORDER BY created_at DESC LIMIT 1`;
  console.log("NEWEST_PROJECT", JSON.stringify(p));
  if (p.length) {
    const g = await sql`SELECT content_type,length(body) AS blen FROM generated_content WHERE project_id=${p[0].id}`;
    console.log("CONTENT_TYPES", JSON.stringify(g));
  }
}
process.exit(0);
