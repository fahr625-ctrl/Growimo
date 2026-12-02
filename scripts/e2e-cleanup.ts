import { getDb } from "../src/db/index";
const sql = getDb();
const EMAIL = "e2e-pinterest@ctomail.io";
const APP_USER = "2f8b24b2-7835-43f6-8cca-fe08c03bba6f";
async function main() {
  const del = await sql`DELETE FROM beta_signups WHERE LOWER(email)=${EMAIL}`;
  console.log("beta_signups deleted rows:", del.count);
  const projects = await sql`SELECT id, title FROM projects WHERE user_id=${APP_USER}`;
  console.log("projects of test user:", JSON.stringify(projects));
  for (const p of projects as any[]) {
    const g = await sql`DELETE FROM generated_content WHERE project_id=${p.id}`;
    const pr = await sql`DELETE FROM projects WHERE id=${p.id}`;
    console.log(`deleted project ${p.id} "${p.title}" (content=${g.count}, proj=${pr.count})`);
  }
  const still = await sql`SELECT id FROM projects WHERE user_id=${APP_USER}`;
  console.log("remaining projects:", JSON.stringify(still));
}
main().catch((e) => { console.error("ERR", e); process.exit(1); });
