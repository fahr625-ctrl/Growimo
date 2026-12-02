// Read-only snapshot for the Etsy E2E (2026-11-14). SELECT only.
// Usage: bun --env-file=.env run scripts/_etsy-e2e-snapshot.ts <label>
import { getDb } from '../src/db/index';

const label = process.argv[2] || 'snapshot';
const CLERK = 'user_3KbZIeGa0b1MWX0NvZrUCXRcgA8';
const sql = getDb();

const u: any = await sql`SELECT id, clerk_id, email FROM users WHERE clerk_id = ${CLERK}`;
const uid = u[0]?.id ?? null;

const monthly: any = uid
  ? await sql`SELECT period, count FROM usage_monthly WHERE user_id = ${uid} ORDER BY period`
  : [];

const eventsTotal: any = await sql`
  SELECT count(*)::int AS n FROM usage_events WHERE user_id = ${CLERK}`;

const eventsRows: any = await sql`
  SELECT id, action, detail, period, count_after, limit_value, created_at FROM usage_events
  WHERE user_id = ${CLERK} ORDER BY created_at DESC LIMIT 5`;

const analytics: any = await sql`
  SELECT count(*)::int AS n FROM analytics_events
  WHERE created_at > now() - interval '30 minutes'`;

const out = {
  label,
  takenAt: new Date().toISOString(),
  user: u[0] ?? null,
  usageMonthly: monthly,
  usageEventsTotal: eventsTotal[0]?.n ?? null,
  usageEventsLast5: eventsRows,
  analyticsEvents30min: analytics[0]?.n ?? null,
};
console.log(JSON.stringify(out, null, 2));
