const sk = process.env.STRIPE_SECRET_KEY ?? "";
console.log("shell STRIPE_SECRET_KEY present:", sk.length > 0, "len:", sk.length, "prefix:", sk.slice(0, 8));
const r = await fetch("https://api.stripe.com/v1/balance", { headers: { Authorization: `Bearer ${sk}` } });
const j: any = await r.json();
console.log("status:", r.status, "livemode:", j.livemode, "object:", j.object);
