// ─────────────────────────────────────────────────────────────────────────────
// Foto-zu-Pin-Verwandler ohne Anmeldung (Owner-Auftrag 2026-12-03)
// ─────────────────────────────────────────────────────────────────────────────
// Eine Zeile = EIN erzeugter Gratis-Pin. Sie trägt alles, was für die drei
// Pflichten des Auftrags gebraucht wird:
//   · Missbrauchsschutz: `ip_hash` + `cookie_hash` (nur SHA-256, nie die IP im
//     Klartext) — ein Treffer zählt nur, wenn BEIDE zusammenpassen (7 Tage).
//   · Tageslimit: `created_at` zählt die Pins des laufenden Tages über alle
//     Besucher (Kill-Switch, Env-Variable).
//   · Übergabe ins Paket-Tool: `token` (zufällig, einmalig), `produkt_name` und
//     `foto_data` (verkleinertes JPEG als Base64).
//   · 24-Stunden-Löschung: `expires_at`; jeder Aufruf räumt abgelaufene Zeilen
//     weg (kein Dauerarchiv, keine Galerie).
// `pin_data` hält das fertige PNG, damit die Startseite das Bild über eine
// eigene Adresse laden kann statt es als Data-URL durch das JSON zu schieben.
// Kein Semikolon in den Kommentaren (der Schema-Splitter trennt an `;`).
// ─────────────────────────────────────────────────────────────────────────────

export const FOTO_PIN_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS foto_pins (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  token TEXT NOT NULL UNIQUE,
  ip_hash TEXT NOT NULL,
  cookie_hash TEXT NOT NULL,
  produkt_name TEXT NOT NULL,
  headline TEXT NOT NULL,
  unterzeile TEXT,
  design TEXT NOT NULL,
  foto_mime TEXT NOT NULL,
  foto_data TEXT NOT NULL,
  pin_data TEXT NOT NULL,
  etsy_tags TEXT,
  etsy_beschreibung TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE foto_pins ADD COLUMN IF NOT EXISTS etsy_tags TEXT;
ALTER TABLE foto_pins ADD COLUMN IF NOT EXISTS etsy_beschreibung TEXT;
-- Freigabe-Status für die Admin-Ansicht (Owner-Auftrag 2026-12-24): Zeitpunkt
-- des ersten erfolgreichen Abrufs der gesperrten Inhalte (loadFotoPinFreigabe).
-- NULL = nur Vorschau. Keine Einheit, kein Modellaufruf, kein neues Datum.
ALTER TABLE foto_pins ADD COLUMN IF NOT EXISTS freigegeben_am TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_foto_pins_limit
  ON foto_pins(ip_hash, cookie_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_foto_pins_created
  ON foto_pins(created_at DESC);
`;
