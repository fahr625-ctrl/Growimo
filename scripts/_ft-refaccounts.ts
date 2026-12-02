// READ-ONLY: Referenzkonten nach der Loeschung noch vorhanden? Nur SELECT.
import { neon } from "@neondatabase/serverless";
const raw = neon(process.env.DATABASE_URL!);
const q = async (t: string, p?: any[]) => await (raw as any).query(t, p);
const j = (v: unknown) => JSON.parse(JSON.stringify(v));
const r = await q(`select clerk_id, email, created_at from users where lower(email) in
   ('growimo-e2e@ctomail.io','k.bokel@web.de','growimo-ed7b231e@ctomail.io') order by email`, []);
const tot = await q(`select count(*)::int as n from users`, []);
const sub = await q(`select plan_tier, status, count(*)::int as n from subscriptions group by 1,2 order by 1,2`, []);
console.log(JSON.stringify({ refaccounts: j(r), users_total: j(tot), subscriptions: j(sub) }, null, 1));
