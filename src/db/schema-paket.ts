// ─────────────────────────────────────────────────────────────────────────────
// Modul 2, Nachbesserung (2026-12-02) — Kampagnen-Paket dauerhaft speichern
// ─────────────────────────────────────────────────────────────────────────────
// Eigene Datei nach derselben Konvention wie `schema-brand-kit.ts`: `schema.ts`
// hängt diesen Text an `schemaSQL` an, `initDb()` zerlegt das Ergebnis mit dem
// kommentar-bewussten Splitter (`sql-split.ts`).
//
// SPLITTER-REGEL (Incident 2026-10-20): in SQL-KOMMENTAREN steht hier KEIN
// Semikolon — sonst zerschneidet der Split den Kommentar und die Transaktion
// rollt zurück.
//
// Warum: das Paket-Ergebnis lag bisher NUR im Browser-State — nach einem
// Neuladen war ein bezahltes Paket (2 Einheiten) weg, obwohl es bezahlt war.
//
// Form: eine Zeile JE LAUF, nicht eine Zeile je Nutzer. Ein erneuter Lauf legt
// eine neue Zeile an und überschreibt die vorige nicht — gespeicherte
// Nutzerdaten werden nie gelöscht. Gelesen wird die jüngste Zeile des Nutzers.
//
// `clerk_id` ist die Clerk-ID aus der Sitzung (kein Fremdschlüssel auf
// `users(id)`): das Paket ist damit auch dann speicherbar, wenn noch keine
// `users`-Zeile existiert, und folgt dem Nutzer auf jedes Gerät.
//
// `paket` ist das vollständige Ergebnis-JSON (Etsy-Daten, drei Pins mit ihren
// PNG-Data-URLs, Mockup, Hinweise, Dauer). Gemessen: rund 11,7 MB je Lauf —
// ein JSONB-Schreibvorgang dieser Größe über den Neon-HTTP-Treiber ist belegt
// (15,6 MB in 2,2 s, Demo-DB `growimo_demo`, 2026-12-02).
// ─────────────────────────────────────────────────────────────────────────────

export const PAKET_SCHEMA_SQL = `

-- ── Modul 2 (2026-12-02): Kampagnen-Paket je Lauf und Clerk-Nutzer ──────────
CREATE TABLE IF NOT EXISTS paket_runs (
  id BIGSERIAL PRIMARY KEY,
  clerk_id TEXT NOT NULL,
  produkt_idee TEXT NOT NULL DEFAULT '',
  paket JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_paket_runs_user
  ON paket_runs (clerk_id, created_at DESC, id DESC);
`;
