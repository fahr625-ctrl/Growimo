// READ-ONLY Gate-3-Krisen-Diagnose: DB-SELECTs (kein INSERT/UPDATE/DELETE/DDL).
// RoGuard: nur SELECT/WITH werden zugelassen; jede Query wird geloggt.
import { neon } from "@neondatabase/serverless";

const LOG = "/home/team/shared/clerk-gate3-krise-diagnose-2026-10-11/evidenz/db-queries.log";
const OUT = "/home/team/shared/clerk-gate3-krise-diagnose-2026-10-11/evidenz/db-readonly-audit.json";
const guard = JSON.parse(process.env.ROGUARD || '{"violations":[]}') as { violations: string[] };

const url = process.env.DATABASE_URL!;
const raw = neon(url);
const qlog: string[] = [];
function assertSelect(text: string, params?: unknown[]) {
  const t = String(text).trim().replace(/\s+/g, " ").toUpperCase();
  const ok = t.startsWith("SELECT") || t.startsWith("WITH") || t.startsWith("EXPLAIN");
  if (!ok) {
    guard.violations.push(String(text).slice(0, 120));
    throw new Error("ROGUARD-BLOCKIERT (nicht SELECT/WITH): " + String(text).slice(0, 120));
  }
  qlog.push(JSON.stringify({ text: String(text).replace(/\s+/g, " "), params: params ?? [] }));
  return true;
}
const sqlQuery = async (text: string, params?: any[]) => { assertSelect(text, params); return await (raw as any).query(text, params); };

const out: Record<string, unknown> = {};
const set = (k: string, v: unknown) => { out[k] = v; };
const j = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : x)));

// ---------- 0) Schema-Anker: users-Spalten + Constraints ----------
set("users_columns", j(await sqlQuery(
  `select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name='users' order by ordinal_position`)));
set("users_constraints", j(await sqlQuery(
  `select indexname, indexdef from pg_indexes where tablename in ('users','projects','generated_content','subscriptions') order by tablename, indexname`)));

// ---------- 1) users gesamt ----------
set("users_total", j(await sqlQuery(`select count(*)::int as n from users`)));

// ---------- 2) Ziel-Zeilen ----------
set("users_target_rows", j(await sqlQuery(
  `select id, email, clerk_id, name, created_at, updated_at from users
   where email in ('k.bokel@web.de','fahr625@gmail.com')
      or lower(email) in ('k.bokel@web.de','fahr625@gmail.com')
      or clerk_id in ('user_3KQScMnVPi30zj12OTNSJluvNvK','user_3H2trJXHwzXmJF2XTGQ2PMEwjkD')
      or id::text like 'db3b8d84%'
   order by created_at`)));

// ---------- 3) Alle users-Zeilen (Index) ----------
set("users_all", j(await sqlQuery(
  `select id, email, clerk_id, created_at, updated_at from users order by created_at`)));

// ---------- 4) Neue/geaenderte Zeilen seit 2026-10-10T00:00Z ----------
set("users_changed_since_2026_10_10", j(await sqlQuery(
  `select id, email, clerk_id, created_at, updated_at from users
   where created_at > '2026-10-10T00:00:00Z'::timestamptz or updated_at > '2026-10-10T00:00:00Z'::timestamptz
   order by coalesce(updated_at, created_at) desc`)));

// ---------- 5) owner-Anker: Datenbestand an db3b8d84 ----------
const OWNER_ID = "db3b8d84-3aa2-4d41-9bb2-4d1d86975d5d";
const counts: Record<string, unknown> = {};
for (const t of ["projects", "generated_content", "publish_plan", "subscriptions", "usage_monthly", "usage_events", "beta_signups", "user_preferences", "tracking_events", "analytics_events", "performance_entries", "generation_throttle"]) {
  try {
    const rows = await sqlQuery(`select count(*)::int as n from ${t} where user_id = $1`, [OWNER_ID]);
    counts[t] = (rows as any)[0].n;
  } catch (e) {
    counts[t] = "ERR " + (e as Error).message.slice(0, 80);
  }
}
set("owner_row_counts", counts);

set("subscriptions_owner", j(await sqlQuery(
  `select * from subscriptions where user_id = $1`, [OWNER_ID])));

// ---------- 6) Fan-out: gibt es irgendwo noch die alten/neuen IDs? ----------
set("rows_old_dev_id_anywhere", j(await sqlQuery(
  `select id, email, clerk_id, created_at, updated_at from users where clerk_id = 'user_3H2trJXHwzXmJF2XTGQ2PMEwjkD'`)));

// ---------- 7) tracking_events user_login seit 2026-10-11T00:00Z ----------
try {
  set("tracking_login_since_2026_10_11", j(await sqlQuery(
    `select id, user_id, event, metadata, created_at from tracking_events
     where created_at >= '2026-10-11T00:00:00Z'::timestamptz order by created_at asc limit 300`)));
} catch (e) { set("tracking_login_since_2026_10_11", "ERR " + (e as Error).message.slice(0, 120)); }

// ---------- 8) beta_signups: welche E-Mails sind als Beta registriert? ----------
try {
  set("beta_signups", j(await sqlQuery(`select * from beta_signups order by created_at asc limit 200`)));
} catch (e) { set("beta_signups", "ERR " + (e as Error).message.slice(0, 120)); }

await Bun.write(LOG, qlog.join("\n") + "\n");
await Bun.write(OUT, JSON.stringify({ roguard_violations: guard.violations, data: out }, null, 1));
console.log("WROTE " + OUT + " queries=" + qlog.length + " violations=" + guard.violations.length);
