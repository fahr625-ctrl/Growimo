// READ-ONLY Snapshot fuer das Aufraeumen des Funktionstest-Kontos (2026-11-04).
// NUR SELECT. Kein DELETE/UPDATE. Kein KI-Aufruf.
import { neon } from "@neondatabase/serverless";
import { analyticsPseudonymFor } from "../src/lib/analytics-pseudonym";

const TARGET = "user_3LeV2EtIEwgVkBmOp2VgjNPbqyk";
const TARGET_MAIL = "growimo-ed7b231e@ctomail.io";
const TARGET_UUID = "0b4d0779-33c6-4c79-80c1-b2dfb1b29ba6";
const label = process.argv[2] || "vorher";
const OUT = `/home/team/shared/funktionstest-2026-11-04/aufraeumen-${label}.json`;

const raw = neon(process.env.DATABASE_URL!);
const qlog: string[] = [];
async function q(text: string, params?: any[]) {
  const t = String(text).trim().replace(/\s+/g, " ").toUpperCase();
  if (!(t.startsWith("SELECT") || t.startsWith("WITH"))) throw new Error("ROGUARD-BLOCK: " + t.slice(0, 80));
  qlog.push(String(text).replace(/\s+/g, " "));
  return await (raw as any).query(text, params);
}
const j = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : x)));
const one = async (text: string, params?: any[]) => {
  const r: any = await q(text, params);
  return r[0]?.n ?? null;
};

const out: Record<string, unknown> = {
  label,
  ts: new Date().toISOString(),
  target_clerk: TARGET,
  target_uuid: TARGET_UUID,
  target_mail: TARGET_MAIL,
  analytics_salt_set: Boolean(process.env.ANALYTICS_SALT),
};

// ── Zaehler (die im Auftrag genannten Baseline-Zahlen) ────────────────────────
const counters: Record<string, number | null> = {};
for (const t of ["users", "projects", "generated_content", "usage_monthly", "usage_events", "beta_signups"]) {
  counters[t] = await one(`select count(*)::int as n from ${t}`);
}
// Referenz-Totals
for (const t of ["subscriptions", "tracking_events", "analytics_events", "generated_images", "account_deletion_requests"]) {
  counters[t] = await one(`select count(*)::int as n from ${t}`);
}
out.counters = counters;

// ── Zeilen des Testkontos ─────────────────────────────────────────────────────
out.users_rows = j(await q(`select id, clerk_id, email, name, created_at from users where clerk_id = $1 or lower(email) = lower($2)`, [TARGET, TARGET_MAIL]));
out.usage_monthly_rows = j(await q(`select * from usage_monthly where user_id::text = $1 or user_id::text = $2`, [TARGET_UUID, TARGET]));
out.usage_events_rows = j(await q(`select * from usage_events where user_id = $1 or user_id = $2`, [TARGET, TARGET_UUID]));
out.projects_rows = j(await q(`select id, user_id, title, created_at from projects where user_id::text = $1`, [TARGET_UUID]));
out.generated_content_rows = j(await q(`select id, user_id, project_id, content_type, title, created_at from generated_content where user_id::text = $1`, [TARGET_UUID]));
out.generated_images_rows = j(await q(`select id, user_id, blob_path, deleted_at from generated_images where user_id::text = $1`, [TARGET_UUID]));
out.subscriptions_rows = j(await q(`select id, user_id, plan_tier, status, stripe_subscription_id from subscriptions where user_id::text = $1`, [TARGET_UUID]));
out.tracking_events_rows = j(await q(`select id, user_id, event, created_at from tracking_events where user_id = $1 or user_id = $2 order by created_at`, [TARGET, TARGET_UUID]));
out.beta_signups_rows = j(await q(`select id, email, approved, created_at from beta_signups where lower(email) = lower($1)`, [TARGET_MAIL]));
out.account_deletion_requests_rows = j(await q(`select * from account_deletion_requests where clerk_user_id = $1`, [TARGET]));

// ── analytics_events: ueber das Pseudonym (HMAC mit ANALYTICS_SALT) ───────────
const pseudo = analyticsPseudonymFor(TARGET);
out.pseudonym = pseudo;
out.analytics_events_by_pseudonym = pseudo
  ? j(await q(`select id, user_pseudonym, visitor_key, event, status, created_at from analytics_events where user_pseudonym = $1 order by created_at`, [pseudo]))
  : "kein Pseudonym ableitbar (ANALYTICS_SALT fehlt)";
// Gegenprobe: taucht die Clerk-ID/UUID irgendwo als Text auf? (nur Trefferzahl)
out.analytics_events_with_raw_ids = await one(
  `select count(*)::int as n from analytics_events
    where user_pseudonym in ($1,$2) or visitor_key in ($1,$2)
       or coalesce(event,'') like '%'||$1||'%' or coalesce(error_code,'') like '%'||$1||'%'`,
  [TARGET, TARGET_UUID],
);

await Bun.write(OUT, JSON.stringify({ queries: qlog, data: out }, null, 1));
console.log("WROTE " + OUT + " queries=" + qlog.length);
