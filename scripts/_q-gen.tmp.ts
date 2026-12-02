import { getDb } from "../src/db/index";
const sql = getDb();
const u: any = await sql`SELECT id FROM users WHERE clerk_id = 'user_3JZ1X21pNidksnLIqznjqXzGQoN'`;
const uid = u[0].id;
const rows: any = await sql`SELECT content_type, LEFT(COALESCE(title,''),60) AS title, created_at FROM generated_content WHERE user_id = ${uid} ORDER BY created_at ASC`;
console.log("ROWS", rows.length);
for (const r of rows) console.log(r.created_at.toISOString(), "|", r.content_type, "|", r.title);
const pr: any = await sql`SELECT id, LEFT(COALESCE(name,''),40) AS name, created_at FROM projects WHERE user_id = ${uid} ORDER BY created_at DESC LIMIT 5`;
console.log("PROJECTS", JSON.stringify(pr));
