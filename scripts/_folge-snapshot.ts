// FOLGEAUFTRAG 2026-10-26 — READ-ONLY Zähler-Snapshot vor/nach dem Deploy.
// Guard: nur SELECT/WITH. Kein INSERT/UPDATE/DELETE/DDL, keine Verbindung zu
// irgendeiner Nicht-Prod-DB. Aufruf:
//   bun --env-file=.env run scripts/_folge-snapshot.ts <pre|post>
import { neon } from "@neondatabase/serverless";

const phase = process.argv[2] ?? "pre";
const DIR = "/home/team/shared/datenschutz-deploy-2026-10-26";
const OUT = `${DIR}/snapshot-${phase}.json`;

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
const sqlQuery = async (text: string, params?: any[]) => {
  assertSelect(text);
  return await (raw as any).query(text, params);
};

const out: Record<string, unknown> = {};
const j = (v: unknown) =>
  JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : x)));
const trySet = async (k: string, fn: () => Promise<unknown>) => {
  try {
    out[k] = j(await fn());
  } catch (e) {
    out[k] = "ERR " + (e as Error).message.slice(0, 160);
  }
};

out.phase = phase;
out.captured_at = new Date().toISOString();

// Die 10 Zähler aus dem Owner-Bericht.
const TABLES: Array<[string, string]> = [
  ["users", "users"],
  ["projects", "projects"],
  ["contents", "generated_content"],
  ["generated_images", "generated_images"],
  ["usage_monthly", "usage_monthly"],
  ["usage_events", "usage_events"],
  ["analytics_events", "analytics_events"],
  ["tracking_events", "tracking_events"],
  ["subscriptions", "subscriptions"],
  ["beta_signups", "beta_signups"],
];
for (const [label, table] of TABLES) {
  await trySet(label, async () => (await sqlQuery(`select count(*)::int as n from ${table}`))[0].n);
}

// Unverändertheits-Anker: jede Zähler-Zeile hat updated_at.
await trySet("usage_monthly_max_updated_at", async () =>
  (await sqlQuery(`select max(updated_at)::text as t from usage_monthly`))[0].t,
);
await trySet("usage_monthly_sum_count", async () =>
  (await sqlQuery(`select coalesce(sum(count),0)::int as s from usage_monthly`))[0].s,
);
// Alt-Owner-Konto (Maßnahme b): Periode/Verbrauch/Plan — read-only.
await trySet("legacy_owner_usage_monthly", async () =>
  await sqlQuery(
    `select um.period, um.count, um.updated_at::text as updated_at, u.plan_tier
       from usage_monthly um join users u on u.id = um.user_id
      where u.clerk_id = $1`,
    ["user_3H2trJXHwzXmJF2XTGQ2PMEwjkD"],
  ),
);
await trySet("schema_max_created_at", async () =>
  await sqlQuery(
    `select
       (select max(created_at)::text from analytics_events) as analytics_max,
       (select max(created_at)::text from tracking_events) as tracking_max,
       (select max(created_at)::text from usage_events) as usage_events_max`,
  ),
);

await Bun.write(OUT, JSON.stringify({ readonly_guard_violations: violations, queries: qlog.length, data: out }, null, 1));
console.log("WROTE " + OUT + " queries=" + qlog.length + " violations=" + violations.length);
console.log(JSON.stringify(out, null, 1));
