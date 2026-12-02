// FIX-BLOCK 5 Nacharbeit: gezielte Bereinigung der synthetischen guard-test-*
// Reste (KEINE Nutzer-/Owner-Daten). Alle Zeilen sind über die Clerk-ID eindeutig
// als Suite-Testdaten der usage-guard-Suite identifiziert (guard-test-<timestamp36>).
import { getDb } from '../src/db/index';

const sql = getDb();
const APPLY = process.argv.includes('--apply');

const counts = async () => {
  const ev = await sql`SELECT COUNT(*) AS n FROM usage_events WHERE user_id LIKE 'guard-test-%'`;
  const um = await sql`SELECT COUNT(*) AS n FROM usage_monthly WHERE user_id::text IN (SELECT id::text FROM users WHERE clerk_id LIKE 'guard-test-%')`;
  const gt = await sql`SELECT COUNT(*) AS n FROM generation_throttle WHERE user_id LIKE 'guard-test-%'`;
  const sb = await sql`SELECT COUNT(*) AS n FROM subscriptions WHERE user_id::text IN (SELECT id::text FROM users WHERE clerk_id LIKE 'guard-test-%')`;
  const us = await sql`SELECT COUNT(*) AS n FROM users WHERE clerk_id LIKE 'guard-test-%'`;
  return { usage_events: ev[0].n, usage_monthly: um[0].n, generation_throttle: gt[0].n, subscriptions: sb[0].n, users: us[0].n };
};

console.log('MODE:', APPLY ? 'APPLY' : 'DRY-RUN');
console.log('BEFORE:', JSON.stringify(await counts()));

const ids = (await sql`SELECT id, clerk_id FROM users WHERE clerk_id LIKE 'guard-test-%' ORDER BY clerk_id`) as any[];
console.log('betroffene Testnutzer:', ids.map((r) => r.clerk_id).join(', '));

if (APPLY) {
  // Kinder zuerst (usage_monthly/subscriptions haengen an users), dann users.
  const a = await sql`DELETE FROM usage_events WHERE user_id LIKE 'guard-test-%'`;
  const b = await sql`DELETE FROM usage_monthly WHERE user_id::text IN (SELECT id::text FROM users WHERE clerk_id LIKE 'guard-test-%')`;
  const c = await sql`DELETE FROM generation_throttle WHERE user_id LIKE 'guard-test-%'`;
  const d = await sql`DELETE FROM subscriptions WHERE user_id::text IN (SELECT id::text FROM users WHERE clerk_id LIKE 'guard-test-%')`;
  const e = await sql`DELETE FROM users WHERE clerk_id LIKE 'guard-test-%'`;
  const n = (x: unknown) => (x as any)?.count ?? (x as any)?.rowCount ?? '?';
  console.log('DELETED rows:', JSON.stringify({ usage_events: n(a), usage_monthly: n(b), generation_throttle: n(c), subscriptions: n(d), users: n(e) }));
  console.log('AFTER:', JSON.stringify(await counts()));
}
process.exit(0);
