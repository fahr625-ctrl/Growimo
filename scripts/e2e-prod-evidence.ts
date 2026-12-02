// E2E-Evidenz gegen PRODUCTION (Owner-Vorgabe, kein Mock) — exakte Payloads aus dem Auftrag.
import { toJSONAsync } from 'seroval';
const BASE = 'https://www.growimo.app';
const JWT = process.env.JWT!;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36';
const TIKTOK_FN = 'c5a06ea39a783ee8b3870581fdd275a061a938a0f2f2e936944df44a51caba3c';
const IMAGE_FN = 'bbc1580306152defaeee8bb8710d483f458ce816801e953366365f7d61ee1468';
const h = (extra: Record<string,string> = {}) => ({ 'user-agent': UA, origin: BASE, 'x-tsr-serverFn': 'true', cookie: `__session=${JWT}`, ...extra });
async function fnCall(name: string, fnId: string, payload: unknown): Promise<{status:number; text:string}> {
  const body = JSON.stringify(await toJSONAsync({ data: payload }));
  const t0 = Date.now();
  const res = await fetch(`${BASE}/_serverFn/${fnId}`, { method: 'POST', headers: h({ 'content-type': 'application/json', accept: 'application/x-tss-framed, application/x-ndjson, application/json' }), body });
  const text = await res.text();
  const t = Date.now() - t0;
  console.log(`[${name}] HTTP ${res.status} in ${t}ms | len=${text.length}`);
  // wörtliche Fehlermeldung extrahieren, falls ServerFn-Error
  const m = text.match(/"message":\{"t":1,"s":"((?:\\"|[^"\\])*)"/);
  if (m) console.log(`  VERBATIM: ${m[1].replace(/\\"/g, '"')}`);
  else if (res.status === 200) console.log(`  BODY-HEAD: ${text.slice(0, 300)}`);
  else console.log(`  RAW: ${text.slice(0, 300)}`);
  return { status: res.status, text };
}
const which = process.argv[2] ?? 'all';
const run = async () => {
  if (which === 'b' || which === 'all')
    await fnCall('(b) tiktok concept topic=Keramikbecher im Winter', TIKTOK_FN, { mode: 'concept', biz: 'Handgemachte Keramiktassen', topic: 'Keramikbecher im Winter', goal: 'Verkäufe', audience: 'Frauen 25–45', lang: 'de', history: [] });
  if (which === 'd' || which === 'all')
    await fnCall('(d) image-studio gpt-image-1', IMAGE_FN, { prompt: 'Keramiktasse mit Duftkerze, Pastell, Produktfoto', aspectRatio: '2:3' });
};
run().catch((e) => { console.error('FATAL', e); process.exit(1); });
