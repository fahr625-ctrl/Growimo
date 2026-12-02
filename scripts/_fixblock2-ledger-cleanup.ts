// FIX-BLOCK 2 (2026-10-08): einmalige DB-Hygiene — Restzeilen in usage_events
// aus Test-Läufen entfernen. NUR Zeilen mit Testnutzer-Präfix, alles andere
// bricht ab (fail-closed). Read-only Verifikation vor und nach dem Delete.
import { getDb } from '../src/db/index';

const sql = getDb();
const TEST_PREFIXES = ['guard-test-', 'sem-', 'fb1-', 'phase43', 'autosave-'];

const rows = (await sql`
  SELECT user_id, COUNT(*)::int AS n, MIN(created_at)::text AS first, MAX(created_at)::text AS last
  FROM usage_events GROUP BY user_id ORDER BY user_id
`) as Array<{ user_id: string; n: number; first: string; last: string }>;

console.log('BEFORE — usage_events nach user_id:');
for (const r of rows) console.log(`  ${r.user_id}  n=${r.n}  ${r.first} … ${r.last}`);

const suspects = rows.filter((r) => !TEST_PREFIXES.some((p) => r.user_id.startsWith(p)));
console.log(`\nZeilen außerhalb der Test-Präfixe: ${suspects.length}`);
for (const s of suspects) console.log(`  NICHT-TEST: ${s.user_id} n=${s.n}`);

// Zusätzliche Absicherung: Testnutzer dürfen keine users-Zeile (mehr) haben.
for (const r of rows) {
  const u = (await sql`SELECT id FROM users WHERE clerk_id = ${r.user_id} LIMIT 1`) as unknown[];
  const sub = (await sql`SELECT plan_tier FROM subscriptions WHERE user_id = (SELECT id FROM users WHERE clerk_id = ${r.user_id}) LIMIT 1`) as unknown[];
  console.log(`  check ${r.user_id}: users=${u.length} subscriptions=${sub.length}`);
}

if (suspects.length > 0) {
  console.error('\nABBRUCH: Nicht-Test-Zeilen gefunden — es wird nichts gelöscht.');
  process.exit(2);
}

const del = await sql`
  DELETE FROM usage_events
  WHERE user_id LIKE 'guard-test-%' OR user_id LIKE 'sem-%' OR user_id LIKE 'fb1-%'
     OR user_id LIKE 'phase43%' OR user_id LIKE 'autosave-%'
`;
console.log(`\nDELETE: ${del.count} Zeilen entfernt.`);

const after = (await sql`SELECT COUNT(*)::int AS n FROM usage_events`) as Array<{ n: number }>;
console.log(`AFTER — SELECT COUNT(*) FROM usage_events = ${after[0].n}`);
process.exit(0);
