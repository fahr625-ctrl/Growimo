// Runde-2 Gegentest-Matrix gegen den eigenen Stripe-Webhook.
// Kein Stripe-Objekt wird angefasst: nur synthetische, selbst signierte HTTP-Events.
// Kein Secret wird ausgegeben (nur len/Booleans).
import { createHmac } from "node:crypto";

const secret = process.env.STRIPE_WEBHOOK_SECRET ?? "";
console.log("shell STripe_WEBHOOK_SECRET present:", secret.length > 0, "len:", secret.length, "prefix_is_whsec:", secret.startsWith("whsec_"));

const body = JSON.stringify({
  id: "evt_synth_rund2_" + Date.now(),
  object: "event",
  api_version: "2026-08-26.dahlia",
  created: Math.floor(Date.now() / 1000),
  livemode: true,
  type: "charge.refunded",
  data: {
    object: {
      id: "ch_synth_rund2_norefund",
      object: "charge",
      amount: 1900,
      currency: "eur",
      livemode: true,
      refunded: true,
      metadata: { note: "growimo synthetic signature counter-test, no stripe object touched" },
    },
  },
  pending_webhooks: 1,
  request: { id: null, idempotency_key: null },
});

const targets: Array<[string, string]> = [];
const argTargets = process.argv.slice(2);
for (const t of argTargets) targets.push([t.replace(/\/$/, ""), t.replace(/\/$/, "")]);

function sig(sec: string, t: number, raw: string) {
  return createHmac("sha256", sec).update(`${t}.${raw}`).digest("hex");
}

async function call(label: string, url: string, init: RequestInit) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, init);
    const text = await r.text();
    console.log(
      JSON.stringify({
        label,
        status: r.status,
        ms: Date.now() - t0,
        body: text.slice(0, 200),
      }),
    );
  } catch (e) {
    console.log(JSON.stringify({ label, error: String(e).slice(0, 200) }));
  }
}

for (const [label, base] of targets) {
  const url = `${base}/api/stripe-webhook`;
  console.log("\n=== TARGET", label, url, "@", new Date().toISOString());
  // a. GET → 405
  await call(`${label} | a) GET`, url, { method: "GET" });
  // b. POST ohne Header → 400 Missing stripe-signature header
  await call(`${label} | b) POST no-header`, url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  // c. POST signiert mit SHELL-TEST-whsec → erwartet 400 Invalid signature
  const t = Math.floor(Date.now() / 1000);
  await call(`${label} | c) POST signed-shell-whsec`, url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "stripe-signature": `t=${t},v1=${sig(secret, t, body)}`,
    },
    body,
  });
  // d. POST mit bogus v1 → 400 Invalid signature
  await call(`${label} | d) POST bogus-v1`, url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "stripe-signature": `t=${t},v1=${"0".repeat(64)}`,
    },
    body,
  });
}
