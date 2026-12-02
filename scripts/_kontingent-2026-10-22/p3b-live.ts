/**
 * TEIL B (Nachtrag 2026-10-22, nach Fix-Deploy 8d03f96): P3-Gate LIVE.
 *
 * Ruft die fünf 0-Generierungs-KI-Funktionen als ServerFn per HTTP auf, während das
 * Free-Kontingent des SYNTHETISCHEN Testkontos erschöpft ist (3/3, period='once').
 * Erwartung: jede Antwort = fail-closed UsageLimitError (USAGE_LIMIT), KEIN KI-Call,
 * Zähler bleibt unverändert.
 *
 * Auth: Clerk-Session-Token einer BESTEHENDEN Browser-Session (Production-Instanz;
 * POST /v1/sessions ist dort nicht erlaubt — siehe ERGEBNIS Teil C vom 2026-10-22).
 *
 * Run: cd /home/team/shared/site && source /etc/profile.d/cto-env-vars.sh && \
 *      bun --env-file=.env run scripts/_kontingent-2026-10-22/p3b-live.ts
 * Ausgabe: JSON mit request/response pro Funktion (raw gekürzt).
 */
import { toJSONAsync } from 'seroval';

const BASE = 'https://www.growimo.app';
const SECRET = process.env.CLERK_SECRET_KEY_PROD ?? '';
const TEST_USER = 'user_3KbZIeGa0b1MWX0NvZrUCXRcgA8';
const FORBIDDEN = 'user_3KQScMnVPi30zj12OTNSJluvNvK';
if (!SECRET.startsWith('sk_live_')) { console.error('ERR kein sk_live_ Key'); process.exit(1); }
if (TEST_USER === FORBIDDEN) { console.error('ERR Owner-ID als Ziel'); process.exit(1); }

// ── fn-ids: fest aus dem LIVE-Build 8d03f96 (logs/101-fnids-nachtrag.json,
//    identisch mit logs/60-fnids.json; aus .vercel/output/functions/render.func/index.mjs
//    über die Handler-Marker [server.*] hergeleitet) ──────────────────────────
const IDS = {
  improveContentServer: '14f79f24a63c79818533afd2f0a8d43a9e31c7c5212534f6fed1d5c1951cad04',
  improveByScoreServer: 'ed9f7ed4e15bdc5e5c8db75a5d5b8553bfad496b4c203f2097a5024af218fdf2',
  improveToScoreServer: 'ceea1ad215956f697382e5ee8377ff064e42cc46de7f5d2ab53c5e4387d74ad7',
  autoImproveSectionServer: 'b2174a23641cd6638e8c69e8ad6354d5f9e8f13554a2b070582dbdafba60b67d',
  prioritizeServer: '00548452aa47c1af69be5e730f9c6942a19a19c38d9f327bb761494e88eb5614',
} as const;

// ── Session-Token: entweder aus E2E_SESSION_JWT (aus dem Browser geholt) oder
//    aus einer bestehenden Clerk-Session (Production erlaubt kein Anlegen) ────
let jwt: string = process.env.E2E_SESSION_JWT ?? '';
let sessionId = 'from-env';
if (!jwt) {
  const sl = await fetch(`https://api.clerk.com/v1/sessions?user_id=${TEST_USER}&limit=10`, {
    headers: { Authorization: `Bearer ${SECRET}` },
  });
  const sj: any = await sl.json();
  const all = sj.data ?? [];
  console.error('CLERK sessions status=' + sl.status + ' n=' + all.length + ' statuses=' + JSON.stringify(all.map((s: any) => s.status)));
  const sessions = all.filter((s: any) => s.status === 'active');
  if (!sessions.length) { console.error('ERR keine aktive Session für Testkonto'); process.exit(1); }
  sessionId = sessions[0].id;
  const tr = await fetch(`https://api.clerk.com/v1/sessions/${sessionId}/tokens`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SECRET}` },
    body: '{}',
  });
  const tj: any = await tr.json();
  if (tr.status !== 200 || !tj.jwt) { console.error('ERR Token ' + tr.status + ' ' + JSON.stringify(tj).slice(0, 200)); process.exit(1); }
  jwt = tj.jwt;
}
console.log(`SESSION_OK ${sessionId.slice(0, 14)}… jwt_len=${jwt.length} user=${TEST_USER}`);

type Row = { fn: string; id: string; request: unknown; http: number; usageLimit: boolean; code: string | null; message: string | null; raw: string; ms: number };

function deepFind(node: unknown, pred: (v: string) => boolean, depth = 0): string | null {
  if (depth > 6 || node == null) return null;
  if (typeof node === 'string') return pred(node) ? node : null;
  if (typeof node !== 'object') return null;
  for (const v of Object.values(node as Record<string, unknown>)) {
    const hit = deepFind(v, pred, depth + 1);
    if (hit) return hit;
  }
  return null;
}

async function call(fn: keyof typeof IDS, data: unknown): Promise<Row> {
  const id = IDS[fn];
  const body = JSON.stringify(await toJSONAsync({ data }));
  const t0 = Date.now();
  const res = await fetch(`${BASE}/_serverFn/${id}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-tsr-serverfn': 'true',
      origin: BASE,
      accept: 'application/x-tss-framed, application/x-ndjson, application/json',
      cookie: `__session=${jwt}`,
    },
    body,
  });
  const raw = await res.text();
  let parsed: unknown = null;
  try { parsed = JSON.parse(raw); } catch { /* raw */ }
  const code = deepFind(parsed, (v) => /^USAGE_LIMIT$/.test(v)) ?? deepFind(parsed, (v) => /UsageLimitError/.test(v));
  const message = deepFind(parsed, (v) => /aufgebraucht|used up|Abo|subscription|Limit/i.test(v));
  const usageLimit = !!code || /USAGE_LIMIT/.test(raw) || (/aufgebraucht|used up/.test(raw) && /Abo|subscription/i.test(raw));
  return { fn, id, request: data, http: res.status, usageLimit, code, message: message?.slice(0, 300) ?? null, raw: raw.slice(0, 600), ms: Date.now() - t0 };
}

const p3: Array<[keyof typeof IDS, unknown]> = [
  ['improveContentServer', { contentType: 'pinterest_pin', currentContent: 'Titel: Testkerze\nBeschreibung: Sojawachs.', analysisFeedback: 'Mehr Keywords.', productIdea: 'Personalisierte Kerze aus Sojawachs' }],
  ['improveByScoreServer', { contentType: 'pinterest_pin', title: 'Testkerze', body: 'Eine Kerze aus Sojawachs.', score: { total: 52, breakdown: [], issues: [] } }],
  ['improveToScoreServer', { contentType: 'pinterest_pin', title: 'Testkerze', body: 'Eine Kerze aus Sojawachs.', score: { total: 52, breakdown: [], issues: [] }, target: 80 }],
  ['autoImproveSectionServer', { contentType: 'pinterest_pin', field: 'title', currentTitle: 'Testkerze', currentBody: 'Eine Kerze aus Sojawachs.', fix: { field: 'title', action: 'rewrite', suggestion: 'Kürzer.' }, lang: 'de' }],
  ['prioritizeServer', { assets: [{ channel: 'pinterest_pin', qualityScore: 52 }, { channel: 'seo_blog', qualityScore: 61 }], productIdea: 'Personalisierte Kerze aus Sojawachs', lang: 'de' }],
];

const out: any = { at: new Date().toISOString(), base: BASE, session: sessionId.slice(0, 14) + '…', rows: [] };
for (const [fn, data] of p3) {
  const r = await call(fn, data);
  out.rows.push(r);
  console.log(`B ${fn}: HTTP ${r.http} usageLimit=${r.usageLimit} code=${r.code} ms=${r.ms}`);
  await new Promise((res) => setTimeout(res, 2600)); // Drossel (2 s) nicht auslösen
}
out.verdict = out.rows.every((r: Row) => r.usageLimit);
console.log(JSON.stringify(out, null, 2));
process.exit(out.verdict ? 0 : 2);
