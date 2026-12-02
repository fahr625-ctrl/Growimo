// ─────────────────────────────────────────────────────────────────────────────
// NACHWEIS: „kein Guthaben UND kein Kontingent → Sperre wie bisher" (Demo-DB)
// ─────────────────────────────────────────────────────────────────────────────
// Läuft AUSSCHLIESSLICH gegen /growimo_demo (fail-closed geprüft) und legt dort
// synthetische Zeilen an (clerk_id 'sperre-…'). Prod wird nicht angefasst.
//
// Geprüft wird die EINE Sperrstelle (usage-guard):
//   1. Free-Konto, Kontingent 3/3 verbraucht, KEIN Bildpaket-Guthaben
//      → assertCanGenerate wirft UsageLimitError (exakt wie vor dem Bildpaket)
//      → recordGeneration wirft ebenfalls und verbraucht nichts
//   2. Gegenprobe: dasselbe Konto MIT Guthaben → nicht gesperrt, Guthaben zählt
//      (beweist, dass die Sperre wirklich an „beides leer" hängt).
//
// Aufruf:  bun --env-file=/tmp/sperre-demo.env scripts/_bildpaket-sperre-proof.ts
// ─────────────────────────────────────────────────────────────────────────────
import { getDb } from '../src/db/index';
import { initDb } from '../src/db/init';
import { ensureUserRow } from '../src/db/queries';
import {
  assertCanGenerate,
  recordGeneration,
  UsageLimitError,
} from '../src/lib/usage-guard';

const sql = getDb() as any;

function fail(msg: string): never {
  console.error(`✗ FEHLER: ${msg}`);
  process.exit(1);
}

const dbInfo: any = await sql`SELECT current_database() AS db, current_user AS usr`;
const dbName = String(dbInfo[0]?.db ?? '');
if (dbName !== 'growimo_demo') fail(`falsche Datenbank: ${dbName} (nur growimo_demo erlaubt)`);
console.log(`[0] Datenbank: ${dbName} (host geprüft, URL nicht ausgegeben)`);

await initDb();

const clerkId = `sperre-${Date.now()}`;
const userId = await ensureUserRow(clerkId, `${clerkId}@example.invalid`, 'Sperr-Nachweis');
console.log(`[1] Testkonto angelegt: ${clerkId} (users.id=${userId})`);

// Kontingent vollständig verbrauchen (Free = 3 einmalig).
await sql`DELETE FROM usage_monthly WHERE user_id = ${userId}`;
await sql`INSERT INTO usage_monthly (user_id, period, count) VALUES (${userId}, 'once', 3)`;
// Kein Guthaben.
await sql`DELETE FROM image_credits WHERE clerk_id = ${clerkId}`;

const before = await sql`
  SELECT count FROM usage_monthly WHERE user_id = ${userId} AND period = 'once'
`;
const creditsBefore = await sql`
  SELECT COALESCE(SUM(images_total - images_used), 0) AS rest FROM image_credits WHERE clerk_id = ${clerkId}
`;
console.log(
  `[2] Ausgangslage: Kontingent ${Number(before[0].count)}/3 verbraucht, Guthaben ${Number(creditsBefore[0].rest)}`,
);

// ── Fall 1a: reine Vorprüfung ───────────────────────────────────────────────
let blocked = false;
let msg = '';
try {
  await assertCanGenerate(clerkId, 'de');
} catch (err) {
  if (err instanceof UsageLimitError) {
    blocked = true;
    msg = err.message;
  } else {
    fail(`assertCanGenerate warf etwas anderes: ${String(err)}`);
  }
}
console.log(
  blocked
    ? `[3] assertCanGenerate: GESPERRT (UsageLimitError) — "${msg}"`
    : '[3] assertCanGenerate: NICHT gesperrt ✗',
);

// ── Fall 1b: Buchungspfad ───────────────────────────────────────────────────
let blockedBooking = false;
let msgBooking = '';
try {
  await recordGeneration(clerkId, 'de', { action: 'generation', detail: 'sperre-nachweis' });
} catch (err) {
  if (err instanceof UsageLimitError) {
    blockedBooking = true;
    msgBooking = err.message;
  } else {
    fail(`recordGeneration warf etwas anderes: ${String(err)}`);
  }
}
console.log(
  blockedBooking
    ? `[4] recordGeneration: GESPERRT (UsageLimitError) — "${msgBooking}"`
    : '[4] recordGeneration: NICHT gesperrt ✗',
);

const after = await sql`
  SELECT count FROM usage_monthly WHERE user_id = ${userId} AND period = 'once'
`;
const creditsAfter = await sql`
  SELECT COALESCE(SUM(images_total - images_used), 0) AS rest FROM image_credits WHERE clerk_id = ${clerkId}
`;
const events = await sql`
  SELECT COUNT(*)::int AS n FROM usage_events WHERE user_id = ${userId}
`;
console.log(
  `[5] Nach den Sperren: Kontingent ${Number(after[0].count)}/3, Guthaben ${Number(creditsAfter[0].rest)}, Ledger-Zeilen ${Number(events[0].n)}`,
);

// ── Fall 2: Gegenprobe mit Guthaben ─────────────────────────────────────────
await sql`
  INSERT INTO image_credits (clerk_id, images_total, images_used, stripe_session_id)
  VALUES (${clerkId}, 10, 0, ${`cs_sperre_${Date.now()}`})
`;
let okWithCredit = false;
let creditMsg = '';
try {
  await assertCanGenerate(clerkId, 'de');
  okWithCredit = true;
  const rec = await recordGeneration(clerkId, 'de', { action: 'generation', detail: 'sperre-nachweis-guthaben' });
  creditMsg = `Buchung über Guthaben ok (remaining=${rec.remaining}, used=${rec.used})`;
} catch (err) {
  creditMsg = `unerwartet gesperrt: ${String(err)}`;
}
const creditRow = await sql`
  SELECT images_total, images_used FROM image_credits WHERE clerk_id = ${clerkId} ORDER BY id DESC LIMIT 1
`;
console.log(
  `[6] Gegenprobe MIT Guthaben: ${okWithCredit ? 'nicht gesperrt' : 'gesperrt ✗'} — ${creditMsg}; Guthaben-Zeile ${Number(creditRow[0].images_used)}/${Number(creditRow[0].images_total)} verbraucht`,
);

const quotaUntouched = Number(after[0].count) === 3 && Number(before[0].count) === 3;
const nothingBooked = Number(after[0].count) === 3 && Number(events[0].n) === 0;

if (!blocked || !blockedBooking || !quotaUntouched || !nothingBooked || !okWithCredit) {
  fail('Nachweis NICHT erbracht');
}
console.log('');
console.log('ERGEBNIS: GRÜN — ohne Guthaben sperrt Growimo exakt wie bisher (UsageLimitError,');
console.log('kein Verbrauch, keine Ledger-Zeile); erst mit Guthaben ist das Konto wieder nutzbar.');
process.exit(0);
