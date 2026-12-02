// OPTION A 2026-10-11 – DB-READ-ONLY STABILITAETSPRUEFUNG (nur SELECT, keine Writes)
// Zweck: belegen, dass der Re-Deploy keine users-/Projekt-/Abo-Daten veraendert hat.
import { neon } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL!;
const sql = neon(url);
const out: string[] = [];
const say = (...a: unknown[]) => { const l = a.map(String).join(" "); out.push(l); console.log(l); };
const redact = (u: string) => (u || "").replace(/:\/\/[^@]*@/, "://<redacted>@");

say("=== DB URL (redacted) ===");
say(redact(url).slice(0, 60));

say("");
say("=== 1) users gesamt ===");
say(JSON.stringify(await sql.query(`select count(*)::int as n from users`)));

say("");
say("=== 2) Owner-Zeile (id, email, clerk_id, timestamps) ===");
say(JSON.stringify(await sql.query(
  `select id, email, clerk_id, created_at, updated_at from users where id = 'db3b8d84-0000-0000-0000-000000000000'::uuid or email = 'k.bokel@web.de' or clerk_id = 'user_3KQScMnVPi30zj12OTNSJluvNvK'`
), null, 1));

say("");
say("=== 3) Zeilen mit ALTER Dev-ID user_3H2trJXHwzXmJF2XTGQ2PMEwjkD (Soll: unveraendert) ===");
say(JSON.stringify(await sql.query(
  `select id, email, clerk_id from users where clerk_id = 'user_3H2trJXHwzXmJF2XTGQ2PMEwjkD'`
), null, 1));

say("");
say("=== 4) users-Zeilen, die seit dem Vorfall (2026-10-11T00:00Z) entstanden/geaendert wurden ===");
say(JSON.stringify(await sql.query(
  `select id, email, clerk_id, created_at, updated_at from users where created_at > '2026-10-11T00:00:00Z'::timestamptz or updated_at > '2026-10-11T00:00:00Z'::timestamptz order by coalesce(updated_at, created_at) desc`
), null, 1));

say("");
say("=== 5) Projekte/Content des Owner-Kontos (Zaehlung ueber clerk_id) ===");
say(JSON.stringify(await sql.query(
  `select u.clerk_id, (select count(*)::int from projects p where p.user_id = u.id) as projects,
          (select count(*)::int from generated_content g where g.user_id = u.id) as generated_content
     from users u where u.clerk_id in ('user_3KQScMnVPi30zj12OTNSJluvNvK','user_3H2trJXHwzXmJF2XTGQ2PMEwjkD')`
), null, 1));

say("");
say("=== 6) subscriptions des Owner-Kontos ===");
say(JSON.stringify(await sql.query(
  `select s.user_id, s.plan_tier, s.status, s.stripe_customer_id is not null as has_customer,
          s.current_period_end, s.created_at, s.updated_at
     from subscriptions s join users u on u.id = s.user_id
    where u.clerk_id in ('user_3KQScMnVPi30zj12OTNSJluvNvK','user_3H2trJXHwzXmJF2XTGQ2PMEwjkD')`
), null, 1));

say("");
say("=== 7) usage_monthly des Owner-Kontos (Spalten dynamisch, nur SELECT) ===");
const umCols = await sql.query(
  `select column_name from information_schema.columns where table_name = 'usage_monthly' order by ordinal_position`
);
say("  spalten: " + umCols.map((c: any) => c.column_name).join(", "));
const umRows = await sql.query(
  `select m.* from usage_monthly m join users u on u.id = m.user_id
    where u.clerk_id in ('user_3KQScMnVPi30zj12OTNSJluvNvK','user_3H2trJXHwzXmJF2XTGQ2PMEwjkD')`
);
say("  rows=" + umRows.length);
say(JSON.stringify(umRows, null, 1));

say("");
say("=== 7b) subscriptions des Owner-Kontos (Spalten dynamisch) ===");
const subCols = await sql.query(
  `select column_name from information_schema.columns where table_name = 'subscriptions' order by ordinal_position`
);
say("  spalten: " + subCols.map((c: any) => c.column_name).join(", "));
const subRows = await sql.query(
  `select s.* from subscriptions s join users u on u.id = s.user_id
    where u.clerk_id in ('user_3KQScMnVPi30zj12OTNSJluvNvK','user_3H2trJXHwzXmJF2XTGQ2PMEwjkD')`
);
say("  rows=" + subRows.length);
say(JSON.stringify(subRows, null, 1).replace(/"(cus_[A-Za-z0-9]+|sub_[A-Za-z0-9]+|price_[A-Za-z0-9]+)"/g, '"<redacted-$1-prefix>"'));

say("");
say("=== 8) Zeilenzahlen Kern-Tabellen (Soll: unveraendert) ===");
for (const t of ["users", "projects", "generated_content", "publish_plan", "subscriptions", "usage_monthly", "usage_events", "user_preferences", "tracking_events", "analytics_events", "performance_entries", "generation_throttle"]) {
  try {
    const r = await sql.query(`select count(*)::int as n from ${t}`);
    say(`  ${t} = ${r[0].n}`);
  } catch (e) {
    say(`  ${t} = ERR ${String(e).slice(0, 80)}`);
  }
}

say("");
say("=== 9) Letzte Schreibzeitpunkte (max created_at je Tabelle) ===");
for (const t of ["users", "projects", "tracking_events", "usage_events"]) {
  try {
    const r = await sql.query(`select max(created_at)::text as m from ${t}`);
    say(`  ${t} = ${r[0].m}`);
  } catch (e) {
    say(`  ${t} = ERR ${String(e).slice(0, 60)}`);
  }
}

console.log(out.join("\n"));
