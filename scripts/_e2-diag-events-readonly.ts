import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL!);
const out: string[] = [];
const say = (...a: unknown[]) => out.push(a.map(String).join(" "));
const tables = await sql.query(`select table_name, (select count(*) from information_schema.columns c where c.table_name=t.table_name)::int as cols from information_schema.tables t where table_schema='public' order by table_name`);
say("=== tables ==="); say(JSON.stringify(tables));
for (const t of tables as any[]) {
  const n = t.table_name;
  if (!/event|track|activit|usage|log/i.test(n)) continue;
  const cols = await sql.query(`select column_name, data_type from information_schema.columns where table_name = $1 order by ordinal_position`, [n]);
  say(`\n=== ${n} columns ===`); say((cols as any[]).map((c) => c.column_name + ":" + c.data_type).join(", "));
  const cnt = await sql.query(`select count(*)::int as n from ${n}`);
  say("rows=" + JSON.stringify(cnt));
  const sample = await sql.query(`select * from ${n} order by 1 desc limit 400`);
  const s = (sample as any[]).slice(0, 400);
  say("sample(first 400):"); say(JSON.stringify(s, null, 1).slice(0, 20000));
}
await Bun.write("/tmp/e2-events.txt", out.join("\n") + "\n");
console.log("WROTE /tmp/e2-events.txt");
