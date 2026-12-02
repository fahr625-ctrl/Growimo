/**
 * Teil B — Idempotenz-Probe 2026-09-30 (NUR Testmodus-synthetische Daten).
 *
 * belegt deterministisch: DASSELBE Event (byte-identischer Body, gültige
 * Signatur) ZWEIMAL durch den unveränderten Produktions-Handler
 * (`handleStripeWebhookApi` aus src/api/stripe-webhook.ts) → weiterhin exakt
 * EINE subscriptions-Zeile (Upsert über UNIQUE(stripe_subscription_id)).
 *
 * Kein Stripe-Netz nötig: das lokale Harness setzt ein LOKALES Test-Signing-
 * Secret (kein echtes Stripe-Secret, kein Live-Key). Die Schreibzugriffe gehen
 * gegen die echte DATABASE_URL — die synthetischen Zeilen werden am Ende
 * wieder gelöscht (nur die eigenen).
 */
import { createHmac } from "node:crypto";
import { handleStripeWebhookApi, processStripeEvent } from "../../src/api/stripe-webhook";
import { getDb } from "../../src/db/index";
import { qUpsertSubscription } from "../../src/db/queries";

const LOCAL_SECRET = "whsec_local_idem_probe_20260930"; // lokales Harness-Secret (kein Stripe-Secret)
process.env.STRIPE_WEBHOOK_SECRET = LOCAL_SECRET;

const sql = getDb();
const RUN = "idem" + Date.now().toString(36);
const CLERK_ID = `user_e2e_${RUN}`;
const SUB_ID = `sub_test_${RUN}`;
const CUS_ID = `cus_test_${RUN}`;
const SUB_ID2 = `sub_test2_${RUN}`;
const CLERK_ID2 = `user_e2e2_${RUN}`;

function sign(body: string, secret: string, t = Math.floor(Date.now() / 1000)) {
  const v1 = createHmac("sha256", secret).update(`${t}.${body}`, "utf8").digest("hex");
  return `t=${t},v1=${v1}`;
}

function eventEnvelope(type: string, object: Record<string, unknown>) {
  return JSON.stringify({
    id: `evt_test_${RUN}_${type.replace(/\./g, "_")}`,
    object: "event",
    api_version: "2026-08-26.dahlia",
    created: Math.floor(Date.now() / 1000),
    data: { object },
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type,
  });
}

async function rowsFor(subIds: string[]) {
  return (await sql`
    SELECT s.id, s.stripe_subscription_id, s.plan_tier, s.status,
           s.current_period_end, s.updated_at, u.clerk_id
    FROM subscriptions s JOIN users u ON u.id = s.user_id
    WHERE s.stripe_subscription_id = ANY(${subIds}::text[])
    ORDER BY s.created_at ASC
  `) as Record<string, unknown>[];
}

function dump(label: string, rows: Record<string, unknown>[]) {
  console.log(`${label} count=${rows.length}`);
  for (const r of rows) {
    console.log(
      "  " +
        [
          "sub=" + String(r.stripe_subscription_id),
          "user=" + String(r.clerk_id),
          "tier=" + r.plan_tier,
          "status=" + r.status,
          "pe=" + (r.current_period_end ? new Date(r.current_period_end as string).toISOString() : "NULL"),
          "row_id=" + String(r.id).slice(0, 8) + "…",
          "updated_at=" + new Date(r.updated_at as string).toISOString(),
        ].join("  "),
    );
  }
}

async function main() {
  console.log("RUN=" + RUN);
  if (CLERK_ID === CLERK_ID2 || SUB_ID === SUB_ID2) throw new Error("synthetic ids not unique");
  const pre1 = (await sql`SELECT COUNT(*)::int AS c FROM users WHERE clerk_id = ${CLERK_ID}`) as { c: number }[];
  if (pre1[0].c !== 0) throw new Error("clerk id already exists — abort");

  // ── Teil 1: HTTP-Harness mit lokalem Signing-Secret (Signaturpfad wie Prod) ──
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const res = await handleStripeWebhookApi(req, url.pathname);
      return res ?? new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    },
  });
  const url = `http://127.0.0.1:${server.port}/api/stripe-webhook`;
  console.log("HARNESS_URL=" + url);

  // synthetische, testmodus-artige Ausgangszeile für dieselbe Sub-ID
  await qUpsertSubscription({
    clerkUserId: CLERK_ID,
    stripeCustomerId: CUS_ID,
    stripeSubscriptionId: SUB_ID,
    planTier: "pro",
    status: "active",
    currentPeriodEnd: null,
  });
  const seeded = await rowsFor([SUB_ID]);
  dump("SEED (nach qUpsertSubscription):", seeded);
  if (seeded.length !== 1) throw new Error("seed failed");

  const body1 = eventEnvelope("customer.subscription.deleted", {
    id: SUB_ID,
    object: "subscription",
    customer: CUS_ID,
    status: "canceled",
    items: { data: [{ price: { lookup_key: "pro_monthly" } }] },
  });

  // POST #1 — exakt dieser Body, gültige Signatur
  const sig1 = sign(body1, LOCAL_SECRET);
  const r1 = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": sig1 },
    body: body1,
  });
  console.log(`POST#1 status=${r1.status} body=${await r1.text()} (bodyBytes=${Buffer.byteLength(body1)})`);
  const after1 = await rowsFor([SUB_ID]);
  dump("NACH_POST_1:", after1);

  // POST #2 — BYTE-IDENTISCHER Body (dasselbe Event), neue, gültige Signatur
  await new Promise((r) => setTimeout(r, 1100)); // updated_at-Auflösung sichtbar machen
  const sig2 = sign(body1, LOCAL_SECRET);
  const r2 = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": sig2 },
    body: body1,
  });
  console.log(`POST#2 status=${r2.status} body=${await r2.text()} (sameBytes=${sig1.split(",")[1] !== sig2.split(",")[1] ? "signatur neu, body identisch" : "identisch"})`);
  const after2 = await rowsFor([SUB_ID]);
  dump("NACH_POST_2:", after2);

  const ok1 = r1.status === 200 && r2.status === 200;
  const oneRow = after1.length === 1 && after2.length === 1;
  const secondWrite = String(after1[0].updated_at) !== String(after2[0].updated_at);
  console.log(`ASSERT_SAME_EVENT_TWICE: status200x2=${ok1} genau1Zeile=${oneRow} zweitesEventVerarbeitet=${secondWrite}`);

  // ── Teil 2: Erstell-Pfad (checkout.session.completed) zweimal, deps injiziert ──
  const fixtureSub = {
    current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400,
    items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400, price: { lookup_key: "pro_monthly" } }] },
  };
  const checkoutEvent = {
    id: `evt_test_${RUN}_checkout`,
    type: "checkout.session.completed",
    data: {
      object: {
        id: `cs_test_${RUN}`,
        object: "checkout.session",
        mode: "subscription",
        payment_status: "paid",
        client_reference_id: CLERK_ID2,
        customer: CUS_ID,
        subscription: SUB_ID2,
        metadata: { userId: CLERK_ID2 },
      },
    },
  };
  const deps = { retrieveSubscription: async () => fixtureSub };
  await processStripeEvent(checkoutEvent as never, deps as never);
  const c1 = await rowsFor([SUB_ID2]);
  dump("CHECKOUT_NACH_1:", c1);
  await new Promise((r) => setTimeout(r, 1100));
  await processStripeEvent(checkoutEvent as never, deps as never);
  const c2 = await rowsFor([SUB_ID2]);
  dump("CHECKOUT_NACH_2:", c2);
  console.log(
    `ASSERT_CHECKOUT_TWICE: genau1Zeile=${c1.length === 1 && c2.length === 1} zweitesEventVerarbeitet=${
      c1.length === 1 && c2.length === 1 && String(c1[0].updated_at) !== String(c2[0].updated_at)
    }`,
  );

  // ── Cleanup: NUR die eigenen synthetischen Zeilen ──
  const delSub = (await sql`
    DELETE FROM subscriptions WHERE stripe_subscription_id = ANY(${[SUB_ID, SUB_ID2]}::text[]) RETURNING id
  `) as unknown[];
  const delUser = (await sql`
    DELETE FROM users WHERE clerk_id = ANY(${[CLERK_ID, CLERK_ID2]}::text[]) RETURNING id
  `) as unknown[];
  console.log(`CLEANUP: subscriptions_deleted=${delSub.length} users_deleted=${delUser.length}`);
  const rest = await rowsFor([SUB_ID, SUB_ID2]);
  console.log("REST_ROWS=" + rest.length);
  const total = (await sql`SELECT COUNT(*)::int AS c FROM subscriptions`) as { c: number }[];
  const active = (await sql`
    SELECT COUNT(*)::int AS c FROM subscriptions WHERE plan_tier='pro' AND status='active'
  `) as { c: number }[];
  console.log(`DB_ENDSTAND: subscriptions_total=${total[0].c} pro_active=${active[0].c}`);
  server.stop(true);
}

main().catch((e) => {
  console.error("ERR " + (e?.message ?? e));
  process.exit(1);
});
