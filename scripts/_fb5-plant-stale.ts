// FIX-BLOCK 5 Nacharbeit: simuliert die Reste eines MITTEN im Lauf abgebrochenen
// frueheren Suite-Laufs (genau die Situation, die zur 31/1-Meldung fuehrte):
// synthetischer Testnutzer + usage_events-Zeile + usage_monthly-Zeile.
// Nur synthetische guard-test-* IDs (identisch zum Testdatum der Suite).
import { getDb } from '../src/db/index';

const sql = getDb();
const STALE = 'guard-test-stale01';
const STALE_PRO = 'guard-test-stale01-pro';

const u1 = (await sql`INSERT INTO users (clerk_id, email) VALUES (${STALE}, ${STALE + '@example.invalid'}) RETURNING id, clerk_id`) as any[];
const u2 = (await sql`INSERT INTO users (clerk_id, email) VALUES (${STALE_PRO}, ${STALE_PRO + '@example.invalid'}) RETURNING id, clerk_id`) as any[];
console.log('planted users:', JSON.stringify(u1), JSON.stringify(u2));

await sql`INSERT INTO usage_events (user_id, action, period, count_after, limit_value) VALUES (${STALE}, 'generation', '2026-10', 1, 5)`;
await sql`INSERT INTO usage_monthly (user_id, period, count) VALUES (${u1[0].id}, '2026-10', 3)`;
await sql`INSERT INTO usage_monthly (user_id, period, count) VALUES (${u2[0].id}, '2026-10', 164)`;
await sql`INSERT INTO subscriptions (user_id, plan_tier, status) VALUES (${u2[0].id}, 'pro', 'active')`;

const ev = await sql`SELECT COUNT(*) AS n FROM usage_events WHERE user_id LIKE 'guard-test-%'`;
const um = await sql`SELECT COUNT(*) AS n FROM usage_monthly WHERE user_id IN (SELECT id FROM users WHERE clerk_id LIKE 'guard-test-%')`;
const us = await sql`SELECT COUNT(*) AS n FROM users WHERE clerk_id LIKE 'guard-test-%'`;
const sb = await sql`SELECT COUNT(*) AS n FROM subscriptions WHERE user_id IN (SELECT id FROM users WHERE clerk_id LIKE 'guard-test-%')`;
console.log('PLANTED-STATE:', JSON.stringify({ usage_events: ev[0].n, usage_monthly: um[0].n, users: us[0].n, subscriptions: sb[0].n }));
process.exit(0);
