// ─────────────────────────────────────────────────────────────────────────────
// Bildpaket (Owner-Entscheid 2026-12-02) — gekauftes Generierungs-Guthaben
// ─────────────────────────────────────────────────────────────────────────────
// Eigene Datei nach derselben Konvention wie `schema-paket.ts`/`schema-brand-kit.ts`:
// `schema.ts` hängt diesen Text an `schemaSQL` an, `initDb()` zerlegt das Ergebnis
// mit dem kommentar-bewussten Splitter (`sql-split.ts`).
//
// SPLITTER-REGEL (Incident 2026-10-20): in SQL-KOMMENTAREN steht hier KEIN
// Semikolon — sonst zerschneidet der Split den Kommentar und die Transaktion
// rollt zurück.
//
// Ein Bildpaket ist GUTHABEN, kein Abo: 10 / 30 / 60 zusätzliche Einheiten
// (1 Einheit = 1 Generierung, ein Paket-Lauf = 3 bzw. 2 Einheiten). Verrechnet
// wird zuerst das laufende Kontingent (`usage_monthly`), danach dieses Guthaben —
// Guthaben verfällt nicht und hat keinen Monatsbezug.
//
// Form: eine Zeile JE KAUF (nicht je Nutzer). `images_used` zählt hoch, die
// Zeile wird nie gelöscht (gespeicherte Nutzerdaten werden nicht gelöscht).
//
// `stripe_session_id` ist UNIQUE und der Idempotenz-Schlüssel: Stripe stellt
// `checkout.session.completed` ggf. mehrfach zu. Der Webhook schreibt mit
// ON CONFLICT (stripe_session_id) DO NOTHING — ein zweites Event erzeugt KEIN
// zweites Guthaben.
//
// `clerk_id` ist die Clerk-ID aus der Sitzung (kein Fremdschlüssel auf
// `users(id)`), wie bei `paket_runs`/`usage_monthly`: das Guthaben folgt dem
// Nutzer und ist auch ohne `users`-Zeile buchbar.
// ─────────────────────────────────────────────────────────────────────────────

export const BILDPAKET_SCHEMA_SQL = `

-- ── Bildpaket (2026-12-02): gekauftes Guthaben je Stripe-Checkout ───────────
CREATE TABLE IF NOT EXISTS image_credits (
  id SERIAL PRIMARY KEY,
  clerk_id TEXT NOT NULL,
  images_total INTEGER NOT NULL CHECK (images_total > 0),
  images_used INTEGER NOT NULL DEFAULT 0 CHECK (images_used >= 0),
  stripe_session_id TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_image_credits_user
  ON image_credits (clerk_id, created_at ASC, id ASC);
`;
