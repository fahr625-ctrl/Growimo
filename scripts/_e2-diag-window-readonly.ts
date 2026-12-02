import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL!);
const out: string[] = [];
const say = (...a: unknown[]) => out.push(a.map(String).join(" "));
const W = ["2026-10-11T07:30:00Z", "2026-10-11T09:00:00Z"];

for (const t of ["tracking_events", "usage_events", "analytics_events", "beta_signups"]) {
  const cols = await sql.query(`select column_name from information_schema.columns where table_name = $1 order by ordinal_position`, [t]);
  const names = (cols as any[]).map((c) => c.column_name);
  const timeCol = names.includes("created_at") ? "created_at" : names.find((n) => n.endsWith("_at"));
  say(`\n=== ${t} (${names.join(", ")}) window 07:30-09:00Z on 2026-10-11 ===`);
  if (!timeCol) { say("no time column"); continue; }
  const rows = await sql.query(`select * from ${t} where ${timeCol} >= $1::timestamptz and ${timeCol} <= $2::timestamptz order by ${timeCol} asc`, W);
  say("count=" + (rows as any[]).length);
  say(JSON.stringify(rows, null, 1).slice(0, 12000));
  say(`\n=== ${t}: latest 8 rows overall (for "is it even recording" check) ===`);
  const last = await sql.query(`select * from ${t} order by ${timeCol} desc limit 8`);
  say(JSON.stringify(last, null, 1).slice(0, 6000));
}
say("\n=== usage_monthly for owner user db3b8d84 ===");
say(JSON.stringify(await sql.query(`select * from usage_monthly where user_id::text = 'db3b8d84-3aa2-4d41-9bb2-4d1d86975d5d'`), null, 1));
await Bun.write("/tmp/e2-window.txt", out.join("\n") + "\n");
console.log("WROTE /tmp/e2-window.txt");
