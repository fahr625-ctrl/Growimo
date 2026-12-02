// READ-ONLY Krise-Nachlauf: nur SELECT (RoGuard). Kein Write.
import { neon } from "@neondatabase/serverless";
import { writeFileSync } from "node:fs";

const OUT = "/home/team/shared/clerk-gate3-krise-diagnose-2026-10-11/evidenz/db-readonly-nachlauf.json";
const LOG = "/home/team/shared/clerk-gate3-krise-diagnose-2026-10-11/evidenz/db-queries-nachlauf.log";
const violations: string[] = [];
const raw = neon(process.env.DATABASE_URL!);
const qlog: string[] = [];
function assertSelect(text: string, params?: unknown[]) {
  const t = String(text).trim().replace(/\s+/g, " ").toUpperCase();
  if (!(t.startsWith("SELECT") || t.startsWith("WITH") || t.startsWith("EXPLAIN"))) {
    violations.push(String(text).slice(0, 120));
    throw new Error("ROGUARD-BLOCKIERT: " + String(text).slice(0, 120));
  }
  qlog.push(JSON.stringify({ text: String(text).replace(/\s+/g, " "), params: params ?? [] }));
  return true;
}
const sqlQuery = async (text: string, params?: any[]) => { assertSelect(text, params); return await (raw as any).query(text, params); };
const out: Record<string, unknown> = {};
const set = (k: string, v: unknown) => { out[k] = JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : x))); };

const NEW_ID = "8c85a3da-368f-4da8-a243-dee008adbf79";
const OLD_ID = "db3b8d84-3aa2-4d41-9bb2-4d1d86975d5d";
const NEW_CLERK = "user_3H2trJXHwzXmJF2XTGQ2PMEwjkD";
const PROD_CLERK = "user_3KQScMnVPi30zj12OTNSJluvNvK";

// A) neuer users-zeitstempel + gesamt
set("users_total", await sqlQuery(`select count(*)::int as n from users`));
set("created_after_2026_10_11", await sqlQuery(
  `select id, email, clerk_id, created_at, updated_at from users where created_at >= '2026-10-11T00:00:00Z'::timestamptz order by created_at`));

// B) Datenbestand der NEUEN Zeile (8c85a3da) - Projekt/Inhalte/Abo/Usage
const newCounts: Record<string, unknown> = {};
for (const t of ["projects", "generated_content", "publish_plan", "subscriptions", "usage_monthly", "usage_events", "user_preferences", "performance_entries", "generation_throttle"]) {
  try {
    const r = await sqlQuery(`select count(*)::int as n from ${t} where user_id = $1`, [NEW_ID]);
    newCounts[t] = (r as any)[0].n;
  } catch (e) { newCounts[t] = "ERR " + (e as Error).message.slice(0, 90); }
}
set("new_row_counts", newCounts);

// C) Referenzen auf die alte Dev-Clerk-ID irgendwo
const refDev: Record<string, unknown> = {};
for (const t of ["users", "tracking_events", "analytics_events"]) {
  try {
    const col = t === "users" ? "clerk_id" : "user_id";
    const r = await sqlQuery(`select count(*)::int as n from ${t} where ${col} = $1`, [NEW_CLERK]);
    refDev[t] = (r as any)[0].n;
  } catch (e) { refDev[t] = "ERR " + (e as Error).message.slice(0, 90); }
}
set("refs_to_dev_clerk_id", refDev);

// D) Datenbestand + Abo an der Prod-Clerk-ID-Zeile (unveraendert?)
const ownCounts: Record<string, unknown> = {};
for (const t of ["projects", "generated_content", "publish_plan", "subscriptions"]) {
  try {
    const r = await sqlQuery(`select count(*)::int as n from ${t} where user_id = $1`, [OLD_ID]);
    ownCounts[t] = (r as any)[0].n;
  } catch (e) { ownCounts[t] = "ERR " + (e as Error).message.slice(0, 90); }
}
set("owner_row_counts", ownCounts);
set("owner_row_now", await sqlQuery(`select id, email, clerk_id, name, created_at, updated_at from users where id = $1`, [OLD_ID]));
set("subscription_row", await sqlQuery(`select * from subscriptions where user_id = $1`, [OLD_ID]));
set("subscription_by_customer", await sqlQuery(`select id, user_id, stripe_customer_id, stripe_subscription_id, plan_tier, status, current_period_end, cancel_at_period_end, cancel_at from subscriptions where stripe_customer_id = $1`, ["cus_VOgqXAMdozrKwF"]));

// E) Ereignisse des heutigen Owner-Vorgangs (ab 2026-10-11T11:30Z)
set("tracking_since_11_30", await sqlQuery(
  `select id, user_id, event, metadata, created_at from tracking_events where created_at >= '2026-10-11T11:30:00Z'::timestamptz order by created_at asc limit 100`));
set("analytics_routes_since_11_30", await sqlQuery(
  `select id, event, metadata->>'route' as route, created_at from analytics_events where created_at >= '2026-10-11T11:30:00Z'::timestamptz order by created_at asc limit 100`));
set("tracking_today_all", await sqlQuery(
  `select user_id, event, created_at from tracking_events where created_at >= '2026-10-11T00:00:00Z'::timestamptz order by created_at asc limit 200`));
set("usage_monthly_all", await sqlQuery(`select * from usage_monthly order by updated_at desc limit 25`));

writeFileSync(OUT, JSON.stringify({ roguard_violations: violations, data: out }, null, 1));
writeFileSync(LOG, qlog.join("\n") + "\n");
console.log("WROTE", OUT, "queries=" + qlog.length, "violations=" + violations.length);
