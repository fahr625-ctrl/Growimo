import Stripe from "stripe";
const key = process.env.STRIPE_SECRET_KEY || "";
const s = new Stripe(key);
const short = (x?: string | null) => (x ? x.slice(0, 12) + "…" : "-");
console.log("KEY_MODE=" + (key.startsWith("sk_test_") ? "TEST" : "NON-TEST"));
const acct = await s.accounts.retrieve();
console.log("ACCOUNT=" + [acct.id, short(acct.id)].join(" "));
console.log("--- WEBHOOK ENDPOINTS ---");
const eps = await s.webhookEndpoints.list({ limit: 20 });
for (const e of eps.data) {
  console.log([short(e.id), "livemode=" + e.livemode, "status=" + e.status, e.url, "api=" + (e.api_version ?? "-"), "events=" + e.enabled_events.join("|")].join("  "));
}
console.log("--- LAST 25 EVENTS ---");
const evs = await s.events.list({ limit: 25 });
for (const e of evs.data) console.log([new Date(e.created * 1000).toISOString(), e.type, short(e.id), "livemode=" + e.livemode, "pending=" + e.pending_webhooks].join("  "));
console.log("--- OPEN/TEST SUBSCRIPTIONS (non-canceled) ---");
const subs = await s.subscriptions.list({ limit: 20, status: "all" });
for (const sub of subs.data) {
  console.log([short(sub.id), sub.status, sub.customer.toString().slice(0, 14) + "…", (sub.items.data[0]?.price?.lookup_key ?? "-"), new Date(sub.created * 1000).toISOString(), "meta=" + JSON.stringify(sub.metadata)].join("  "));
}
console.log("--- CUSTOMERS (last 10) ---");
const cus = await s.customers.list({ limit: 10 });
for (const c of cus.data) console.log([short(c.id), c.email ?? "-", "livemode=" + c.livemode, "meta=" + JSON.stringify(c.metadata)].join("  "));
