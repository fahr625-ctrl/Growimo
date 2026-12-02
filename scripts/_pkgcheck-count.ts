/* READ-ONLY Paket-Gegencheck counters.
 * Run: bun --env-file=.env scripts/_pkgcheck-count.ts <clerk_user_id> <label>
 * Prints users row, usage_monthly rows, paket_runs rows (without the big JSON). */
import { getDb } from "../src/db/index";

const sql = getDb();
const clerkId = process.argv[2];
const label = process.argv[3] ?? "count";
if (!clerkId) {
  console.log("usage: bun scripts/_pkgcheck-count.ts <clerkUserId> <label>");
  process.exit(1);
}

const u: any = await sql`SELECT id, clerk_id, created_at FROM users WHERE clerk_id = ${clerkId} LIMIT 1`;
const uid = u.length ? u[0].id : null;
const usage: any = uid
  ? await sql`SELECT period, count FROM usage_monthly WHERE user_id = ${uid} ORDER BY period`
  : [];
const runs: any = await sql`
  SELECT id, produkt_idee, created_at, length(paket::text) AS bytes
  FROM paket_runs WHERE clerk_id = ${clerkId} ORDER BY created_at`;
console.log(JSON.stringify({
  label,
  clerkId,
  userFound: u.length > 0,
  internalUserId: uid,
  usage,
  paketRunCount: runs.length,
  paketRuns: runs,
}, null, 2));
