// Reset NUR der synthetischen Testkonto-Zeilen in growimo_demo (kein Prod, kein Owner).
import { neon } from '@neondatabase/serverless';

const TEST_USER = 'user_3KbZIeGa0b1MWX0NvZrUCXRcgA8';
const url = process.env.DATABASE_URL as string;
if (!/\/growimo_demo(\?|$)/.test(url)) {
  console.error('ABBRUCH: DATABASE_URL zeigt nicht auf growimo_demo');
  process.exit(1);
}
const sql = neon(url);
const users = await sql`SELECT id FROM users WHERE clerk_id = ${TEST_USER}`;
const uid = users[0]?.id ?? null;
console.log('user row:', uid ? 'vorhanden' : 'keine');
if (uid) {
  await sql`DELETE FROM generated_content WHERE user_id = ${uid}`;
  await sql`DELETE FROM projects WHERE user_id = ${uid}`;
  await sql`DELETE FROM usage_monthly WHERE user_id = ${uid}`;
}
await sql`DELETE FROM usage_events WHERE user_id = ${TEST_USER}`;
const after = await sql`SELECT COUNT(*)::int AS n FROM usage_events WHERE user_id = ${TEST_USER}`;
console.log('usage_events nach reset:', after[0]?.n);
