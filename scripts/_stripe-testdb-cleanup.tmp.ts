/**
 * Teil A — Test-DB-Bereinigung 2026-09-30 (NUR Testmodus-Daten, kein DELETE).
 * Setzt die 6 bekannten Test-/E2E-Subscriptions-Zeilen auf status='expired'
 * + current_period_end=NULL (Audit-Spur bleibt). Rein lesend + dieses eine UPDATE.
 */
import { getDb } from "../src/db/index";

const sql = getDb();

// Erwartete 6 Zeilen (Präfixe aus dem Lead-Audit). Schutzgeländer: bricht ab,
// wenn die DB nicht exakt diesen Bestand zeigt.
const EXPECTED = [
  "6db82791",
  "2cbea154",
  "a9cec2f2",
  "66fdeb5d",
  "cfdf5136",
  "9d5c2707",
];

function short(v: unknown) {
  if (v === null || v === undefined) return "-";
  const s = String(v);
  return s.length > 12 ? s.slice(0, 12) + "…" : s;
}

function fmt(r: Record<string, unknown>) {
  return [
    short(r.id),
    "u=" + short(r.user_id),
    "cus=" + short(r.stripe_customer_id),
    "sub=" + short(r.stripe_subscription_id),
    "tier=" + r.plan_tier,
    "status=" + r.status,
    "pe=" + (r.current_period_end ? new Date(r.current_period_end as string).toISOString() : "NULL"),
    "created=" + (r.created_at ? new Date(r.created_at as string).toISOString() : "-"),
  ].join("  ");
}

async function main() {
  const rows = (await sql`
    SELECT id, user_id, stripe_customer_id, stripe_subscription_id, plan_tier,
           status, current_period_end, created_at
    FROM subscriptions
    ORDER BY created_at ASC
  `) as Record<string, unknown>[];

  console.log("== VORHER: subscriptions total = " + rows.length + " ==");
  for (const r of rows) console.log("  " + fmt(r));

  const activePro = (await sql`
    SELECT COUNT(*)::int AS c FROM subscriptions WHERE plan_tier='pro' AND status='active'
  `) as { c: number }[];
  console.log("VORHER_ACTIVE_PRO=" + activePro[0].c);

  // Zielmenge bestimmen und gegen die Erwartung prüfen
  const targets = rows.filter((r) => EXPECTED.includes(String(r.id).slice(0, 8)));
  console.log("TARGETS_MATCHING_EXPECTED=" + targets.length);
  if (targets.length !== 6 || rows.length !== 6) {
    throw new Error(
      `ABBRUCH: Bestand weicht ab (rows=${rows.length}, targets=${targets.length}) — kein UPDATE ausgeführt.`,
    );
  }
  const ids = targets.map((r) => String(r.id));
  console.log("TARGET_IDS=" + ids.map((i) => i.slice(0, 8)).join(","));

  const updated = (await sql`
    UPDATE subscriptions
    SET status = 'expired', current_period_end = NULL
    WHERE id = ANY(${ids}::uuid[])
      AND plan_tier = 'pro'
      AND status = 'active'
    RETURNING id, stripe_subscription_id, plan_tier, status, current_period_end
  `) as Record<string, unknown>[];
  console.log("UPDATE_resultRowCount=" + updated.length);
  for (const r of updated) console.log("  " + fmt(r));

  const after = (await sql`
    SELECT id, user_id, stripe_customer_id, stripe_subscription_id, plan_tier,
           status, current_period_end, created_at
    FROM subscriptions
    ORDER BY created_at ASC
  `) as Record<string, unknown>[];
  console.log("== NACHHER: subscriptions total = " + after.length + " ==");
  for (const r of after) console.log("  " + fmt(r));
  const activeProAfter = (await sql`
    SELECT COUNT(*)::int AS c FROM subscriptions WHERE plan_tier='pro' AND status='active'
  `) as { c: number }[];
  console.log("NACHHER_ACTIVE_PRO=" + activeProAfter[0].c);
  console.log("NACHHER_ACTIVE_ANY=" + ((await sql`
    SELECT COUNT(*)::int AS c FROM subscriptions WHERE status='active'
  `) as { c: number }[])[0].c);
}

main().catch((e) => {
  console.error("ERR " + e.message);
  process.exit(1);
});
