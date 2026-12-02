// READ-ONLY Inspektion der Test-Ledger-Reste (FIX-BLOCK 5 Nacharbeit).
import { getDb } from '../src/db/index';

const sql = getDb();

const events = await sql`
  SELECT id, user_id, action, detail, period, count_after, limit_value, created_at
  FROM usage_events
  WHERE user_id LIKE 'guard-test-%'
  ORDER BY created_at ASC
`;
console.log('usage_events LIKE guard-test-%:', events.length);
for (const r of events as any[]) console.log(JSON.stringify(r));

const users = await sql`
  SELECT id, clerk_id, created_at FROM users WHERE clerk_id LIKE 'guard-test-%' ORDER BY created_at ASC
`;
console.log('users LIKE guard-test-%:', users.length);
for (const r of users as any[]) console.log(JSON.stringify(r));

const monthly = await sql`
  SELECT um.user_id, um.period, um.count FROM usage_monthly um
  WHERE um.user_id::text IN (SELECT id::text FROM users WHERE clerk_id LIKE 'guard-test-%')
`;
console.log('usage_monthly for guard-test users:', monthly.length);
for (const r of monthly as any[]) console.log(JSON.stringify(r));

const throttle = await sql`
  SELECT * FROM generation_throttle WHERE user_id LIKE 'guard-test-%'
`;
console.log('generation_throttle LIKE guard-test-%:', throttle.length);
for (const r of throttle as any[]) console.log(JSON.stringify(r));

const subs = await sql`
  SELECT id, user_id, status FROM subscriptions
  WHERE user_id::text IN (SELECT id::text FROM users WHERE clerk_id LIKE 'guard-test-%')
`;
console.log('subscriptions for guard-test users:', subs.length);
for (const r of subs as any[]) console.log(JSON.stringify(r));

// Sicherheits-Check: gibt es Guard-Test-Reste an ANDEREN Stellen (anderer Präfix)?
const anyTest = await sql`
  SELECT COUNT(*) AS n FROM usage_events WHERE user_id LIKE '%test%'
`;
console.log('usage_events user_id LIKE %test% (Kontext):', JSON.stringify(anyTest[0]));

process.exit(0);
