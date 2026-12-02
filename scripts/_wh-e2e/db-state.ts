/** Zustandsabfrage subscriptions/users (nur lesend) für die Webhook-Evidence. */
import { getDb } from "../../src/db/index";

const sql = getDb();
const rows = (await sql`
  SELECT s.id, s.stripe_subscription_id, s.stripe_customer_id, s.plan_tier, s.status,
         s.current_period_end, s.created_at, s.updated_at, u.clerk_id
  FROM subscriptions s LEFT JOIN users u ON u.id = s.user_id
  ORDER BY s.created_at ASC
`) as Record<string, unknown>[];

console.log("TOTAL=" + rows.length);
for (const r of rows) {
  console.log(
    [
      String(r.id).slice(0, 8) + "…",
      "sub=" + (r.stripe_subscription_id ? String(r.stripe_subscription_id).slice(0, 14) + "…" : "-"),
      "cus=" + (r.stripe_customer_id ? String(r.stripe_customer_id).slice(0, 14) + "…" : "-"),
      "tier=" + r.plan_tier,
      "status=" + r.status,
      "pe=" + (r.current_period_end ? new Date(r.current_period_end as string).toISOString().slice(0, 10) : "NULL"),
      "created=" + new Date(r.created_at as string).toISOString().slice(0, 16),
      "upd=" + new Date(r.updated_at as string).toISOString().slice(0, 19),
    ].join("  "),
  );
}
const a = (await sql`SELECT COUNT(*)::int AS c FROM subscriptions WHERE status='active'`) as { c: number }[];
const u = (await sql`SELECT COUNT(*)::int AS c FROM users`) as { c: number }[];
console.log(`ACTIVE=${a[0].c} USERS=${u[0].c}`);
