// READ-ONLY: Timeline der analytics_events/tracking_events seit dem Funktionstest-Start.
// Nur SELECT.
import { neon } from "@neondatabase/serverless";
const raw = neon(process.env.DATABASE_URL!);
const q = async (t: string, p?: any[]) => await (raw as any).query(t, p);
const j = (v: unknown) => JSON.parse(JSON.stringify(v));

const PSEUDO = process.argv[2]; // Pseudonym des Testkontos
const out: Record<string, unknown> = { pseudo: PSEUDO, ts: new Date().toISOString() };

out.analytics_since_test = j(await q(
  `select event, status, (user_pseudonym is null) as anon, (user_pseudonym = $1) as is_target,
          visitor_key = $1 as vk_target, visitor_key is null as vk_null, created_at
     from analytics_events where created_at >= '2026-11-04T17:50:00Z'
    order by created_at`, [PSEUDO]));

out.tracking_since_test = j(await q(
  `select user_id, event, created_at from tracking_events
    where created_at >= '2026-11-04T17:50:00Z' order by created_at`, []));

out.counts_since = j(await q(
  `select count(*)::int as n from analytics_events where created_at >= '2026-11-04T17:50:00Z'`, []));

console.log(JSON.stringify(out, null, 1));
