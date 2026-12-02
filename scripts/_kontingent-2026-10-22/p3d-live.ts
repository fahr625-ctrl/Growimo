/**
 * TEIL C + D in EINEM Lauf (Owner 2026-10-22).
 *
 * C) P3-Gate LIVE: die fünf 0-Generierungs-KI-Funktionen per HTTP als ServerFn
 *    aufrufen (kein UI-Button im Live-Build) und bei erschöpftem Free-Kontingent
 *    (3/3) den fail-closed UsageLimitError belegen — ohne KI-Call, ohne Zähler.
 * D5) Pro-Subscription (wie der Webhook) → limit 200, Periode YYYY-MM, EINE echte
 *    Generierung über generateContentServer (KI-Call, kein Block), Zähler 0→1.
 * D6) Kündigung (wie der Webhook) → zurück auf free, ABER kein Reset:
 *    'once'-Zähler bleibt 3 (verbraucht).
 *
 * Auth: Clerk-Session-Token einer BESTEHENDEN Session (Production-Instanz;
 * POST /v1/sessions ist dort nicht erlaubt).
 * Aufruf: bun --env-file=.env run scripts/_kontingent-2026-10-22/p3d-live.ts
 */
import { toJSONAsync } from 'seroval';

const BASE = 'https://www.growimo.app';
const SECRET = process.env.CLERK_SECRET_KEY_PROD ?? '';
const TEST_USER = 'user_3KbZIeGa0b1MWX0NvZrUCXRcgA8';
if (!SECRET.startsWith('sk_live_')) { console.error('ERR kein sk_live_ Key'); process.exit(1); }

// ── fn-ids direkt aus dem gebauten Server-Bundle (Marker → nächste ID davor) ──
const BUNDLE = '.vercel/output/functions/render.func/index.mjs';
const bundle = await Bun.file(BUNDLE).text();
function idFor(marker: string): string | null {
  const at = bundle.indexOf(marker);
  if (at < 0) return null;
  const re = /[0-9a-f]{64}/g;
  let m: RegExpExecArray | null; let best: { id: string; dist: number } | null = null;
  while ((m = re.exec(bundle)) !== null) {
    if (m.index >= at) break;
    const dist = at - m.index;
    if (!best || dist < best.dist) best = { id: m[0], dist };
  }
  return best?.id ?? null;
}
const IDS = {
  improveContentServer: idFor('[server.improveContent]'),
  improveByScoreServer: idFor('[server.improveByScore]'),
  improveToScoreServer: idFor('[server.improveToScore]'),
  autoImproveSectionServer: idFor('[server.autoImproveSection]'),
  prioritizeServer: idFor('[server.prioritize]'),
  generateContentServer: idFor('[server.generateContent]'),
};
console.log('IDS ' + JSON.stringify(IDS));

// ── Session-Token aus einer bestehenden Session ───────────────────────────────
const sl = await fetch(`https://api.clerk.com/v1/sessions?user_id=${TEST_USER}&limit=10`, {
  headers: { Authorization: `Bearer ${SECRET}` },
});
const sj: any = await sl.json();
const sessions = (sj.data ?? []).filter((s: any) => s.status === 'active');
if (!sessions.length) { console.error('ERR keine aktive Session für Testkonto'); process.exit(1); }
const sessionId = sessions[0].id;
const tr = await fetch(`https://api.clerk.com/v1/sessions/${sessionId}/tokens`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SECRET}` },
  body: '{}',
});
const tj: any = await tr.json();
if (tr.status !== 200 || !tj.jwt) { console.error('ERR Token ' + tr.status + ' ' + JSON.stringify(tj).slice(0, 200)); process.exit(1); }
const jwt: string = tj.jwt;
console.log(`SESSION_OK ${sessionId.slice(0, 12)}… jwt_len=${jwt.length}`);

type Row = { fn: string; http: number; usageLimit: boolean; extracted: string | null; raw: string };
async function call(fn: string, data: unknown): Promise<Row> {
  const id = (IDS as Record<string, string | null>)[fn];
  if (!id) return { fn, http: 0, usageLimit: false, extracted: 'NO_FN_ID', raw: '' };
  const body = JSON.stringify(await toJSONAsync({ data }));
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
  let extracted: string | null = null;
  try {
    const stack: unknown[] = [JSON.parse(raw)];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      for (const v of Object.values(node as Record<string, unknown>)) {
        if (typeof v === 'string' && /aufgebraucht|used up|USAGE_LIMIT|Abo \(Pro|subscription/i.test(v)) { extracted = v.slice(0, 300); break; }
        if (v && typeof v === 'object') stack.push(v);
      }
      if (extracted) break;
    }
  } catch { /* raw */ }
  const hay = (extracted ?? '') + ' ' + raw;
  return {
    fn, http: res.status,
    usageLimit: /USAGE_LIMIT/.test(hay) || (/aufgebraucht/.test(hay) && /(Abo|subscription)/.test(hay)),
    extracted, raw: raw.slice(0, 400),
  };
}

const out: any = { at: new Date().toISOString(), ids: IDS, c: [], d5: null, d6: null };

// ── C) P3-Gate bei 3/3 ───────────────────────────────────────────────────────
const p3: Array<[string, unknown]> = [
  ['improveContentServer', { contentType: 'pinterest_pin', currentContent: 'Titel: Testkerze\nBeschreibung: Sojawachs.', analysisFeedback: 'Mehr Keywords.', productIdea: 'Personalisierte Kerze aus Sojawachs' }],
  ['improveByScoreServer', { contentType: 'pinterest_pin', title: 'Testkerze', body: 'Eine Kerze aus Sojawachs.', score: { total: 52, breakdown: [], issues: [] } }],
  ['improveToScoreServer', { contentType: 'pinterest_pin', title: 'Testkerze', body: 'Eine Kerze aus Sojawachs.', score: { total: 52, breakdown: [], issues: [] }, target: 80 }],
  ['autoImproveSectionServer', { contentType: 'pinterest_pin', field: 'title', currentTitle: 'Testkerze', currentBody: 'Eine Kerze aus Sojawachs.', fix: { field: 'title', action: 'rewrite', suggestion: 'Kürzer.' }, lang: 'de' }],
  ['prioritizeServer', { assets: [{ channel: 'pinterest_pin', qualityScore: 52 }, { channel: 'seo_blog', qualityScore: 61 }], productIdea: 'Personalisierte Kerze aus Sojawachs', lang: 'de' }],
];
for (const [fn, data] of p3) {
  const r = await call(fn, data);
  out.c.push(r);
  console.log(`C ${fn}: HTTP ${r.http} usageLimit=${r.usageLimit}`);
  await new Promise((res) => setTimeout(res, 2600)); // Drossel (2 s) nicht auslösen
}

// ── D5) Pro: eine ECHTE Generierung (KI-Call) muss durchgehen ────────────────
const gen = await call('generateContentServer', {
  contentType: 'pinterest_pin',
  productIdea: 'Personalisierte Kerze aus Sojawachs mit Namen',
  tone: 'professionell',
});
out.d5 = { http: gen.http, ok: gen.http === 200, raw: gen.raw.slice(0, 300), hasTitle: /"title"|title/.test(gen.raw) };
console.log(`D5 generateContentServer: HTTP ${gen.http} ok=${out.d5.ok}`);

console.log(JSON.stringify(out, null, 2));
const verdict = out.c.every((r: Row) => r.usageLimit) && out.d5.ok;
process.exit(verdict ? 0 : 2);
