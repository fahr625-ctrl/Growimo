// ONE-SHOT production E2E: generateTikTok mode=todayIdea WITHOUT topic (neues Deployment nach Key-Wechsel).
// Repliziert exakt das etablierte Muster aus _e2e-prod.ts (seroval-Body, x-tsr-serverFn:true, Cookie).
// Macht GENAU EINEN Request. Schreibt die vollstaendige Roh-Response nach /home/team/shared/site/_todayidea-raw-response.txt.
import { toJSONAsync } from 'seroval';
const BASE = 'https://www.growimo.app';
const JWT = process.env.JWT!;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36';
const ORIGIN = BASE;
const TIKTOK_FN = 'c5a06ea39a783ee8b3870581fdd275a061a938a0f2f2e936944df44a51caba3c'; // generateTikTokServer
const headers = (extra: Record<string, string> = {}) => ({
  'user-agent': UA,
  origin: ORIGIN,
  'x-tsr-serverFn': 'true',
  cookie: `__session=${JWT}`,
  ...extra,
});
const payload: Record<string, unknown> = {
  mode: 'todayIdea',
  biz: 'Handgemachte Keramiktassen mit Duftkerzen, nachhaltiger Ton, 29 EUR',
  goal: 'Verkäufe',
  audience: 'Frauen 25–45, Interior-Liebhaberinnen',
  lang: 'de',
  history: [],
};
async function main() {
  const body = JSON.stringify(await toJSONAsync({ data: payload }));
  const t0 = Date.now();
  const res = await fetch(`${BASE}/_serverFn/${TIKTOK_FN}`, {
    method: 'POST',
    headers: headers({
      'content-type': 'application/json',
      accept: 'application/x-tss-framed, application/x-ndjson, application/json',
    }),
    body,
  });
  const text = await res.text();
  const elapsed = Date.now() - t0;
  const ts = new Date().toISOString();
  const fs = await import('fs');
  fs.writeFileSync('/home/team/shared/site/_todayidea-raw-response.txt', text);
  console.log(`TIMESTAMP_UTC ${ts}`);
  console.log(`[todayIdea] HTTP ${res.status} in ${elapsed}ms | response length=${text.length}`);
  console.log(`  content-type: ${res.headers.get('content-type')}`);
  console.log(`  head: ${text.slice(0, 800).replace(/\n/g, '\\n')}`);
  if (res.status === 200) {
    console.log(`  framed? ${text.startsWith('1\x1b') || text.startsWith('0\x1b')}`);
    console.log(`  tail: ${text.slice(-400).replace(/\n/g, '\\n')}`);
  }
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
