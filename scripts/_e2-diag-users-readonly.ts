// E2-DIAGNOSE (read-only, SELECT only) – users-Zeilen-Prüfung
// Kein INSERT/UPDATE/DELETE. Keine Secrets im Output.
import { neon } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL!;
const sql = neon(url);

const out: string[] = [];
const say = (...a: unknown[]) => { out.push(a.map(String).join(" ")); };
const redact = (u: string) => (u || "").replace(/:\/\/[^@]*@/, "://<redacted>@");

say("=== DB URL (redacted) ===");
say(redact(url).slice(0, 80));
say("");

say("=== 0) users table columns ===");
const cols = await sql.query(
  `select column_name, data_type from information_schema.columns where table_name = 'users' order by ordinal_position`
);
say(JSON.stringify(cols, null, 1));
say("");

say("=== 1) users total count ===");
const cnt = await sql.query(`select count(*)::int as n from users`);
say(JSON.stringify(cnt));
say("");

say("=== 2) rows with email='k.bokel@web.de' OR clerk_id='user_3KQScMnVPi30zj12OTNSJluvNvK' ===");
const byEmail = await sql.query(
  `select id, email, clerk_id, created_at, updated_at from users where email = 'k.bokel@web.de' or clerk_id = 'user_3KQScMnVPi30zj12OTNSJluvNvK' order by created_at`
);
say("count=" + byEmail.length);
say(JSON.stringify(byEmail, null, 1));
say("");

say("=== 2b) rows with the OLD dev clerk id (for completeness) ===");
const byOld = await sql.query(
  `select id, email, clerk_id, created_at, updated_at from users where clerk_id = 'user_3H2trJXHwzXmJF2XTGQ2PMEwjkD'`
);
say("count=" + byOld.length);
say(JSON.stringify(byOld, null, 1));
say("");

say("=== 3) rows with created_at or updated_at after 2026-10-10T21:30:00Z ===");
const recent = await sql.query(
  `select id, email, clerk_id, created_at, updated_at from users where created_at > '2026-10-10T21:30:00Z'::timestamptz or updated_at > '2026-10-10T21:30:00Z'::timestamptz order by coalesce(updated_at, created_at) desc`
);
say("count=" + recent.length);
say(JSON.stringify(recent, null, 1));
say("");

say("=== 3b) rows created/updated after 2026-10-10T00:00:00Z (wider window) ===");
const recent2 = await sql.query(
  `select id, email, clerk_id, created_at, updated_at from users where created_at > '2026-10-10T00:00:00Z'::timestamptz or updated_at > '2026-10-10T00:00:00Z'::timestamptz order by coalesce(updated_at, created_at) desc`
);
say("count=" + recent2.length);
say(JSON.stringify(recent2, null, 1));
say("");

say("=== 4) all users rows (id, email, clerk_id, created_at, updated_at) ordered by created_at ===");
const all = await sql.query(
  `select id, email, clerk_id, created_at, updated_at from users order by created_at`
);
say("count=" + all.length);
for (const r of all as any[]) {
  say([r.id, r.email, r.clerk_id, r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at, r.updated_at instanceof Date ? r.updated_at.toISOString() : r.updated_at].join(" | "));
}
say("");

say("=== 5) clerk_id inventory: count per clerk_id + nulls ===");
const inv = await sql.query(
  `select clerk_id, count(*)::int as n from users group by clerk_id order by n desc`
);
say(JSON.stringify(inv, null, 1));
say("");

say("=== 6) rows where id = 'db3b8d84' prefix (owner expected row) ===");
const ownerRow = await sql.query(
  `select id, email, clerk_id, created_at, updated_at from users where id::text like 'db3b8d84%'`
);
say("count=" + ownerRow.length);
say(JSON.stringify(ownerRow, null, 1));

// write output
await Bun.write("/tmp/e2-db-users.txt", out.join("\n") + "\n");
console.log("WROTE /tmp/e2-db-users.txt lines=" + out.length);
