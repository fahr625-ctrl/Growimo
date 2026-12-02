/**
 * Kontingent-Umstellung 2026-10-22 — DB-Harness für das SYNTHETISCHE Testkonto.
 *
 * Modi (argv[2]):
 *   state        (default) nur lesen: users/subscriptions/usage_monthly/usage_events/projects
 *   reset-free   Free + Zähler 0: usage_monthly-Zeilen des Testkontos löschen,
 *                synthetische subscriptions-Zeilen des Testkontos löschen
 *   set-pro      Pro-Subscription einfügen (plan_tier 'pro', status 'active'),
 *                genau wie der Stripe-Webhook es täte (stripe-IDs NULL)
 *   cancel       aktive Pro-Zeile auf status 'cancelled' setzen (Webhook-Semantik)
 *   cleanup      wie reset-free + synthetische usage_events-Zeilen dieses Kontos
 *                (nur ab CUTOFF) löschen
 *
 * ABSICHERUNGEN (fail-closed):
 *  - Ziel-Clerk-ID hart im Skript; jede andere ID → RC 1.
 *  - Owner-ID immer gesperrt (RC 1).
 *  - Schreibmodi nur mit --apply (sonst Trockenlauf).
 *
 * Run: cd /home/team/shared/site && bun --env-file=.env run scripts/_kontingent-2026-10-22/state.ts <mode> [--apply] [--cutoff=<ISO>]
 */
import { getDb } from '../../src/db/index';

const TEST_CLERK_ID = 'user_3KbZIeGa0b1MWX0NvZrUCXRcgA8';
const FORBIDDEN = new Set(['user_3KQScMnVPi30zj12OTNSJluvNvK']);

const sql = getDb();
const mode = (process.argv[2] ?? 'state').toLowerCase();
const apply = process.argv.includes('--apply');
const cutoffArg = process.argv.find((a) => a.startsWith('--cutoff='));
const cutoff = cutoffArg ? cutoffArg.slice('--cutoff='.length) : null;

function die(msg: string): never {
  console.error(`REFUSED: ${msg}`);
  process.exit(1);
}
if (FORBIDDEN.has(TEST_CLERK_ID)) die('Owner-ID als Ziel — nie.');
if (!['state', 'reset-free', 'set-pro', 'cancel', 'cleanup', 'set-used'].includes(mode)) die(`unbekannter Modus ${mode}`);
if (mode === 'cleanup' && !cutoff) die('cleanup braucht --cutoff=<ISO> (nur Zeilen dieses Laufs löschen)');

// ── Konto auflösen ────────────────────────────────────────────────────────────
const users: any = await sql`
  SELECT id, clerk_id, email, name, created_at FROM users WHERE clerk_id = ${TEST_CLERK_ID} LIMIT 1
`;
if (!users.length) die(`Testkonto ${TEST_CLERK_ID} nicht in users gefunden`);
const uid = users[0].id;

async function dump(label: string) {
  const user: any = await sql`
    SELECT id, clerk_id, email, created_at FROM users WHERE id = ${uid}
  `;
  const subs: any = await sql`
    SELECT id, plan_tier, status, stripe_customer_id, stripe_subscription_id,
           current_period_end, cancel_at_period_end, created_at, updated_at
    FROM subscriptions WHERE user_id = ${uid} ORDER BY created_at
  `;
  const usage: any = await sql`
    SELECT period, count, updated_at FROM usage_monthly WHERE user_id = ${uid} ORDER BY period
  `;
  const events: any = await sql`
    SELECT id, action, detail, period, count_after, limit_value, created_at
    FROM usage_events WHERE user_id = ${TEST_CLERK_ID} ORDER BY created_at DESC LIMIT 12
  `;
  const evCount: any = await sql`
    SELECT count(*)::int AS n FROM usage_events WHERE user_id = ${TEST_CLERK_ID}
  `;
  const proj: any = await sql`
    SELECT count(*)::int AS n FROM projects WHERE user_id = ${uid}
  `;
  const planTier = subs.some((s: any) => s.status === 'active' && s.plan_tier === 'pro') ? 'pro' : 'free';
  const limit = planTier === 'pro' ? 200 : 3;
  const period = planTier === 'pro'
    ? `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`
    : 'once';
  const used = usage.filter((u: any) => u.period === period).reduce((a: number, u: any) => a + Number(u.count), 0);
  const out = {
    label,
    at: new Date().toISOString(),
    clerkId: TEST_CLERK_ID,
    userId: uid,
    user: user[0] ?? null,
    planTier,
    limit,
    period,
    used,
    remaining: Math.max(limit - used, 0),
    usageMonthly: usage,
    subscriptions: subs,
    usageEventsTotal: evCount[0]?.n ?? 0,
    usageEventsRecent: events,
    projectsTotal: proj[0]?.n ?? 0,
  };
  console.log(JSON.stringify(out, null, 2));
}

// ── Modi ──────────────────────────────────────────────────────────────────────
if (mode === 'state') {
  await dump('state');
} else if (mode === 'reset-free') {
  if (!apply) {
    console.log(JSON.stringify({ mode, dryRun: true, wouldDelete: { usage_monthly: 'alle Zeilen dieses Kontos', subscriptions: 'alle Zeilen dieses Kontos' }, uid }, null, 2));
    await dump('vorher-trockenlauf');
  } else {
    const delUsage: any = await sql`DELETE FROM usage_monthly WHERE user_id = ${uid} RETURNING period, count`;
    const delSubs: any = await sql`DELETE FROM subscriptions WHERE user_id = ${uid} RETURNING id, plan_tier, status`;
    console.log(JSON.stringify({ mode, applied: true, deleted: { usage_monthly: delUsage, subscriptions: delSubs } }, null, 2));
    await dump('nachher');
  }
} else if (mode === 'set-pro') {
  const end = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
  if (!apply) {
    console.log(JSON.stringify({ mode, dryRun: true, wouldInsert: { plan_tier: 'pro', status: 'active', current_period_end: end } }, null, 2));
  } else {
    const ins: any = await sql`
      INSERT INTO subscriptions (user_id, stripe_customer_id, stripe_subscription_id, plan_tier, status, current_period_end)
      VALUES (${uid}, NULL, NULL, 'pro', 'active', ${end}::timestamptz)
      RETURNING id, plan_tier, status, current_period_end, created_at
    `;
    console.log(JSON.stringify({ mode, applied: true, inserted: ins }, null, 2));
    await dump('nachher');
  }
} else if (mode === 'cancel') {
  if (!apply) {
    const would: any = await sql`
      SELECT id, plan_tier, status FROM subscriptions WHERE user_id = ${uid} AND status = 'active'
    `;
    console.log(JSON.stringify({ mode, dryRun: true, wouldCancel: would }, null, 2));
  } else {
    const upd: any = await sql`
      UPDATE subscriptions SET status = 'cancelled', updated_at = NOW()
      WHERE user_id = ${uid} AND status = 'active'
      RETURNING id, plan_tier, status
    `;
    console.log(JSON.stringify({ mode, applied: true, cancelled: upd }, null, 2));
    await dump('nachher');
  }
} else if (mode === 'set-used') {
  // Zähler des Free-Kontingents ('once') exakt auf N setzen — für Tests, die
  // einen bestimmten Verbrauch voraussetzen (z. B. 3/3 = erschöpft), ohne dafür
  // echte Generierungen zu verbrennen.
  const arg = process.argv.find((a) => a.startsWith('--count='));
  if (!arg) die('set-used braucht --count=<n>');
  const n = Number(arg.slice('--count='.length));
  if (!Number.isInteger(n) || n < 0 || n > 200) die(`ungültiger count ${arg}`);
  if (!apply) {
    console.log(JSON.stringify({ mode, dryRun: true, wouldSet: { period: 'once', count: n } }, null, 2));
  } else {
    await sql`DELETE FROM usage_monthly WHERE user_id = ${uid} AND period = 'once'`;
    if (n > 0) {
      await sql`
        INSERT INTO usage_monthly (user_id, period, count)
        VALUES (${uid}, 'once', ${n})
      `;
    }
    console.log(JSON.stringify({ mode, applied: true, set: { period: 'once', count: n } }, null, 2));
    await dump('nachher');
  }
} else if (mode === 'cleanup') {
  if (!apply) {
    console.log(JSON.stringify({ mode, dryRun: true, cutoff }, null, 2));
  } else {
    const delUsage: any = await sql`DELETE FROM usage_monthly WHERE user_id = ${uid} RETURNING period, count`;
    const delSubs: any = await sql`DELETE FROM subscriptions WHERE user_id = ${uid} RETURNING id, plan_tier, status`;
    const delEvents: any = await sql`
      DELETE FROM usage_events WHERE user_id = ${TEST_CLERK_ID} AND created_at >= ${cutoff}::timestamptz
      RETURNING id, action, period, count_after, created_at
    `;
    console.log(JSON.stringify({
      mode, applied: true, cutoff,
      deleted: { usage_monthly: delUsage, subscriptions: delSubs, usage_events: delEvents },
    }, null, 2));
    await dump('nachher');
  }
}
process.exit(0);
