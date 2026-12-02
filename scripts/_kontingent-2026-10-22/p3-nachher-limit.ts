/**
 * P3-NACHHER-BELEG, TEIL 2 — LIVE www.growimo.app, KI-ServerFn MIT gültiger
 * Clerk-Session des Testkontos, Free-Kontingent erschöpft (used = 3/3).
 *
 * Erwartung nach der P3-Härtung (43e1f36): sauberer UsageLimitError
 * („Deine 3 kostenlosen Generierungen sind aufgebraucht — …"), KEIN KI-Aufruf,
 * kein TypeError, kein Zähler-/Ledger-Eintrag.
 *
 * Voraussetzung: `state.ts set-used --count=3 --apply` ist gelaufen.
 * Aufruf: bun --env-file=.env run scripts/_kontingent-2026-10-22/p3-nachher-limit.ts
 */
import { toJSONAsync } from 'seroval';

const BASE = 'https://www.growimo.app';
const SECRET = process.env.CLERK_SECRET_KEY_PROD ?? '';
const TEST_USER = 'user_3KbZIeGa0b1MWX0NvZrUCXRcgA8';
if (!SECRET.startsWith('sk_live_')) { console.error('ERR kein sk_live_ Key'); process.exit(1); }

// ── fn-IDs aus dem Prod-Build (Marker → nächste ID davor) ────────────────────
const BUNDLE = '.vercel/output/functions/render.func/index.mjs';
const bundle = await Bun.file(BUNDLE).text();
function idFor(marker: string): string | null {
  const at = bundle.indexOf(marker);
  if (at < 0) return null;
  const re = /[0-9a-f]{64}/g;
  let m: RegExpExecArray | null;
  let best: { id: string; dist: number } | null = null;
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
};

// ── Session-Token einer aktiven Session des Testkontos ───────────────────────
// WICHTIG: ohne `status=active` liefert die Clerk-API hier eine leere Liste
// (beobachtet 2026-10-23), obwohl eine aktive Session existiert.
const sl = await fetch(`https://api.clerk.com/v1/sessions?user_id=${TEST_USER}&status=active&limit=10`, {
  headers: { Authorization: `Bearer ${SECRET}` },
});
const sj: any = await sl.json();
// Achtung: mit `status=active` antwortet die Clerk-API mit einem BARE ARRAY
// (kein { data: [...] }) — deshalb beide Formen lesen.
const sessionList: any[] = Array.isArray(sj) ? sj : (sj.data ?? []);
const sessions = sessionList.filter((s: any) => s.status === 'active');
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

// Claims ohne Verifikation lesen (nur Diagnose: iss/sub/exp/azp)
function decode(t: string): any {
  const p = t.split('.')[1];
  return JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
}
const claims = decode(jwt);
const expIn = typeof claims.exp === 'number' ? claims.exp - Math.floor(Date.now() / 1000) : null;
console.log(`SESSION_OK ${sessionId.slice(0, 12)}… jwt_len=${jwt.length} iss=${claims.iss} sub=${claims.sub} azp=${claims.azp} exp_in=${expIn}s`);
console.log('ERWARTETER_ISSUER https://clerk.growimo.app (pk_live_ im Prod-Bundle)');

const DATA: Record<string, unknown> = {
  improveContentServer: {
    contentType: 'pinterest_pin',
    currentContent: 'Titel: Testkerze\nBeschreibung: Sojawachs.',
    analysisFeedback: 'Mehr Keywords.',
    productIdea: 'Personalisierte Kerze aus Sojawachs',
  },
  improveByScoreServer: {
    contentType: 'pinterest_pin',
    title: 'Testkerze',
    body: 'Eine Kerze aus Sojawachs.',
    score: { total: 52, breakdown: [], issues: [] },
  },
  improveToScoreServer: {
    contentType: 'pinterest_pin',
    title: 'Testkerze',
    body: 'Eine Kerze aus Sojawachs.',
    score: { total: 52, breakdown: [], issues: [] },
    target: 80,
  },
  autoImproveSectionServer: {
    contentType: 'pinterest_pin',
    field: 'title',
    currentTitle: 'Testkerze',
    currentBody: 'Eine Kerze aus Sojawachs.',
    fix: { field: 'title', action: 'rewrite', suggestion: 'Kürzer.' },
    lang: 'de',
  },
  prioritizeServer: {
    assets: [
      { channel: 'pinterest_pin', qualityScore: 52 },
      { channel: 'seo_blog', qualityScore: 61 },
    ],
    productIdea: 'Personalisierte Kerze aus Sojawachs',
    lang: 'de',
  },
};

const USAGE_RX = /USAGE_LIMIT|sind aufgebraucht|monatliches Limit ist aufgebraucht/;
const SESSION_RX = /Keine gültige Sitzung|No valid session/;
const TYPEERROR_RX = /reading 'filter'|reading "filter"/;
const RATE_RX = /RATE_LIMIT|zu schnell/;

const rows: any[] = [];
const rawDump: any[] = [];
for (const [fn, id] of Object.entries(IDS)) {
  if (!id) { rows.push({ fn, verdict: 'NO_FN_ID' }); continue; }
  const body = JSON.stringify(await toJSONAsync({ data: DATA[fn] }));
  const t0 = Date.now();
  let http = 0;
  let raw = '';
  try {
    const res = await fetch(`${BASE}/_serverFn/${id}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-tsr-serverfn': 'true',
        origin: BASE,
        accept: 'application/json',
        cookie: `__session=${jwt}`,
      },
      body,
    });
    http = res.status;
    raw = await res.text();
  } catch (e) {
    raw = 'FETCH_ERROR ' + (e as Error).message;
  }
  const ms = Date.now() - t0;
  const usageErr = USAGE_RX.test(raw);
  const sessionErr = SESSION_RX.test(raw);
  const typeErr = TYPEERROR_RX.test(raw);
  const rateErr = RATE_RX.test(raw);
  const verdict = typeErr
    ? 'FAIL_TYPEERROR'
    : usageErr
      ? 'PASS_USAGE_LIMIT'
      : sessionErr
        ? 'FAIL_SESSION_NOT_VERIFIED'
        : rateErr
          ? 'PASS_RATE_LIMIT'
          : 'FAIL_OTHER';
  rows.push({ fn, http, ms, usageErr, sessionErr, typeErr, rateErr, verdict, raw: raw.slice(0, 700) });
  rawDump.push({ fn, http, ms, raw });
  console.log(`${verdict.padEnd(26)} ${fn.padEnd(24)} HTTP ${http} ${ms}ms`);
  await new Promise((r) => setTimeout(r, 2600)); // Drossel (2 s) nicht auslösen
}

const pass = rows.filter((r) => r.verdict.startsWith('PASS')).length;
const fail = rows.length - pass;
const out = {
  part: 'P3-NACHHER TEIL 2 (mit Session, Limit 3/3 erschöpft)',
  at: new Date().toISOString(),
  base: BASE,
  session: { sessionIdPrefix: sessionId.slice(0, 12), jwtLen: jwt.length, iss: claims.iss, sub: claims.sub, azp: claims.azp, expInSecondsAtStart: expIn },
  ids: IDS,
  summary: {
    total: rows.length, pass, fail,
    usageLimitErrors: rows.filter((r) => r.verdict === 'PASS_USAGE_LIMIT').length,
    typeErrors: rows.filter((r) => r.verdict === 'FAIL_TYPEERROR').length,
    sessionErrors: rows.filter((r) => r.verdict === 'FAIL_SESSION_NOT_VERIFIED').length,
  },
  rows,
};
console.log('\nSUMMARY ' + JSON.stringify(out.summary));
await Bun.write(process.env.OUT_JSON ?? '/tmp/p3-nachher-limit.json', JSON.stringify({ ...out, rawDump }, null, 2));
process.exit(fail === 0 ? 0 : 2);
