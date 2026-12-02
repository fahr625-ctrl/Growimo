/**
 * PROBE (Diagnose, 1 Aufruf): improveByScoreServer bei 3/3 — volle Roh-Antwort.
 */
import { toJSONAsync } from 'seroval';
const BASE = 'https://www.growimo.app';
const ID = 'ed9f7ed4e15bdc5e5c8db75a5d5b8553bfad496b4c203f2097a5024af218fdf2';
const jwt = process.env.E2E_SESSION_JWT ?? '';
if (!jwt) { console.error('ERR kein JWT'); process.exit(1); }
const data = { contentType: 'pinterest_pin', title: 'Testkerze', body: 'Eine Kerze aus Sojawachs.', score: { total: 52, breakdown: [], issues: [] } };
const body = JSON.stringify(await toJSONAsync({ data }));
const t0 = Date.now();
const res = await fetch(`${BASE}/_serverFn/${ID}`, {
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
const raw = await res.text();
console.log(`http=${res.status} ms=${Date.now() - t0} len=${raw.length}`);
console.log('RAW>>>');
console.log(raw.slice(0, 3000));
console.log('<<<RAW');
