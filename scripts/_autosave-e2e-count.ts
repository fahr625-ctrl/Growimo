/* Auto-Save E2E DB counters (read-only).
 * Run: bun --env-file=.env scripts/_autosave-e2e-count.ts <clerk_user_id> [label]
 * Prints projects / generated_content / usage_monthly for that user. */
import { getDb } from "../src/db/index";

const sql = getDb();
const clerkId = process.argv[2];
const label = process.argv[3] ?? "count";
if (!clerkId) { console.log("usage: bun scripts/_autosave-e2e-count.ts <clerkUserId> [label]"); process.exit(1); }

const u: any = await sql`SELECT id, clerk_id FROM users WHERE clerk_id = ${clerkId} LIMIT 1`;
if (!u.length) {
  console.log(JSON.stringify({ label, clerkId, userFound: false, projects: 0, contentRows: 0, usage: [] }));
  process.exit(0);
}
const uid = u[0].id;
const proj: any = await sql`SELECT id, title, created_at FROM projects WHERE user_id = ${uid} ORDER BY created_at`;
const cnt: any = await sql`SELECT count(*)::int AS n FROM generated_content WHERE user_id = ${uid}`;
const usage: any = await sql`SELECT period, count FROM usage_monthly WHERE user_id = ${uid} ORDER BY period`;
const perProject: any = await sql`
  SELECT p.id, count(g.id)::int AS contents
  FROM projects p LEFT JOIN generated_content g ON g.project_id = p.id
  WHERE p.user_id = ${uid} GROUP BY p.id ORDER BY p.id`;
console.log(JSON.stringify({
  label,
  clerkId,
  internalUserId: uid,
  projectRows: proj.length,
  projects: proj.map((p: any) => p.id),
  projectTitles: proj.map((p: any) => p.title),
  contentRows: cnt[0]?.n ?? 0,
  perProject,
  usage,
}, null, 2));
