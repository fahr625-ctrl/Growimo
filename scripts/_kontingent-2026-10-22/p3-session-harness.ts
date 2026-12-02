/**
 * P3-Härtung — ServerFn-Ebene: rufe die fünf 0-Einheiten-Handler OHNE Session
 * (frischer Start-Context ohne Cookies) über `__executeServer` auf und prüfe,
 * dass der Session-Fehler DURCHKOMMT (fail-closed) statt geschluckt zu werden.
 * Kein KI-Call, kein DB-Schreibzugriff: guardUserId wirft vor allem anderen.
 */
import { runWithStartContext } from '@tanstack/start-storage-context';
import {
  autoImproveSectionServer,
  improveByScoreServer,
  improveContentServer,
  improveToScoreServer,
  prioritizeServer,
} from '../../src/ai/server';

const fakeRequest = () =>
  new Request('http://localhost/_serverFn/p3-probe', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
  });

type Exec = (opts: { data: unknown; context: unknown }) => Promise<{
  result?: unknown;
  error?: unknown;
}>;

async function callNoSession(name: string, fn: unknown, data: unknown) {
  const exec = (fn as { __executeServer?: Exec }).__executeServer;
  if (typeof exec !== 'function') return { name, ok: false, detail: 'kein __executeServer' };
  try {
    const out = await runWithStartContext(
      // minimaler Start-Context: keine Cookies -> keine Clerk-Session
      { contextAfterGlobalMiddlewares: {}, request: fakeRequest() } as never,
      () => exec({ data, context: {} }),
    );
    const err = out.error as { name?: string; message?: string; code?: string } | undefined;
    if (!err) {
      return { name, ok: false, detail: `KEIN Fehler — Handler lief weiter, result=${JSON.stringify(out.result)?.slice(0, 120)}` };
    }
    const isUsage = err.name === 'UsageLimitError' || err.code === 'usage_limit_exceeded';
    return {
      name,
      ok: !isUsage && /Sitzung|session/i.test(String(err.message ?? '')),
      detail: `${err.name ?? 'Error'}: ${err.message}`,
      swallowed: false,
    };
  } catch (e) {
    const err = e as { name?: string; message?: string };
    return { name, ok: false, detail: `Harness-Fehler (${err.name}: ${err.message})` };
  }
}

const results = [
  await callNoSession('improveContentServer', improveContentServer, {
    contentType: 'pinterest_pin',
    productIdea: 'P3-Probe',
    currentContent: 'Probe',
    analysisFeedback: 'Probe',
  }),
  await callNoSession('improveByScoreServer', improveByScoreServer, {
    contentType: 'pinterest_pin',
    productIdea: 'P3-Probe',
    title: 'Probe',
    body: 'Probe',
    score: { total: 40 },
  }),
  await callNoSession('improveToScoreServer', improveToScoreServer, {
    contentType: 'pinterest_pin',
    productIdea: 'P3-Probe',
    title: 'Probe',
    body: 'Probe',
    score: { total: 40 },
  }),
  await callNoSession('autoImproveSectionServer', autoImproveSectionServer, {
    contentType: 'pinterest_pin',
    field: 'title',
    currentTitle: 'Probe',
    currentBody: 'Probe',
  }),
  await callNoSession('prioritizeServer', prioritizeServer, {
    assets: [
      { channel: 'pinterest_pin', qualityScore: 70 },
      { channel: 'etsy_listing', qualityScore: 60 },
    ],
    productIdea: 'P3-Probe',
    lang: 'de',
  }),
];

let bad = 0;
for (const r of results) {
  if (!r.ok) bad += 1;
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  →  ${r.detail}`);
}
console.log(`\nErgebnis: ${results.length - bad}/${results.length} fail-closed`);
process.exit(bad === 0 ? 0 : 1);
