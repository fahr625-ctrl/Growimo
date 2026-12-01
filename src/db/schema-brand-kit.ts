// ─────────────────────────────────────────────────────────────────────────────
// Modul 1 (2026-12-01) — Brand Kit in der Datenbank
// ─────────────────────────────────────────────────────────────────────────────
// Eigene Datei statt Anhang an `schema.ts`, damit der Kern-Schematext nicht
// weiter aufbläht. `schema.ts` hängt diesen Text an `schemaSQL` an, `initDb()`
// zerlegt das Ergebnis mit demselben kommentar-bewussten Splitter.
//
// SPLITTER-REGEL (Incident 2026-10-20): in SQL-KOMMENTAREN steht hier KEIN
// Semikolon — sonst zerschneidet der Split den Kommentar und die Transaktion
// rollt zurück.
//
// Schlüssel ist die Clerk-ID: eine Zeile je Clerk-Nutzer. Bewusst KEIN
// Fremdschlüssel auf `users(id)` — das Brand Kit ist auch dann speicherbar,
// wenn für den Nutzer noch keine `users`-Zeile angelegt wurde, und es folgt
// dem Nutzer damit auf jedes Gerät (die Clerk-ID ist geräteunabhängig).
//
// `font_style` / `tonality` sind die strukturierten Felder aus Modul 1.
// `brand_colors` (Freitext) und `font_id` (Pin-Schrift) bleiben erhalten, weil
// Alt-Profile sie tragen und der Pin-Renderer sie weiter liest.
// ─────────────────────────────────────────────────────────────────────────────

export const BRAND_KIT_SCHEMA_SQL = `

-- ── Modul 1 (2026-12-01): Brand Kit je Clerk-Nutzer ─────────────────────────
CREATE TABLE IF NOT EXISTS brand_kits (
  clerk_id TEXT PRIMARY KEY,
  brand_name TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  tagline TEXT NOT NULL DEFAULT '',
  tone TEXT NOT NULL DEFAULT '',
  target_audience TEXT NOT NULL DEFAULT '',
  unique_selling_point TEXT NOT NULL DEFAULT '',
  offerings TEXT NOT NULL DEFAULT '',
  main_goal TEXT NOT NULL DEFAULT '',
  status_challenge TEXT NOT NULL DEFAULT '',
  brand_colors TEXT NOT NULL DEFAULT '',
  competitors TEXT NOT NULL DEFAULT '',
  products JSONB NOT NULL DEFAULT '[]',
  avoid_topics TEXT NOT NULL DEFAULT '',
  never_claim TEXT NOT NULL DEFAULT '',
  brand_voice TEXT NOT NULL DEFAULT '',
  logo TEXT NOT NULL DEFAULT '',
  font_id TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  primary_color TEXT,
  secondary_color TEXT,
  font_style TEXT NOT NULL DEFAULT 'modern'
    CHECK (font_style IN ('modern', 'elegant', 'verspielt')),
  tonality TEXT NOT NULL DEFAULT 'du'
    CHECK (tonality IN ('du', 'sie')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
`;
