/* Schritt-2-Live-Audit (read-only): Grep der generierten Kanäle eines E2E-Laufs
 * auf die 5 vom Owner gemeldeten Erfindungen.
 * Run: bun --env-file=.env scripts/_etsy-fakten-grep.ts <clerkUserId> */
import { getDb } from "../src/db/index";

const sql = getDb();
const clerkId = process.argv[2];
if (!clerkId) { console.log("usage: <clerkUserId>"); process.exit(1); }

const u: any = await sql`SELECT id FROM users WHERE clerk_id = ${clerkId} LIMIT 1`;
if (!u.length) { console.log("no user"); process.exit(1); }
const uid = u[0].id;

const rows: any = await sql`
  SELECT content_type, title, body, created_at
  FROM generated_content WHERE user_id = ${uid} ORDER BY created_at`;

const PATTERNS: Array<[string, RegExp]> = [
  ["300 ml / Maß+Einheit", /\b\d{1,4}\s?(ml|cl|liter|l|g|kg|cm|mm|Zoll|inch|Stück|Packung|pieces?)\b/i],
  ["einseitig / one side", /(ein[\s-]?seitig|beidseitig|one[\s-]?sided|printed on one side)/i],
  ["persönliche Verpackung", /(pers[oö]nlich\w*\s+Verpackung|Geschenkverpackung|gift\s?wrap|gift\s?box)/i],
  ["spülmaschinenfest", /(sp[uü]lmaschinenfest|dishwasher[\s-]?safe|microwave[\s-]?safe)/i],
  ["Versand 3–5 Tage", /(3\s?[–\-]\s?5\s?(Werktage|Tage|Tagen|days)|3[–\-]5\s?(day|business))/i],
];

let total = 0;
const summary: any[] = [];
for (const r of rows) {
  const text = `${r.title ?? ""}\n${r.body ?? ""}`;
  const hits: string[] = [];
  for (const [name, re] of PATTERNS) {
    const m = text.match(re);
    if (m) hits.push(`${name} → "${m[0]}"`);
  }
  total += hits.length;
  summary.push({ channel: r.content_type, title: r.title, chars: text.length, hits });
}
console.log(JSON.stringify({ label: "etsy-fakten-grep", rows: rows.length, totalHits: total, summary }, null, 2));

const etsy = rows.filter((r: any) => r.content_type === "etsy_listing");
for (const e of etsy) {
  console.log("\n================ ETSY-LISTING (body) ================\n");
  console.log(e.body);
}
