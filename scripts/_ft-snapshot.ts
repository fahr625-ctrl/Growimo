// READ-ONLY Snapshot fuer Funktionstest 2026-11-04. Nur SELECT.
import { neon } from "@neondatabase/serverless";

const TARGET = "user_3LeV2EtIEwgVkBmOp2VgjNPbqyk";
const TARGET_MAIL = "growimo-ed7b231e@ctomail.io";
const label = process.argv[2] || "baseline";
const OUT = `/home/team/shared/funktionstest-2026-11-04/db-${label}.json`;

const raw = neon(process.env.DATABASE_URL!);
const qlog: string[] = [];
async function q(text: string, params?: any[]) {
  const t = String(text).trim().replace(/\s+/g, " ").toUpperCase();
  if (!(t.startsWith("SELECT") || t.startsWith("WITH"))) throw new Error("ROGUARD-BLOCK: " + t.slice(0, 80));
  qlog.push(JSON.stringify({ text: String(text).replace(/\s+/g, " "), params: params ?? [] }));
  return await (raw as any).query(text, params);
}
const j = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : x)));

const out: Record<string, unknown> = { label, ts: new Date().toISOString(), target: TARGET, target_mail: TARGET_MAIL };

// users-Zeile fuer dieses Clerk-Konto
const urows = await q(`select id, clerk_id, email, name, created_at, updated_at from users where clerk_id = $1 or lower(email) = lower($2)`, [TARGET, TARGET_MAIL]);
out.users_target = j(urows);
const dbUserId = (urows as any)[0]?.id ?? null;
out.db_user_id = dbUserId;

out.users_total = j(await q(`select count(*)::int as n from users`));

// beta_signups
out.beta_signups_target = j(await q(`select id, email, approved, created_at from beta_signups where lower(email) = lower($1)`, [TARGET_MAIL]));
out.beta_signups_total = j(await q(`select count(*)::int as n from beta_signups`));

// Tabellen mit user_id
const tables = ["usage_monthly", "usage_events", "projects", "generated_content", "publish_plan", "subscriptions", "user_preferences", "tracking_events", "analytics_events", "performance_entries", "generation_throttle"];
const counts: Record<string, unknown> = {};
for (const t of tables) {
  try {
    const ids: string[] = [];
    if (dbUserId) ids.push(dbUserId);
    let n: any = null;
    if (ids.length) {
      const r = await q(`select count(*)::int as n from ${t} where user_id::text = $1`, [ids[0]]);
      n = (r as any)[0].n;
    }
    const tot = await q(`select count(*)::int as n from ${t}`);
    counts[t] = { for_target_db_user: n, total: (tot as any)[0].n };
  } catch (e) { counts[t] = "ERR " + (e as Error).message.slice(0, 100); }
}
out.table_counts = counts;

// usage_monthly-Zeilen fuer dieses Konto
try {
  out.usage_monthly_rows = j(await q(`select * from usage_monthly where user_id::text = $1`, [dbUserId ?? "none"]));
} catch (e) { out.usage_monthly_rows = "ERR " + (e as Error).message.slice(0, 100); }
try {
  out.usage_events_rows = j(await q(`select * from usage_events where user_id::text = $1 order by 1`, [dbUserId ?? "none"]));
} catch (e) { out.usage_events_rows = "ERR " + (e as Error).message.slice(0, 100); }
try {
  out.projects_rows = j(await q(`select id, user_id, title, created_at from projects where user_id::text = $1`, [dbUserId ?? "none"]));
} catch (e) { out.projects_rows = "ERR " + (e as Error).message.slice(0, 100); }

// Referenz: Owner-/Testkonto-Zeilen unberuehrt (nur Anzahl)
out.other_accounts_users = j(await q(`select clerk_id, email from users where clerk_id <> $1 order by created_at`, [TARGET]));

await Bun.write(OUT, JSON.stringify({ queries: qlog, data: out }, null, 1));
console.log("WROTE " + OUT + " queries=" + qlog.length);
