/**
 * TEIL C — P3-Gate LIVE (ohne UI-Button), Owner 2026-10-22.
 *
 * Ruft die fünf „0-Generierungen"-KI-Funktionen DIREKT per HTTP als ServerFn auf
 * (UI bietet im Live-Build keinen Button dafür) und prüft, ob sie bei
 * erschöpftem Free-Kontingent fail-closed mit dem typisierten UsageLimitError
 * antworten — ohne KI-Call und ohne Zähler-Verbrauch.
 *
 * Auth: echte Clerk-Session (Production-Instanz) für das synthetische Testkonto
 * → JWT als `__session`-Cookie (derselbe Pfad wie ein Browser).
 *
 * Aufruf:  bun --env-file=.env run scripts/_kontingent-2026-10-22/p3-serverfn.ts
 * Schreibt JSON auf stdout (Beweisdatei).
 */
import { toJSONAsync } from 'seroval';

const BASE = 'https://www.growimo.app';
const SECRET = process.env.CLERK_SECRET_KEY_PROD ?? '';
const TEST_USER = 'user_3KbZIeGa0b1MWX0NvZrUCXRcgA8';
const OWNER = 'user_3KQScMnVPi30zj12OTNSJluvNvK';

if (!SECRET.startsWith('sk_live_')) {
  console.error('ERR CLERK_SECRET_KEY_PROD (sk_live_) fehlt — source /etc/profile.d/cto-env-vars.sh');
  process.exit(1);
}
if (TEST_USER === OWNER) { console.error('ERR Owner-ID als Ziel'); process.exit(1); }

// ServerFn-IDs: aus dem GEBAUTEN Server-Bundle ermittelt (scripts/_kontingent-2026-10-22/fnids.ts,
// createServerRpc-Registrierung unmittelbar vor dem jeweiligen Handler-Log-Marker).
const FNS = [
  { name: 'improveContentServer', id: '14f79f24a63c79818533afd2f0a8d43a9e31c7c5212534f6fed1d5c1951cad04',
    data: { contentType: 'pinterest_pin', currentContent: 'Pin-Titel: Testkerze\nPin-Beschreibung: Eine Kerze aus Sojawachs.', analysisFeedback: 'Mehr konkrete Keywords, kürzere Sätze.', productIdea: 'Personalisierte Kerze aus Sojawachs' } },
  { name: 'improveByScoreServer', id: 'ed9f7ed4e15bdc5e5c8db75a5d5b8553bfad496b4c203f2097a5024af218fdf2',
    data: { contentType: 'pinterest_pin', title: 'Testkerze', body: 'Eine Kerze aus Sojawachs für gemütliche Abende.', score: { total: 52, breakdown: [], issues: [] } } },
  { name: 'improveToScoreServer', id: 'ceea1ad215956f697382e5ee8377ff064e42cc46de7f5d2ab53c5e4387d74ad7',
    data: { contentType: 'pinterest_pin', title: 'Testkerze', body: 'Eine Kerze aus Sojawachs für gemütliche Abende.', score: { total: 52, breakdown: [], issues: [] }, target: 80 } },
  { name: 'autoImproveSectionServer', id: 'b2174a23641cd6638e8c69e8ad6354d5f9e8f13554a2b070582dbdafba60b67d',
    data: { contentType: 'pinterest_pin', field: 'title', currentTitle: 'Testkerze', currentBody: 'Eine Kerze aus Sojawachs.', fix: { field: 'title', action: 'rewrite', suggestion: 'Konkreter und kürzer formulieren.' }, lang: 'de' } },
  { name: 'prioritizeServer', id: '00548452aa47c1af69be5e730f9c6942a19a19c38d9f327bb761494e88eb5614',
    data: { assets: [{ channel: 'pinterest_pin', qualityScore: 52 }, { channel: 'seo_blog', qualityScore: 61 }], productIdea: 'Personalisierte Kerze aus Sojawachs', lang: 'de' } },
] as const;

// ── 1) Clerk-Session für das Testkonto ────────────────────────────────────────
async function clerk(path: string, body: unknown) {
  const res = await fetch(`https://api.clerk.com/v1${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SECRET}` },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, json, text };
}

const sess = await clerk('/sessions', { user_id: TEST_USER });
if (sess.status !== 200 || !sess.json?.id) {
  console.error('ERR Session-Anlage: ' + sess.status + ' ' + sess.text.slice(0, 200));
  process.exit(1);
}
const sessionId: string = sess.json.id;
const tok = await clerk(`/sessions/${sessionId}/tokens`, {});
if (tok.status !== 200 || !tok.json?.jwt) {
  console.error('ERR Token: ' + tok.status + ' ' + tok.text.slice(0, 200));
  process.exit(1);
}
const jwt: string = tok.json.jwt;
console.log(`SESSION_OK session=${sessionId.slice(0, 12)}… jwt_len=${jwt.length}`);

// ── 2) ServerFn-Aufrufe ───────────────────────────────────────────────────────
type Result = {
  fn: string;
  http: number;
  ok: boolean;
  looksLikeUsageLimit: boolean;
  extracted: string | null;
  raw: string;
};

const results: Result[] = [];
for (const fn of FNS) {
  const body = JSON.stringify(await toJSONAsync({ data: fn.data }));
  const res = await fetch(`${BASE}/_serverFn/${fn.id}`, {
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
  // Fehler-Meldung aus der seroval-Antwort ziehen (JSON-escaped oder roh)
  let extracted: string | null = null;
  try {
    const parsed = JSON.parse(raw);
    const stack: unknown[] = [parsed];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (typeof v === 'string' && /aufgebraucht|used up|USAGE_LIMIT|Abo|subscription/i.test(v)) {
          extracted = v.slice(0, 400);
          break;
        }
        if (v && typeof v === 'object') stack.push(v);
      }
      if (extracted) break;
    }
  } catch { /* raw bleibt */ }
  const hay = (extracted ?? '') + ' ' + raw;
  results.push({
    fn: fn.name,
    http: res.status,
    ok: res.ok,
    looksLikeUsageLimit:
      /USAGE_LIMIT/.test(hay) ||
      (/aufgebraucht/.test(hay) && /(Abo|subscription)/.test(hay)),
    extracted,
    raw: raw.slice(0, 700),
  });
  console.log(`${fn.name}: HTTP ${res.status} usageLimit=${results[results.length - 1].looksLikeUsageLimit}`);
  // Drossel (2 s) nicht auslösen — sonst käme RATE_LIMIT statt USAGE_LIMIT
  await new Promise((r) => setTimeout(r, 2600));
}

// ── 3) Session widerrufen ─────────────────────────────────────────────────────
const rev = await clerk(`/sessions/${sessionId}/revoke`, {});
console.log(`REVOKE status=${rev.status}`);

const verdict = results.every((r) => r.looksLikeUsageLimit);
console.log(JSON.stringify({ at: new Date().toISOString(), testUser: TEST_USER, verdictFailClosed: verdict, results }, null, 2));
process.exit(verdict ? 0 : 2);
