// LAUNCH-CHECK 9-Punkte (2026-10-11) — READ-ONLY DB-Schnappschuss.
// RagGuard: nur SELECT/WITH. Kein INSERT/UPDATE/DELETE/DDL.
// Aufruf: bun --env-file=.env run scripts/_lc-snapshot.ts <pre|post>
import { neon } from "@neondatabase/serverless";

const phase = process.argv[2] ?? "pre";
const OUT = `/home/team/shared/launch-check-ergebnis-2026-10-11/db-snapshot-${phase}.json`;
const LOG = `/home/team/shared/launch-check-ergebnis-2026-10-11/db-queries-${phase}.log`;

const raw = neon(process.env.DATABASE_URL!);
const qlog: string[] = [];
const violations: string[] = [];
function assertSelect(text: string) {
  const t = String(text).trim().replace(/\s+/g, " ").toUpperCase();
  if (!(t.startsWith("SELECT") || t.startsWith("WITH") || t.startsWith("EXPLAIN"))) {
    violations.push(String(text).slice(0, 120));
    throw new Error("READONLY-GUARD-BLOCKIERT: " + String(text).slice(0, 120));
  }
  qlog.push(String(text).replace(/\s+/g, " "));
}
const sqlQuery = async (text: string, params?: any[]) => { assertSelect(text); return await (raw as any).query(text, params); };

const OWNER_ID = "db3b8d84-3aa2-4d41-9bb2-4d1d86975d5d";
const OWNER_CLERK = "user_3KQScMnVPi30zj12OTNSJluvNvK";
const out: Record<string, unknown> = {};
const j = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : x)));
const set = (k: string, v: unknown) => { out[k] = j(v); };
const trySet = async (k: string, fn: () => Promise<unknown>) => { try { set(k, await fn()); } catch (e) { set(k, "ERR " + (e as Error).message.slice(0, 140)); } };

set("phase", phase);
set("captured_at", new Date().toISOString());

await trySet("users_total", async () => (await sqlQuery(`select count(*)::int as n from users`))[0].n);
await trySet("owner_user_row", async () => await sqlQuery(
  `select id, email, clerk_id, name, created_at, updated_at from users where id = $1::uuid`, [OWNER_ID]));
await trySet("owner_row_by_clerk", async () => await sqlQuery(
  `select id, email, clerk_id from users where clerk_id = $1`, [OWNER_CLERK]));
await trySet("users_updated_since_2026_10_10", async () => await sqlQuery(
  `select id, email, clerk_id, created_at, updated_at from users where updated_at > '2026-10-10T00:00:00Z'::timestamptz or created_at > '2026-10-10T00:00:00Z'::timestamptz order by coalesce(updated_at, created_at) desc limit 50`));

// Owner-Bestand
await trySet("owner_projects_count", async () => (await sqlQuery(`select count(*)::int as n from projects where user_id = $1::uuid`, [OWNER_ID]))[0].n);
await trySet("owner_projects_list", async () => await sqlQuery(
  `select id, title, created_at, updated_at from projects where user_id = $1::uuid order by created_at desc limit 70`, [OWNER_ID]));
await trySet("owner_generated_content_count", async () => (await sqlQuery(`select count(*)::int as n from generated_content where user_id = $1::uuid`, [OWNER_ID]))[0].n);
await trySet("owner_generated_content_recent", async () => await sqlQuery(
  `select id, project_id, content_type, created_at from generated_content where user_id = $1::uuid order by created_at desc limit 20`, [OWNER_ID]));
await trySet("owner_usage_monthly", async () => await sqlQuery(`select * from usage_monthly where user_id = $1::uuid`, [OWNER_ID]));
await trySet("owner_usage_events_recent", async () => await sqlQuery(
  `select id, event_type, quantity, created_at from usage_events where user_id = $1::uuid order by created_at desc limit 20`, [OWNER_ID]));
await trySet("owner_subscriptions", async () => await sqlQuery(`select * from subscriptions where user_id = $1::uuid`, [OWNER_ID]));

// Beta
await trySet("beta_signups_count", async () => (await sqlQuery(`select count(*)::int as n from beta_signups`))[0].n);
await trySet("beta_signups_all", async () => await sqlQuery(`select * from beta_signups order by created_at asc limit 100`));
await trySet("beta_signups_bokel", async () => await sqlQuery(`select * from beta_signups where email ilike '%bokel%'`));

// Tracking / Analytics (nur Owner, letzte 24h)
await trySet("owner_tracking_recent", async () => await sqlQuery(
  `select id, event, metadata, created_at from tracking_events where user_id = $1::uuid order by created_at desc limit 40`, [OWNER_ID]));
await trySet("owner_analytics_recent", async () => await sqlQuery(
  `select id, event_type, route, created_at from analytics_events where user_id = $1::uuid order by created_at desc limit 30`, [OWNER_ID]));
await trySet("analytics_events_total", async () => (await sqlQuery(`select count(*)::int as n from analytics_events`))[0].n);

// Schema-Anker (Tabellen + Zeilen — Beweis read-only lesbar)
await trySet("table_counts", async () => await sqlQuery(
  `select relname as t, n_live_tup::int as rows from pg_stat_user_tables order by relname`));

await Bun.write(LOG, qlog.join("\n") + "\n");
await Bun.write(OUT, JSON.stringify({ readonly_guard_violations: violations, queries: qlog.length, data: out }, null, 1));
console.log("WROTE " + OUT + " queries=" + qlog.length + " violations=" + violations.length);
