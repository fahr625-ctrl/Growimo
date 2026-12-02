// READ-ONLY: isBetaUserEmail-Aequivalent + Positivkontrolle aus einem echten approved-Datensatz.
import { neon } from "@neondatabase/serverless";
const raw = neon(process.env.DATABASE_URL!);
const q = async (text: string, p: any[]) => (raw as any).query(text, p);
const TARGET = "growimo-ed7b231e@ctomail.io";
const qq = `SELECT id FROM beta_signups WHERE LOWER(email) = $1 AND approved = true LIMIT 1`;
const t = await q(qq, [TARGET]);
const anyT = await q(`SELECT id, email, approved FROM beta_signups WHERE LOWER(email) = $1`, [TARGET]);
// Positivkontrolle: irgendeine approved-Zeile (E-Mail maskiert ausgegeben)
const posRows = await q(`SELECT email FROM beta_signups WHERE approved = true ORDER BY created_at ASC LIMIT 1`, []);
const posMail = (posRows as any)[0]?.email ?? null;
const mask = (m: string) => m.replace(/^(.)(.*)(@.*)$/, (_a, b, c, d) => b + "*".repeat(Math.max(1, c.length)) + d);
let posHit = null;
if (posMail) {
  const pr = await q(qq, [String(posMail).toLowerCase()]);
  posHit = { email_masked: mask(String(posMail)), isBetaUserEmail: pr.length > 0 };
}
const counts = await q(`SELECT count(*)::int AS n_total, count(*) FILTER (WHERE approved = true)::int AS n_approved FROM beta_signups`, []);
const out = {
  query: qq,
  target_email: TARGET,
  isBetaUserEmail_target: t.length > 0,
  rows_target: t,
  anyRow_target_regardless_of_approved: anyT,
  positive_control: posHit,
  beta_signups_counts: (counts as any)[0],
};
await Bun.write("/home/team/shared/funktionstest-2026-11-04/isbeta-check.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify(out));
