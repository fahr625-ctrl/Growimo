/**
 * P3-NACHHER-BELEG, TEIL 1 — LIVE www.growimo.app, KI-ServerFn OHNE gültige Session.
 *
 * Erwartung nach der P3-Härtung (43e1f36): kontrollierter Fehler
 * „Keine gültige Sitzung — bitte neu anmelden.", KEIN TypeError
 * („Cannot read properties of undefined (reading 'filter')"), KEIN KI-Aufruf.
 *
 * Geprüft werden drei Cookie-Varianten gegen die 5 0-Einheiten-Pfade:
 *   (a) gar kein Cookie
 *   (b) `__session=` leer
 *   (c) `__session=<Müll>` (nicht verifizierbar)
 *
 * Kein KI-Call, kein DB-Schreibzugriff: das Gate wirft vor allem anderen.
 * Aufruf: bun --env-file=.env run scripts/_kontingent-2026-10-22/p3-nachher-nosession.ts
 */
import { toJSONAsync } from 'seroval';

const BASE = 'https://www.growimo.app';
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
console.log('IDS ' + JSON.stringify(IDS));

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

type Variant = { key: string; label: string; cookie: string | null };

const VARIANTS: Variant[] = [
  { key: 'nocookie', label: 'kein Cookie-Header', cookie: null },
  { key: 'emptycookie', label: '__session= (leer)', cookie: '__session=' },
  { key: 'garbagecookie', label: '__session=<ungültig>', cookie: '__session=not.a.jwt.value' },
];

const SESSION_RX = /Keine gültige Sitzung|No valid session/;
const TYPEERROR_RX = /reading 'filter'|reading "filter"/;
const USAGE_RX = /USAGE_LIMIT|usage_limit_exceeded/;

const rows: any[] = [];
const rawDump: any[] = [];

for (const v of VARIANTS) {
  for (const [fn, id] of Object.entries(IDS)) {
    if (!id) {
      rows.push({ variant: v.key, fn, http: 0, verdict: 'NO_FN_ID' });
      continue;
    }
    const body = JSON.stringify(await toJSONAsync({ data: DATA[fn] }));
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-tsr-serverfn': 'true',
      origin: BASE,
      accept: 'application/json',
    };
    if (v.cookie) headers.cookie = v.cookie;
    const t0 = Date.now();
    let http = 0;
    let raw = '';
    try {
      const res = await fetch(`${BASE}/_serverFn/${id}`, { method: 'POST', headers, body });
      http = res.status;
      raw = await res.text();
    } catch (e) {
      raw = 'FETCH_ERROR ' + (e as Error).message;
    }
    const ms = Date.now() - t0;
    const sessionErr = SESSION_RX.test(raw);
    const typeErr = TYPEERROR_RX.test(raw);
    const usageErr = USAGE_RX.test(raw);
    const verdict = typeErr
      ? 'FAIL_TYPEERROR'
      : sessionErr
        ? 'PASS_SESSION_ERROR'
        : usageErr
          ? 'PASS_USAGE_LIMIT'
          : 'FAIL_OTHER';
    rows.push({ variant: v.key, variantLabel: v.label, fn, http, ms, sessionErr, typeErr, usageErr, verdict, raw: raw.slice(0, 600) });
    rawDump.push({ variant: v.key, fn, http, ms, raw });
    console.log(`${verdict.padEnd(20)} ${v.key.padEnd(14)} ${fn.padEnd(24)} HTTP ${http} ${ms}ms`);
    await new Promise((r) => setTimeout(r, 400));
  }
}

const pass = rows.filter((r) => r.verdict.startsWith('PASS')).length;
const fail = rows.length - pass;
const out = {
  part: 'P3-NACHHER TEIL 1 (ohne Session)',
  at: new Date().toISOString(),
  base: BASE,
  bundleMarkerCount: (bundle.match(/Keine gültige Sitzung/g) ?? []).length,
  ids: IDS,
  summary: { total: rows.length, pass, fail, typeErrors: rows.filter((r) => r.verdict === 'FAIL_TYPEERROR').length },
  rows,
};
console.log('\nSUMMARY ' + JSON.stringify(out.summary));
await Bun.write(process.env.OUT_JSON ?? '/tmp/p3-nachher-nosession.json', JSON.stringify({ ...out, rawDump }, null, 2));
process.exit(fail === 0 ? 0 : 2);
