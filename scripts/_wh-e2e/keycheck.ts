import Stripe from "stripe";
const key = process.env.STRIPE_SECRET_KEY || "";
console.log("len=" + key.length + " prefix=" + key.slice(0, 12) + " suffix=" + key.slice(-3) + " hasWS=" + /\s/.test(key) + " shape=" + /^sk_test_[A-Za-z0-9]+$/.test(key));
const s = new Stripe(key);
try { const b = await s.balance.retrieve(); console.log("OK livemode=" + b.livemode); }
catch (e: any) { console.log("ERR " + e.type + " | " + e.message + " | status=" + e.statusCode); }
