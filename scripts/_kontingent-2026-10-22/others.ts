/**
 * Kontingent-Umstellung 2026-10-22 — GLOBALER Lese-Snapshot (nur SELECT).
 * Belegt, dass ausschließlich das synthetische Testkonto berührt wird:
 * alle users / usage_monthly / subscriptions + SHA-256 je Sektion (diff-tauglich).
 *
 * Run: cd /home/team/shared/site && bun --env-file=.env run scripts/_kontingent-2026-10-22/others.ts <label>
 */
import { createHash } from 'node:crypto';
import { getDb } from '../../src/db/index';

const sql = getDb();
const label = process.argv[2] ?? 'snapshot';

const users: any = await sql`
  SELECT id, clerk_id, email, created_at FROM users ORDER BY created_at
`;
const usage: any = await sql`
  SELECT m.user_id, m.period, m.count, m.updated_at, u.clerk_id, u.email
  FROM usage_monthly m LEFT JOIN users u ON u.id = m.user_id
  ORDER BY u.clerk_id NULLS LAST, m.period
`;
const subs: any = await sql`
  SELECT s.id, s.user_id, s.plan_tier, s.status, s.created_at, u.clerk_id
  FROM subscriptions s LEFT JOIN users u ON u.id = s.user_id
  ORDER BY s.created_at
`;
const projCount: any = await sql`SELECT count(*)::int AS n FROM projects`;
const contentCount: any = await sql`SELECT count(*)::int AS n FROM generated_content`;

const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

console.log(JSON.stringify({
  label,
  at: new Date().toISOString(),
  counts: {
    users: users.length,
    usage_monthly: usage.length,
    subscriptions: subs.length,
    projects: projCount[0].n,
    generated_content: contentCount[0].n,
  },
  sha256: {
    users: sha(users),
    usage_monthly: sha(usage),
    subscriptions: sha(subs),
  },
  usage_monthly: usage,
  subscriptions: subs,
}, null, 2));
process.exit(0);
