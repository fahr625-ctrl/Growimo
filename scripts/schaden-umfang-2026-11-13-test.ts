// ─────────────────────────────────────────────────────────────────────────────
// SCHADENSUMFANG 2026-11-13 ab 18:23 UTC — NUR LESEN (read-only).
// Der Prozessname endet auf `-test.ts`, damit der Test-Suite-Prod-Guard in
// src/db/index.ts jede Nicht-SELECT-Anweisung mit exit 1 beendet.
// Ausgabe: Zählungen und Clerk-IDs, KEINE Inhalte.
//
//   bun --env-file=.env run scripts/schaden-umfang-2026-11-13-test.ts
// ─────────────────────────────────────────────────────────────────────────────
import { getDb } from '../src/db/index';

const sql = getDb();
const T0 = '2026-11-13 18:23:00+00';

async function main() {
  const db = await sql`SELECT current_database() AS db, NOW() AS now`;
  console.log(`DB=${db[0].db} NOW=${db[0].now}`);

  // 1) Form der user_id in usage_events (Clerk-ID oder UUID?)
  const shapes = await sql`
    SELECT CASE
             WHEN user_id LIKE 'user_%' THEN 'clerk_id'
             WHEN user_id ~ '^[0-9a-f]{8}-' THEN 'uuid'
             ELSE 'other'
           END AS shape, count(*)::int AS n
    FROM usage_events WHERE created_at >= ${T0}::timestamptz
    GROUP BY 1 ORDER BY 2 DESC`;
  console.log('SHAPES', JSON.stringify(shapes));

  // 2) Verbrauchte Einheiten je Konto im Fenster
  const units = await sql`
    SELECT user_id, count(*)::int AS units,
           min(created_at) AS first_at, max(created_at) AS last_at,
           string_agg(DISTINCT action, ',') AS actions
    FROM usage_events
    WHERE created_at >= ${T0}::timestamptz
    GROUP BY user_id ORDER BY units DESC`;
  console.log('UNITS', JSON.stringify(units));

  // 3) Projekte, die im Fenster entstanden sind (je Konto)
  const projects = await sql`
    SELECT u.clerk_id, count(*)::int AS projects, min(p.created_at) AS first_at, max(p.created_at) AS last_at
    FROM projects p JOIN users u ON u.id = p.user_id
    WHERE p.created_at >= ${T0}::timestamptz
    GROUP BY u.clerk_id ORDER BY projects DESC`;
  console.log('PROJECTS', JSON.stringify(projects));

  // 4) Gespeicherte Inhalte im Fenster (je Konto)
  const contents = await sql`
    SELECT u.clerk_id, count(*)::int AS contents
    FROM generated_content c
    JOIN projects p ON p.id = c.project_id
    JOIN users u ON u.id = p.user_id
    WHERE c.created_at >= ${T0}::timestamptz
    GROUP BY u.clerk_id ORDER BY contents DESC`;
  console.log('CONTENTS', JSON.stringify(contents));

  // 5) Fehlerspur (pseudonymisiert) im Fenster
  const errors = await sql`
    SELECT event, channel, status, error_code, count(*)::int AS n,
           min(created_at) AS first_at, max(created_at) AS last_at
    FROM analytics_events
    WHERE created_at >= ${T0}::timestamptz AND status = 'error'
    GROUP BY event, channel, status, error_code ORDER BY n DESC`;
  console.log('ERRORS', JSON.stringify(errors));

  // 6) Alle Analytics-Zeilen im Fenster (Mengengerüst)
  const evAll = await sql`
    SELECT event, status, count(*)::int AS n
    FROM analytics_events WHERE created_at >= ${T0}::timestamptz
    GROUP BY event, status ORDER BY n DESC`;
  console.log('ANALYTICS_ALL', JSON.stringify(evAll));

  // 7) Konten mit Einheiten im Fenster: Clerk-ID + Projekt-/Inhaltszahlen
  const perUser = await sql`
    WITH w AS (SELECT ${T0}::timestamptz AS t0)
    SELECT e.user_id AS clerk_id,
           count(*)::int AS units,
           min(e.created_at) AS first_unit_at,
           max(e.created_at) AS last_unit_at,
           (SELECT count(*)::int FROM projects p JOIN users u2 ON u2.id = p.user_id
             WHERE u2.clerk_id = e.user_id AND p.created_at >= (SELECT t0 FROM w)) AS projects_in_window,
           (SELECT count(*)::int FROM generated_content c
             JOIN projects p2 ON p2.id = c.project_id
             JOIN users u3 ON u3.id = p2.user_id
             WHERE u3.clerk_id = e.user_id AND c.created_at >= (SELECT t0 FROM w)) AS contents_in_window
    FROM usage_events e, w
    WHERE e.created_at >= w.t0
    GROUP BY e.user_id ORDER BY units DESC`;
  console.log('PER_USER', JSON.stringify(perUser));
}

try {
  await main();
} catch (err) {
  console.error('ABBRUCH', err instanceof Error ? err.message : err);
  process.exit(1);
}
