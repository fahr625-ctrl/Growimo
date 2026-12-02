/* READ-ONLY: alle Nutzer + usage_monthly + paket_runs-Zaehler. */
import { getDb } from "../src/db/index";
const sql = getDb();
const rows: any = await sql`
  SELECT u.clerk_id, u.email, u.name, u.created_at,
         (SELECT json_agg(json_build_object('period', m.period, 'count', m.count) ORDER BY m.period)
            FROM usage_monthly m WHERE m.user_id = u.id) AS usage,
         (SELECT count(*)::int FROM paket_runs p WHERE p.clerk_id = u.clerk_id) AS paket_runs
  FROM users u ORDER BY u.created_at`;
const orphan: any = await sql`
  SELECT clerk_id, count(*)::int AS n FROM paket_runs
  WHERE clerk_id NOT IN (SELECT clerk_id FROM users) GROUP BY clerk_id`;
console.log(JSON.stringify({ users: rows, orphanPaketRuns: orphan }, null, 2));
