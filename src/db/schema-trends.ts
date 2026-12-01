// ─────────────────────────────────────────────────────────────────────────────
// Modul 4 (2026-12-01) — DACH-Trend-Sniper: Tabelle `trends`
// ─────────────────────────────────────────────────────────────────────────────
// Eigene Schema-Datei nach derselben Konvention wie `schema-brand-kit.ts` und
// `schema-paket.ts`: `schema.ts` hängt diesen Text an `schemaSQL` an, `initDb()`
// zerlegt das Ergebnis mit dem kommentar-bewussten Splitter (`sql-split.ts`).
//
// SPLITTER-REGEL (Incident 2026-10-20): in SQL-KOMMENTAREN steht hier KEIN
// Semikolon — sonst zerschneidet der Split den Kommentar und die Transaktion
// rollt zurück.
//
// Form: eine Zeile je Anlass. `slug` ist die STABILE Identität der fünf
// Start-Einträge — über ihn legt `ensureStartTrends()` sie beim ersten Lesen
// einmalig an (ON CONFLICT (slug) DO NOTHING, damit nie ein Doppel entsteht) und
// überschreibt dabei NIE eine vom Owner bearbeitete Zeile. Vom Owner neu
// angelegte Trends haben `slug = NULL` (Postgres erlaubt mehrere NULLs in einem
// UNIQUE-Index) und werden ausschließlich über `id` bearbeitet.
//
// Warum die Messfelder Pflicht sind: das Widget darf nur zeigen, was belegt ist.
// `messgroesse` + `herkunft` + `quelle_url` + `abrufdatum` stehen deshalb in
// jeder Zeile, und `peak_belegt` trennt den GEMESSENEN Tag (true) vom aus der
// Wiederkehr ABGELEITETEN (false) — der einzige Wert, den das Dossier für 2027
// hergibt, ist abgeleitet.
// ─────────────────────────────────────────────────────────────────────────────

export const TRENDS_SCHEMA_SQL = `

-- ── Modul 4 (2026-12-01): DACH-Saisonanlässe für das Trend-Widget ───────────
CREATE TABLE IF NOT EXISTS trends (
  id BIGSERIAL PRIMARY KEY,
  slug TEXT UNIQUE,
  anlass TEXT NOT NULL,
  peak_datum DATE NOT NULL,
  peak_belegt BOOLEAN NOT NULL DEFAULT FALSE,
  messgroesse TEXT NOT NULL DEFAULT '',
  herkunft TEXT NOT NULL DEFAULT '',
  quelle_url TEXT NOT NULL DEFAULT '',
  abrufdatum DATE,
  gemessener_peak TEXT NOT NULL DEFAULT '',
  produkt_idee TEXT NOT NULL,
  keywords TEXT NOT NULL DEFAULT '',
  zielgruppe TEXT NOT NULL DEFAULT '',
  hinweis TEXT NOT NULL DEFAULT '',
  aktiv BOOLEAN NOT NULL DEFAULT TRUE,
  sortierung INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_trends_peak
  ON trends (peak_datum, sortierung, id);
`;
