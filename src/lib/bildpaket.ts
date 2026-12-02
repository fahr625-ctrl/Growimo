// ─────────────────────────────────────────────────────────────────────────────
// Bildpaket — die eine Quelle für Schlüssel, Bildzahl und Preis (Owner 02.12.)
// ─────────────────────────────────────────────────────────────────────────────
// Reines Modul (kein DB-, kein Node-Import): wird von der Oberfläche
// (`/app/billing`), vom Checkout-ServerFn und vom Webhook gelesen. Die Preise
// selbst kommen IMMER aus Stripe (per `lookup_key`); hier stehen nur die
// Zuordnung Schlüssel → Bildzahl und der ANZEIGE-Preis, der mit dem
// Stripe-Preis übereinstimmen muss (590 / 1690 / 3190 Cent, EUR, einmalig).
//
// Ein Bildpaket ist Guthaben, kein Abo: 10 / 30 / 60 Einheiten, 1 Einheit =
// 1 Generierung (ein Paket-Lauf = 3 ohne Foto bzw. 2 mit Foto). Kein Ablauf.
// ─────────────────────────────────────────────────────────────────────────────

/** Präfix, an dem der Webhook ein Bildpaket erkennt (`bildpaket_10` …). */
export const BILDPAKET_LOOKUP_PREFIX = 'bildpaket_';

export interface Bildpaket {
  /** Stripe-`lookup_key` des Einmal-Preises. */
  lookupKey: string;
  /** Bilder (= Einheiten) des Pakets. */
  bilder: number;
  /** Anzeige-Preis in Cent (muss dem Stripe-Preis entsprechen). */
  preisCent: number;
}

/** Die drei verkaufbaren Pakete — Reihenfolge = Anzeige-Reihenfolge. */
export const BILDPAKETE: readonly Bildpaket[] = Object.freeze([
  { lookupKey: 'bildpaket_10', bilder: 10, preisCent: 590 },
  { lookupKey: 'bildpaket_30', bilder: 30, preisCent: 1690 },
  { lookupKey: 'bildpaket_60', bilder: 60, preisCent: 3190 },
]);

const BY_KEY: ReadonlyMap<string, Bildpaket> = new Map(
  BILDPAKETE.map((p) => [p.lookupKey, p]),
);

/** Beginnt der Schlüssel mit `bildpaket_`? (die Webhook-Vorbedingung) */
export function istBildpaketLookupKey(lookupKey: string | null | undefined): boolean {
  return typeof lookupKey === 'string' && lookupKey.startsWith(BILDPAKET_LOOKUP_PREFIX);
}

/** Bekanntes Paket zum Schlüssel oder null (kein Raten einer Bildzahl). */
export function bildpaketFuerLookupKey(
  lookupKey: string | null | undefined,
): Bildpaket | null {
  if (!lookupKey) return null;
  return BY_KEY.get(lookupKey) ?? null;
}

/** Bildzahl eines Schlüssels oder null, wenn das Paket unbekannt ist. */
export function bilderFuerLookupKey(lookupKey: string | null | undefined): number | null {
  return bildpaketFuerLookupKey(lookupKey)?.bilder ?? null;
}

/** Verkaufbare Schlüssel (Freigabeliste des Checkouts). */
export const BILDPAKET_LOOKUP_KEYS: readonly string[] = Object.freeze(
  BILDPAKETE.map((p) => p.lookupKey),
);
