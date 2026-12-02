-- Growimo — Rekonstruktion Pinterest-Fehlauf 2026-11-11 ~14:53 UTC
-- NUR LESEN. Alle Anweisungen sind SELECTs. Keine Schreib-, Migrations- oder Löschbefehle.
-- Ausführung (read-only, Prod-Neon):
--   bun --env-file=.env run <skript>.ts   mit @neondatabase/serverless, Statements einzeln
--   oder: psql "$DATABASE_URL" -f abfragen.sql
-- Personenbezug: es werden bewusst NUR Längen/Vergleiche ausgegeben (length(clerk_id),
-- clerk_id = <Owner-Konstante> AS bool), nie eine Clerk-ID oder E-Mail im Klartext.

-- ── 0) Zeitbezug / Umfang ────────────────────────────────────────────────────
SELECT now() AS now_utc, current_database() AS db,
       (SELECT count(*) FROM projects)          AS projects_total,
       (SELECT count(*) FROM generated_content) AS content_total;

-- ── 1) Projekt im Zeitfenster 14:40–15:10 UTC ────────────────────────────────
-- Kanal-Liste steht in projects.content_types, Status in projects.status.
SELECT id, status, created_at, updated_at, content_types, title,
       length(product_idea) AS idea_len, product_idea
FROM projects
WHERE created_at BETWEEN '2026-11-11 13:30:00+00' AND '2026-11-11 16:30:00+00'
   OR updated_at BETWEEN '2026-11-11 13:30:00+00' AND '2026-11-11 16:30:00+00'
ORDER BY created_at;

-- Gegenprobe über den Inhalt der Produktbeschreibung
SELECT id, status, created_at, content_types
FROM projects
WHERE product_idea ILIKE '%KI-gestützte%Content%'
   OR product_idea ILIKE '%Marketingplattform%'
ORDER BY created_at;

-- ── 2) Gespeicherte Inhalte des Projekts (wörtlich) ──────────────────────────
SELECT id, content_type, title, length(body) AS body_len, body, metadata, created_at
FROM generated_content
WHERE project_id = '65565afb-9bcd-4de6-b18b-879857a5f773'
ORDER BY created_at;

-- Zweitablage: der Versions-Snapshot im Projekt enthält dieselben Texte.
SELECT jsonb_array_length(COALESCE(versions, '[]'::jsonb)) AS version_snapshots, versions
FROM projects
WHERE id = '65565afb-9bcd-4de6-b18b-879857a5f773';

-- ── 3) Gegenprobe: Länge/Struktur der beiden anderen Kanäle ──────────────────
SELECT content_type, length(body) AS body_len, title,
       length(body) - length(replace(body, E'\n', '')) AS newlines
FROM generated_content
WHERE project_id = '65565afb-9bcd-4de6-b18b-879857a5f773'
ORDER BY content_type;

-- ── 4) Kontingent ────────────────────────────────────────────────────────────
-- 4a) Ist das Konto der Owner (unbegrenzt, ohne Zähler)? (nur Boolean, keine ID)
--     Die beiden Vergleichswerte sind die Konstanten aus src/lib/owner-id.ts
--     (OWNER_CLERK_ID_DEFAULT und LEGACY_OWNER_CLERK_IDS); hier als psql-Variablen
--     übergeben, damit keine Clerk-ID im Klartext in dieser Datei steht:
--       psql "$DATABASE_URL" -v owner_clerk_id="$(...)" -v legacy_owner_clerk_id="$(...)" -f abfragen.sql
SELECT u.clerk_id = :'owner_clerk_id'        AS ist_owner,
       u.clerk_id = :'legacy_owner_clerk_id' AS ist_legacy_owner,
       (SELECT count(*) FROM usage_monthly m WHERE m.user_id = u.id)         AS usage_monthly_rows,
       (SELECT count(*) FROM usage_events e WHERE e.user_id = u.clerk_id)    AS usage_events_rows,
       (SELECT count(*) FROM projects x WHERE x.user_id = u.id)              AS user_projects
FROM projects p JOIN users u ON u.id = p.user_id
WHERE p.id = '65565afb-9bcd-4de6-b18b-879857a5f773';

-- 4b) Zählerstände (usage_monthly.count) dieses Kontos — vor/nach
SELECT period, count, updated_at
FROM usage_monthly
WHERE user_id = (SELECT user_id FROM projects WHERE id = '65565afb-9bcd-4de6-b18b-879857a5f773');

-- 4c) Verbrauchs-Ledger (usage_events) dieses Kontos — enthält KEINE Rückgabe-Spur
SELECT action, detail, period, count_after, limit_value, created_at
FROM usage_events
WHERE user_id = (SELECT u.clerk_id FROM users u JOIN projects p ON p.user_id = u.id
                 WHERE p.id = '65565afb-9bcd-4de6-b18b-879857a5f773')
ORDER BY created_at DESC;

-- 4d) DB-weit: wurde am 10./11./12.11. überhaupt etwas gezählt?
SELECT count(*) AS rows, coalesce(sum(count), 0) AS sum_count
FROM usage_monthly WHERE updated_at::date BETWEEN '2026-11-10' AND '2026-11-12';
SELECT count(*) AS n, min(created_at) AS first_seen, max(created_at) AS last_seen
FROM usage_events WHERE created_at::date BETWEEN '2026-11-10' AND '2026-11-12';

-- ── 5) Fehlerprotokollierung ─────────────────────────────────────────────────
SELECT event, channel, status, duration_ms, error_category, error_code, metadata, created_at
FROM analytics_events
WHERE created_at BETWEEN '2026-11-11 14:40:00+00' AND '2026-11-11 15:10:00+00'
ORDER BY created_at;

SELECT event, channel, status, error_category, error_code, metadata, created_at
FROM analytics_events
WHERE created_at::date = '2026-11-11'
  AND (status = 'error' OR error_code IS NOT NULL)
ORDER BY created_at;

-- Funktioniert der Fehlerkanal grundsätzlich? (DB-weite error-Zeilen)
SELECT count(*) AS n, min(created_at) AS first_seen, max(created_at) AS last_seen
FROM analytics_events WHERE status = 'error';

-- ── 6) Weitere Fälle derselben Absage (nur Anzahl + Zeitraum) ────────────────
SELECT content_type, count(*) AS n, min(created_at) AS first_seen, max(created_at) AS last_seen
FROM generated_content
WHERE body ILIKE '%tut mir leid%'
   OR body ILIKE '%cannot assist%'
   OR body ILIKE '%can''t assist%'
   OR body ILIKE '%nicht weiter bearbeiten%'
GROUP BY content_type ORDER BY n DESC;

-- Absage in den anderen Textablagen (Titel, Metadaten, Versions-Snapshots)
SELECT count(*) AS in_title FROM generated_content WHERE title  ILIKE '%tut mir leid%';
SELECT count(*) AS in_meta  FROM generated_content WHERE metadata::text ILIKE '%tut mir leid%';
SELECT count(*) AS in_versions FROM projects      WHERE versions::text ILIKE '%tut mir leid%';

-- Auffällig kurze Pinterest-Datensätze (Platzhalter/Altbestand?)
SELECT id, project_id, length(body) AS body_len, left(body, 80) AS head, created_at
FROM generated_content
WHERE content_type = 'pinterest_pin' AND length(body) < 200
ORDER BY created_at;
