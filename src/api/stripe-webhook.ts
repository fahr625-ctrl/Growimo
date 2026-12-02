// ── Phase 8.3 Stripe-Webhook (Zahlungs-Events → subscriptions-Tabelle) ────────
// Owner-Entscheidung 2026-09-12 (verbindlich): Pro = 19 €/Monat (200
// Generierungen) · Jahresplan 190 € · Beta-Rabatt 50 % lebenslang NUR für
// vor-Public-Launch registrierte Beta-Nutzer · kein „unbegrenzt"-Tarif.
//
// Der Webhook ist der einzige Schreibpfad, der Zahlungsstatus in die
// subscriptions-Tabelle überträgt; der Usage-Guard (src/lib/usage-guard.ts →
// qGetPlanTier) liest exakt diese Tabelle und schaltet damit Free-5/Pro-200
// frei. Fail-closed: ohne STRIPE_WEBHOOK_SECRET wird JEDE Anfrage mit 500
// abgelehnt (Stripe retried) — nie ein stilles Ignorieren.
//
// Verarbeitete Events:
//   checkout.session.completed        → DE-Gate (Rechnungsland) + Subscription
//                                       aktivieren (paid) + Customer
//                                       (Land ≠ 'DE'/fehlend → cancel + volle
//                                       Erstattung, Status 'expired'; 2026-10-26)
//   invoice.paid                      → current_period_end verlängern
//   customer.subscription.updated     → Status-Sync (active/cancelled/expired)
//                                       + Kündigungszustand (P2: cancel_at_period_end/cancel_at)
//   customer.subscription.deleted     → Status 'expired' (+ Kündigungszustand zurücksetzen)
//   refund-bezogene Events            → bewusst 200-OHNE DB-Wirkung (siehe unten)
//   alles andere                      → 200-ignorieren (Stripe-Semantik)
// Fehler (DB/Netz)                    → 500 → Stripe liefert das Event erneut.
//
// P2 Statusabbildung (2026-10-07, Owner-Auftrag): Der REFUND-Status wird
// bewusst NICHT über Events in die DB gespiegelt, sondern beim Rechnungs-Read
// live aus Stripe gelesen (`invoice.amount_refunded` → InvoiceSummary.refunded).
// Begründung: Rechnungen liegen in Growimo nicht in der DB (kein invoices-
// Tabelle) — die DB hat gar keinen Ort für einen Refund-Status, und eine
// eigene Spiegel-Tabelle wäre eine zweite Wahrheit, die bei fehlender
// Event-Zustellung still falsch bliebe. Stripe ist die Autorität.
import {
  qGetClerkIdByStripeCustomer,
  qGetSubscriptionByStripeId,
  qInsertImageCredit,
  qUpsertSubscription,
} from "../db/queries";
import { periodEndOfSubscription, subscriptionCancelState } from "../stripe/invoices";
import { planTierForLookupKey } from "../stripe/plan-tier";
import {
  bilderFuerLookupKey,
  istBildpaketLookupKey,
} from "../lib/bildpaket";
import {
  billingCountryFromSession,
  customerEmailFromSession,
  enforceDeBillingPolicy,
  evaluateBillingCountryPolicy,
  paymentIntentIdFromSession,
  productionDeGateDeps,
  syncCustomerInvoiceEmail,
  type DeGateDeps,
} from "../stripe/de-billing";

export const STRIPE_WEBHOOK_PATH = "/api/stripe-webhook";

/** Strikte Lookup-Keys (Preise kommen AUS Stripe via lookup_key — nichts im Code erfunden). */
export const PRO_MONTHLY_LOOKUP_KEY = "pro_monthly";
export const PRO_YEARLY_LOOKUP_KEY = "pro_yearly";

/** Promo-Code für den Beta-50 %-Rabatt (konfigurierbar per Env; kein Secret). */
export const BETA_PROMO_CODE = "BETA50";

// ── Tarif-Zuordnung (fail-closed) ────────────────────────────────────────────
// Die Funktion lebt jetzt in `src/stripe/plan-tier.ts` (eine Quelle für Webhook
// und Tests). Hier nur re-exportiert, damit bestehende Importe
// (`stripe-webhook-test.ts`) unverändert weiterlaufen.
// VERHALTEN GEÄNDERT: ein UNBEKANNTER lookup_key wirft jetzt
// `UnknownPriceLookupKeyError` statt still `'free'` zu liefern (fail-closed).
export {
  planTierForLookupKey,
  UnknownPriceLookupKeyError,
} from "../stripe/plan-tier";

/**
 * Werte, die in `subscriptions.plan_tier` stehen dürfen (DB-CHECK: free|pro).
 * Bewusst HIER definiert und nicht in `plan-tier.ts`: dort gibt es keinen
 * Free-Wert, damit kein Preis je auf 'free' abgebildet werden kann.
 */
export type PlanTier = "free" | "pro";

/**
 * Stripe-Subscription-Status → DB-Status (CHECK: active/cancelled/expired).
 * 'active'/'trialing' → active; 'canceled' → cancelled (Zugriff bis Periodenende);
 * alles andere (past_due/unpaid/incomplete/…) → expired (fail-closed: kein Zugriff).
 */
export function mapSubscriptionStatus(
  status: string | null | undefined,
): "active" | "cancelled" | "expired" {
  if (status === "active" || status === "trialing") return "active";
  if (status === "canceled") return "cancelled";
  return "expired";
}

/** Abhängigkeiten, die Tests ersetzen können (kein echtes Stripe-Netz nötig). */
export interface StripeWebhookDeps {
  /**
   * Lädt eine Subscription (für checkout.session.completed, wo das Event die
   * period_end nicht enthält). Produktion: strikte API-Calls; Tests: Fixture.
   */
  retrieveSubscription?: (subscriptionId: string) => Promise<{
    current_period_end?: number | null;
    items?: {
      data?: Array<
        | {
            current_period_end?: number | null;
            price?: { lookup_key?: string | null } | null;
          }
        | null
        | undefined
      >;
    };
  }>;
  /**
   * DE-Launch-Gate (2026-10-26): Cancel + vollständige Erstattung, wenn das
   * Rechnungsland nicht 'DE' ist. Default: productionDeGateDeps() (echte
   * Stripe-Writes mit Idempotency-Keys); Tests: Recorder-Fakes.
   */
  deGate?: DeGateDeps;
  /**
   * Rechnungsmail-Sicherheit: Kunden-E-Mail (`customer.email`) setzen.
   * Best effort (Fehler werden geloggt, nie 500). Default: echter Stripe-Call.
   */
  setInvoiceEmail?: (
    customerId: string,
    email: string,
    idempotencyKey: string,
  ) => Promise<void>;
  /**
   * Bildpaket (Owner-Entscheid 2026-12-02): die Positionen einer bezahlten
   * Checkout-Session — daraus kommt der Preis-`lookup_key` des Einmalkaufs.
   * Produktion: echter Stripe-Call (`sessions.listLineItems`, `price` expandiert);
   * Tests: Fixture. Fehlt die Funktion im Test, gilt der im ServerFn gesetzte
   * `metadata.bildpaketLookupKey` als Rückfall.
   */
  retrieveCheckoutLineItems?: (sessionId: string) => Promise<{
    lookupKeys: (string | null | undefined)[];
  }>;
}

/**
 * Subscription-ID einer RECHNUNG.
 *
 * API-Version 2026-08-26.dahlia (Live-Stand des Testkontos, per echtem
 * Event-Payload verifiziert): das frühere Top-Level-Feld `invoice.subscription`
 * existiert NICHT mehr — die Verknüpfung steht unter
 * `invoice.parent.subscription_details.subscription`. Reihenfolge:
 * neuer Pfad zuerst, alter Pfad als Rückwärtskompatibilität.
 */
export function invoiceSubscriptionId(invoice: Record<string, unknown>): string | null {
  const parent = invoice.parent as
    | { subscription_details?: { subscription?: unknown } | null }
    | null
    | undefined;
  return (
    subscriptionIdOf(parent?.subscription_details?.subscription) ??
    subscriptionIdOf(invoice.subscription)
  );
}

/** Rechnungsposten 0 (typsicher genug für beide API-Formen). */
function firstInvoiceLine(
  invoice: Record<string, unknown>,
): Record<string, unknown> | null {
  const lines = invoice.lines as { data?: unknown[] } | null | undefined;
  const first = Array.isArray(lines?.data) ? lines.data[0] : null;
  return first && typeof first === 'object' ? (first as Record<string, unknown>) : null;
}

/**
 * Endzeitpunkt der Abrechnungsperiode aus einer Rechnung (Unix-Sekunden).
 *
 * dahlia liefert am Posten `period.end` — das ist die Verlängerung der
 * Subscription-Periode (verifiziert am echten Event: `lines[0].period.end`
 * = 1792147764 = `items[0].current_period_end` der Subscription, während
 * `invoice.period_end` beim Erstkauf 1789555764 = Periodenbeginn war).
 * Deshalb: Posten-Periodenende zuerst, `invoice.period_end` als Fallback.
 */
export function invoicePeriodEnd(invoice: Record<string, unknown>): number | null {
  const line = firstInvoiceLine(invoice);
  const lineEnd = (line?.period as { end?: unknown } | null | undefined)?.end;
  if (typeof lineEnd === 'number') return lineEnd;
  return typeof invoice.period_end === 'number' ? invoice.period_end : null;
}

/**
 * lookup_key des Rechnungspreises — NUR in der alten API-Form vorhanden
 * (`lines[].price.lookup_key`). In dahlia ist `line.price` entfallen
 * (`lines[].pricing.price_details.price` trägt nur noch die price-ID, ohne
 * lookup_key) → dann `null`, und der bestehende DB-Tarif bleibt maßgeblich
 * (fail-closed: nie aus einer unlesbaren ID einen Tarif erfinden).
 */
export function invoicePriceLookupKey(invoice: Record<string, unknown>): string | null {
  const line = firstInvoiceLine(invoice);
  const legacy = line?.price as { lookup_key?: string | null } | null | undefined;
  return legacy?.lookup_key ?? null;
}

function subscriptionIdOf(id: unknown): string | null {
  if (!id) return null;
  // Stripe-Event-Objekte liefern die Subscription-ID entweder als String
  // (checkout.session.subscription, invoice.subscription) oder als Objekt
  // mit `id` (customer.subscription.* → sub.id). Unknown-narrowing statt Cast:
  // nur String-/Objekt-Fälle mit echtem `id`-Feld akzeptieren.
  if (typeof id === "string") return id || null;
  if (typeof id === "object" && id !== null) {
    const inner = (id as { id?: unknown }).id;
    return typeof inner === "string" && inner.length > 0 ? inner : null;
  }
  return null;
}

// ── Bildpaket (Owner-Entscheid 2026-12-02) ───────────────────────────────────
// Einmalkauf von Generierungs-Guthaben (10 / 30 / 60 Bilder). Der Pfad ist vom
// Abo-Pfad vollständig getrennt: `mode === 'payment'` schreibt NIE in
// `subscriptions`, und ein Abo-Event schreibt NIE in `image_credits`.
//
// Idempotenz ist hier die eigentliche Gefahr: Stripe stellt
// `checkout.session.completed` ggf. mehrfach zu. Gutgeschrieben wird mit
// `stripe_session_id` als UNIQUE-Schlüssel (ON CONFLICT DO NOTHING) — ein
// zweites Event erzeugt KEIN zweites Guthaben.

/** Bezahlt, aber Bildzahl nicht bestimmbar → 500 (Stripe wiederholt, nichts wird geraten). */
export class UnresolvableImagePackError extends Error {
  constructor(
    readonly detail: { sessionId: string; lookupKey?: string | null; eventId?: string },
  ) {
    super(
      `UNRESOLVABLE_IMAGE_PACK session=${detail.sessionId} key=${detail.lookupKey ?? "?"} event=${detail.eventId ?? "?"}`,
    );
    this.name = "UnresolvableImagePackError";
  }
}

/**
 * Guthaben für eine bezahlte Einmalkauf-Session gutschreiben.
 *
 * Reihenfolge (fail-closed):
 *   1. `payment_status !== 'paid'` → ignorieren (kein Guthaben für unbezahlt).
 *   2. Preis-`lookup_key` aus den Session-Positionen (Stripe ist die Autorität);
 *      ohne lesbare Positionen der im ServerFn gesetzte
 *      `metadata.bildpaketLookupKey` (NICHT aus dem Request-Body).
 *   3. Kein `bildpaket_`-Schlüssel → ignorieren, nichts gutschreiben.
 *   4. Schlüssel mit `bildpaket_`, aber unbekannter Bildzahl → Wurf (kein Raten).
 *   5. Nicht-DE-Rechnung (DE-Launch-Gate wie beim Abo) → volle Erstattung, KEIN
 *      Guthaben.
 *   6. Gutschrift idempotent über die Session-ID.
 */
export async function handleImagePackPurchase(
  event: { id?: string; type: string; data: { object: Record<string, unknown> } },
  session: Record<string, unknown>,
  deps: StripeWebhookDeps = {},
): Promise<void> {
  // 1. Nur bezahlte Einmalkäufe.
  if (session.payment_status !== "paid") return;

  const sessionId = typeof session.id === "string" ? session.id : "";
  if (!sessionId) {
    throw new Error("checkout.session.completed (payment) ohne session.id");
  }

  // 2. Preis-Schlüssel ermitteln (Positionen zuerst, dann Metadaten-Rückfall).
  const positionen = deps.retrieveCheckoutLineItems
    ? await deps.retrieveCheckoutLineItems(sessionId)
    : await retrieveCheckoutLineItemsForEvent(sessionId);
  const lookupKeys = positionen.lookupKeys.filter(
    (k): k is string => typeof k === "string" && k.length > 0,
  );
  let lookupKey = lookupKeys.find((k) => istBildpaketLookupKey(k)) ?? null;
  if (!lookupKey && lookupKeys.length === 0) {
    const meta = session.metadata as Record<string, unknown> | null | undefined;
    const ausMeta = typeof meta?.bildpaketLookupKey === "string" ? meta.bildpaketLookupKey : null;
    if (ausMeta && istBildpaketLookupKey(ausMeta)) lookupKey = ausMeta;
  }
  // 3. Einmalkauf ohne Bildpaket-Preis → ignorieren (kein Guthaben).
  if (!lookupKey) return;

  // 4. Bildzahl exakt aus der Zuordnung — nie raten.
  const bilder = bilderFuerLookupKey(lookupKey);
  if (bilder == null) {
    throw new UnresolvableImagePackError({
      sessionId,
      lookupKey,
      eventId: event.id,
    });
  }

  // 5. Nutzer zuordnen — derselbe Weg wie beim Abo (client_reference_id /
  //    metadata.userId, danach die instanzneutrale Stripe-Kunden-Zuordnung).
  const customerId =
    typeof session.customer === "string"
      ? session.customer
      : (session.customer as { id?: string } | null)?.id ?? null;
  const ausSession =
    (typeof session.client_reference_id === "string" ? session.client_reference_id : null) ||
    (typeof session.metadata === "object" && session.metadata
      ? String((session.metadata as Record<string, unknown>).userId ?? "")
      : "") ||
    null;
  const clerkIdByCustomer = customerId
    ? await qGetClerkIdByStripeCustomer(customerId)
    : null;
  const clerkUserId = clerkIdByCustomer ?? ausSession;
  if (!clerkUserId) {
    // Bezahlt, aber keinem Konto zuordenbar → laut scheitern (500, Stripe
    // wiederholt), statt still Guthaben zu verlieren.
    throw new Error(`Bildpaket-Kauf ${sessionId} ist keinem Nutzer zuordenbar`);
  }

  // 6. DE-Launch-Gate (Owner 2026-10-26), identisch zum Abo: Rechnungsland
  //    ≠ DE oder fehlt → volle Erstattung, KEIN Guthaben. Ein Einmalkauf hat
  //    kein Abo zu kündigen, deshalb nur die Erstattung.
  const billingPolicy = evaluateBillingCountryPolicy(
    billingCountryFromSession(session),
  );
  if (!billingPolicy.allowed) {
    const paymentIntentId = paymentIntentIdFromSession(session);
    if (!paymentIntentId) {
      throw new Error(
        `Bildpaket-Kauf ${sessionId}: Rechnungsland ${billingPolicy.reason} und keine PaymentIntent-ID zum Erstatten`,
      );
    }
    const gate = deps.deGate ?? productionDeGateDeps();
    await gate.refundPaymentIntent(
      paymentIntentId,
      `bildpaket-degate:${event.id ?? sessionId}`,
    );
    console.error(
      `[stripe-webhook] Bildpaket DE-Gate (${billingPolicy.reason}): ${sessionId} erstattet, kein Guthaben.`,
    );
    return;
  }

  // 7. Gutschrift — idempotent über stripe_session_id.
  const neu = await qInsertImageCredit(clerkUserId, bilder, sessionId);
  if (!neu) {
    console.log(
      `[stripe-webhook] Bildpaket ${lookupKey} für Session ${sessionId} war bereits gutgeschrieben — kein zweites Guthaben.`,
    );
    return;
  }
  console.log(
    `[stripe-webhook] Bildpaket gutgeschrieben: ${bilder} Bilder (${lookupKey}), Session ${sessionId}.`,
  );
}

/** Produktions-Retrieve: Positionen einer Checkout-Session inkl. Preis-Schlüssel. */
async function retrieveCheckoutLineItemsForEvent(
  sessionId: string,
): Promise<{ lookupKeys: (string | null | undefined)[] }> {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    throw new Error("Stripe is not configured. Set STRIPE_SECRET_KEY to enable payments.");
  }
  const { default: Stripe } = await import("stripe");
  const stripe = new Stripe(secretKey);
  const items = await stripe.checkout.sessions.listLineItems(sessionId, {
    expand: ["data.price"],
    limit: 10,
  });
  const lookupKeys = (items.data ?? []).map((item) => {
    const price = (item as { price?: { lookup_key?: string | null } | null }).price;
    return price?.lookup_key ?? null;
  });
  return { lookupKeys };
}

/**
 * Verarbeitet EIN Stripe-Event → subscriptions-Writes (idempotent, upsert über
 * stripe_subscription_id). Wirft bei Verarbeitungsfehlern (Aufrufer → 500, Stripe
 * retried); unbekannte Ereignisse und Events ohne Zahlung sind ein No-Op (200).
 */
export async function processStripeEvent(
  event: {
    id?: string;
    type: string;
    data: { object: Record<string, unknown> };
  },
  deps: StripeWebhookDeps = {},
): Promise<void> {
  const { retrieveSubscription } = deps;

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Record<string, unknown>;
    // ── Bildpaket (Owner-Entscheid 2026-12-02): Einmalkauf ───────────────────
    // `mode === 'payment'` ist NIE ein Abo: eigener Pfad, das bisherige
    // Abo-Verhalten unten bleibt unverändert.
    if (session.mode === "payment") {
      await handleImagePackPurchase(event, session, deps);
      return;
    }
    // Nur Subscription-Checkouts aus unserer App: mode subscription + bezahlt.
    if (session.mode && session.mode !== "subscription") return;
    const paymentStatus = session.payment_status;
    if (
      paymentStatus &&
      paymentStatus !== "paid" &&
      paymentStatus !== "no_payment_required"
    ) {
      // Async-Zahlung (z. B. SEPA) noch nicht bestätigt → invoice.paid aktiviert später.
      return;
    }
    const clerkUserId =
      (typeof session.client_reference_id === "string"
        ? session.client_reference_id
        : null) ||
      (typeof session.metadata === "object" && session.metadata
        ? String((session.metadata as Record<string, unknown>).userId ?? "")
        : "") ||
      null;
    const subscriptionId = subscriptionIdOf(session.subscription);
    const customerId =
      typeof session.customer === "string"
        ? session.customer
        : (session.customer as { id?: string } | null)?.id ?? null;
    // Clerk-Migration (Plan §4.3): `client_reference_id` / `metadata.userId`
    // wurden beim Checkout eingefroren und tragen nach dem Instanzwechsel die
    // ALTE Clerk-ID. Der Stripe-Kunde ist instanz-neutral → existiert zu ihm
    // schon eine subscriptions-Zeile, gewinnt deren aktuelle users.clerk_id.
    // Ohne diese Auflösung legte der Webhook eine Geisterzeile
    // `anon-<alte ID>@growimo.local` an, und der echte Nutzer verlöre Pro still.
    const clerkIdByCustomer = customerId
      ? await qGetClerkIdByStripeCustomer(customerId)
      : null;
    const resolvedClerkUserId = clerkIdByCustomer ?? clerkUserId;
    if (!resolvedClerkUserId || !subscriptionId) return; // nicht abbildbar → ignorieren
    if (!retrieveSubscription) {
      throw new Error("checkout.session.completed requires retrieveSubscription");
    }
    const sub = await retrieveSubscription(subscriptionId);
    if (!sub) throw new Error(`Subscription ${subscriptionId} not retrievable`);
    const lookupKey =
      sub.items?.data?.[0]?.price?.lookup_key ?? null;
    const tier = await resolveTierOrThrow({
      lookupKey,
      subscriptionId,
      eventId: event.id,
      eventType: event.type,
    });

    // ── DE-Launch-Gate (Owner-Auftrag 2026-10-26) — Defense in depth ─────────
    // Stripe Checkout hat KEINEN Länderfilter für die Rechnungsadresse
    // (`allowed_countries` existiert nur an `shipping_address_collection`),
    // deshalb ist der Webhook die verbindliche Sperre: Rechnungsland ≠ 'DE'
    // ODER fehlt → Subscription sofort canceln + Zahlung vollständig erstatten,
    // und KEINE Pro-Freischaltung (DB-Status 'expired' = Free).
    // Reihenfolge: erst der DB-Endzustand (fail-closed, auch wenn der
    // Stripe-Aufruf scheitert bleibt der Kunde Free), dann cancel+refund.
    // Wirft der Stripe-Aufruf, antwortet der Endpoint 500 → Stripe liefert das
    // Event erneut; der Idempotency-Key verhindert Doppel-Cancel/-Refund.
    const billingPolicy = evaluateBillingCountryPolicy(
      billingCountryFromSession(session),
    );
    if (!billingPolicy.allowed) {
      await qUpsertSubscription({
        clerkUserId: resolvedClerkUserId,
        stripeCustomerId: customerId,
        stripeSubscriptionId: subscriptionId,
        planTier: tier,
        status: "expired",
        currentPeriodEnd: null,
        cancelState: { cancelAtPeriodEnd: false, cancelAt: null },
      });
      const enforcement = await enforceDeBillingPolicy(
        {
          country: billingCountryFromSession(session),
          subscriptionId,
          paymentIntentId: paymentIntentIdFromSession(session),
          eventId: event.id ?? null,
        },
        deps.deGate ?? productionDeGateDeps(),
      );
      console.error(
        `[stripe-webhook] DE-Gate (${billingPolicy.reason}): ${enforcement.action} ` +
          `für ${subscriptionId} (Event ${event.id ?? "ohne id"}) — kein Pro-Zugriff.`,
      );
      return;
    }

    // Rechnungsmail-Sicherheit (best effort): Rechnungen/Rechnungsmails gehen an
    // die bei uns bekannte Adresse. Fehler dürfen den DE-Normalfall nicht
    // brechen (kein 500 → kein Retry-Sturm für einen bezahlten Kunden).
    const invoiceEmail = customerEmailFromSession(session);
    if (customerId && invoiceEmail) {
      try {
        const setEmail = deps.setInvoiceEmail ?? syncCustomerInvoiceEmail;
        await setEmail(
          customerId,
          invoiceEmail,
          `invoice-email:${event.id ?? session.id ?? subscriptionId}`,
        );
      } catch (err) {
        console.error(
          "[stripe-webhook] customer.email nicht gesetzt (best effort):",
          err,
        );
      }
    }

    await qUpsertSubscription({
      clerkUserId: resolvedClerkUserId,
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscriptionId,
      planTier: tier,
      status: "active",
      // Item-Pfad zuerst (API-Version 2026-08-26.dahlia führt current_period_end
      // am Subscription-ITEM), Top-Level-Fallback für ältere API-Versionen.
      currentPeriodEnd: periodEndOfSubscription(sub),
    });
    return;
  }

  if (event.type === "invoice.paid") {
    const invoice = event.data.object as Record<string, unknown>;
    // Bug 2 (Bestandsaufnahme 2026-09-27): `invoice.subscription` existiert mit
    // API-Version 2026-08-26.dahlia nicht mehr — der Zweig war ein stiller
    // No-Op (kein DB-Zugriff, Antwort 200). Verknüpfung jetzt über
    // `parent.subscription_details.subscription`, alter Pfad als Fallback.
    const subscriptionId = invoiceSubscriptionId(invoice);
    if (!subscriptionId) return;
    const existing = await qGetSubscriptionByStripeId(subscriptionId);
    if (!existing || !existing.clerkUserId) {
      // Reihenfolge: Session-Event noch nicht verarbeitet → 500, Stripe retried.
      throw new Error(`invoice.paid for unknown subscription ${subscriptionId}`);
    }
    const lookupKey = invoicePriceLookupKey(invoice);
    await qUpsertSubscription({
      clerkUserId: existing.clerkUserId,
      stripeCustomerId:
        (typeof invoice.customer === "string" ? invoice.customer : null) ??
        existing.stripeCustomerId,
      stripeSubscriptionId: subscriptionId,
      planTier: tierForWrite({
        lookupKey,
        existingTier: existing.planTier,
        subscriptionId,
        eventId: event.id,
        eventType: event.type,
      }),
      status: "active",
      // Posten-Periodenende (dahlia: lines[].period.end = echte Subscription-
      // Periode) zuerst, invoice.period_end als Fallback für ältere Formen.
      currentPeriodEnd: invoicePeriodEnd(invoice),
    });
    return;
  }

  if (event.type === "customer.subscription.updated") {
    const sub = event.data.object as Record<string, unknown>;
    const subscriptionId = typeof sub.id === "string" ? sub.id : null;
    if (!subscriptionId) return;
    const existing = await qGetSubscriptionByStripeId(subscriptionId);
    if (!existing || !existing.clerkUserId) {
      throw new Error(`subscription.updated for unknown subscription ${subscriptionId}`);
    }
    const lookupKey = (sub.items as { data?: { price?: { lookup_key?: string | null } | null }[] } | undefined)
      ?.data?.[0]?.price?.lookup_key ?? null;
    // P2 (2026-10-07): Kündigungszustand mitführen. Das Event ist die
    // Autorität für cancel_at_period_end/cancel_at — es wird auch dann
    // gespeichert, wenn der Stripe-Status 'active' bleibt (Kündigung zum
    // Periodenende!). Der Pro-Zugriff ändert sich dadurch NICHT (mapSubscription
    // Status bleibt unverändert = active bis zum echten Periodenende).
    const cancelState = subscriptionCancelState(sub);
    await qUpsertSubscription({
      clerkUserId: existing.clerkUserId,
      stripeCustomerId:
        (typeof sub.customer === "string" ? sub.customer : null) ??
        existing.stripeCustomerId,
      stripeSubscriptionId: subscriptionId,
      planTier: tierForWrite({
        lookupKey,
        existingTier: existing.planTier,
        subscriptionId,
        eventId: event.id,
        eventType: event.type,
      }),
      status: mapSubscriptionStatus(sub.status as string | null | undefined),
      // Item-Pfad zuerst (dahlia: current_period_end am Subscription-ITEM),
      // Top-Level-Fallback für ältere API-Versionen (dokumentierter 8.3d-Befund).
      currentPeriodEnd: periodEndOfSubscription(
        sub as unknown as Parameters<typeof periodEndOfSubscription>[0],
      ),
      cancelState,
    });
    return;
  }

  if (event.type === "customer.subscription.deleted") {
    const sub = event.data.object as Record<string, unknown>;
    const subscriptionId = typeof sub.id === "string" ? sub.id : null;
    if (!subscriptionId) return;
    const existing = await qGetSubscriptionByStripeId(subscriptionId);
    if (!existing || !existing.clerkUserId) {
      throw new Error(`subscription.deleted for unknown subscription ${subscriptionId}`);
    }
    await qUpsertSubscription({
      clerkUserId: existing.clerkUserId,
      stripeCustomerId: existing.stripeCustomerId,
      stripeSubscriptionId: subscriptionId,
      planTier: existing.planTier, // gelöscht = Zugriff beendet, Tarif bleibt dokumentiert
      status: "expired",
      currentPeriodEnd: null,
      // P2: das Abo ist beendet → keine terminierte Kündigung mehr anzeigen
      // (verhindert ein dauerhaftes „Gekündigt – läuft bis …" nach Ablauf).
      cancelState: { cancelAtPeriodEnd: false, cancelAt: null },
    });

    // ── Kontolöschung zum Periodenende (Owner-Entscheidung 2026-10-24) ────────
    // PRIMÄRER Trigger: Wer „zum Ende des bezahlten Zeitraums löschen" gewählt
    // hat, hat eine Vormerkung in `account_deletion_requests` (status 'pending').
    // Mit dem Ablauf des Abos ist der Zeitraum vorbei → Löschung jetzt ausführen.
    // Fail-soft: ein Fehler hier darf den Webhook NICHT zu einem 500 machen
    // (Stripe würde sonst endlos wiederholen) — das Sicherheitsnetz ist der
    // tägliche Cron /api/cron/blob-ttl (runScheduledAccountDeletions).
    try {
      const { maybeExecuteScheduledDeletion, productionDeletionDeps } = await import(
        "../account/deletion-runner"
      );
      await maybeExecuteScheduledDeletion(existing.clerkUserId, productionDeletionDeps());
    } catch (err) {
      console.error(
        "[stripe-webhook] geplante Kontolöschung fehlgeschlagen — Cron übernimmt:",
        err,
      );
    }
    return;
  }

  // ── P2: Refund-bezogene Events — bewusst OHNE DB-Wirkung ────────────────────
  // `charge.refunded` / `invoice.updated` / `credit_note.created` ändern den
  // Refund-Status NICHT in der DB: Er wird beim Rechnungs-Read live aus Stripe
  // gelesen (`invoice.amount_refunded` → InvoiceSummary.amountRefunded/
  // refunded). Diese Zweige existieren nur, um die Entscheidung im Code
  // sichtbar zu machen — Verhalten identisch zum bisherigen 200-No-Op, damit
  // Stripe die Zustellung nicht als Fehler wiederholt.
  if (
    event.type === "charge.refunded" ||
    event.type === "invoice.updated" ||
    event.type === "credit_note.created" ||
    event.type === "charge.refund.updated"
  ) {
    return;
  }

  // Unbekanntes/irrelevantes Ereignis → 200-ignorieren (Stripe-Semantik).
}

/** Fallback-Tier, wenn das Event den Preis nicht enthält (fail-closed: vorhandene Zeile). */
async function existingTierBySubscription(
  subscriptionId: string,
): Promise<PlanTier | null> {
  const existing = await qGetSubscriptionByStripeId(subscriptionId);
  return existing ? asPlanTier(existing.planTier) : null;
}

/**
 * Ein gespeicherter Tarif, der von außen kommt, wird auf die bekannten Werte
 * geprüft. Ein unbekannter DB-Wert (z. B. von Hand eingetragen) wird NICHT
 * stillschweigend zu 'free' — er wird geloggt und als nicht verwertbar
 * behandelt, damit der Aufrufer fail-closed entscheiden kann.
 */
function asPlanTier(value: string | null | undefined): PlanTier | null {
  if (value === "free" || value === "pro") {
    return value;
  }
  if (value) {
    console.error(`[stripe-webhook] UNBEKANNTER_DB_TARIF plan_tier=${String(value)}`);
  }
  return null;
}

/**
 * Zustand „bezahlt, aber Tarif nicht bestimmbar" ist ein FEHLER, kein Free.
 * Der 500 ist hier kein Defekt, sondern die einzige Möglichkeit, einen
 * bezahlten, nicht zuordenbaren Zustand LAUT zu machen. Das Event wird nach
 * einem Fix von Stripe erneut zugestellt (idempotente Upserts).
 */
export class UnresolvablePlanTierError extends Error {
  constructor(
    readonly detail: { subscriptionId: string; eventId?: string; eventType?: string },
  ) {
    super(
      `UNRESOLVABLE_PLAN_TIER sub=${detail.subscriptionId} event=${detail.eventId ?? "?"} type=${detail.eventType ?? "?"}`,
    );
    this.name = "UnresolvablePlanTierError";
  }
}

/**
 * Tarif für ein Abo bestimmen — fail-closed.
 *   1. Preis-Schlüssel am Objekt → exakte Zuordnung (wirft bei unbekanntem Key)
 *   2. sonst der bereits gespeicherte Tarif des Abos
 *   3. sonst Wurf (NIE 'free')
 */
async function resolveTierOrThrow(input: {
  lookupKey: string | null | undefined;
  subscriptionId: string;
  eventId?: string;
  eventType?: string;
}): Promise<PlanTier> {
  const fromPrice = planTierForLookupKey(input.lookupKey);
  if (fromPrice) return fromPrice;
  const fromDb = await existingTierBySubscription(input.subscriptionId);
  if (fromDb) return fromDb;
  console.error(
    `[stripe-webhook] UNRESOLVABLE_PLAN_TIER sub=${input.subscriptionId} ` +
      `event=${input.eventId ?? "?"} type=${input.eventType ?? "?"} — kein lookup_key und kein DB-Tarif`,
  );
  throw new UnresolvablePlanTierError({
    subscriptionId: input.subscriptionId,
    eventId: input.eventId,
    eventType: input.eventType,
  });
}

/**
 * Tarif für ein SCHREIBENDES Update (invoice.paid / subscription.updated).
 * Reihenfolge: Preis-Schlüssel → gespeicherter Tarif → Wurf. Kein Fallback auf "free".
 */
function tierForWrite(input: {
  lookupKey: string | null | undefined;
  existingTier: string | null | undefined;
  subscriptionId: string;
  eventId?: string;
  eventType?: string;
}): PlanTier {
  const tier = planTierForLookupKey(input.lookupKey) ?? asPlanTier(input.existingTier);
  if (tier) return tier;
  console.error(
    `[stripe-webhook] UNRESOLVABLE_PLAN_TIER sub=${input.subscriptionId} ` +
      `event=${input.eventId ?? "?"} type=${input.eventType ?? "?"} — weder Preis noch DB-Tarif verwertbar`,
  );
  throw new UnresolvablePlanTierError({
    subscriptionId: input.subscriptionId,
    eventId: input.eventId,
    eventType: input.eventType,
  });
}

/** Produktions-Retrieve: echte Subscription inkl. Preis (per expand). */
async function retrieveSubscriptionForEvent(
  subscriptionId: string,
): Promise<{
  current_period_end?: number | null;
  items?: {
    data?: Array<
      | {
          current_period_end?: number | null;
          price?: { lookup_key?: string | null } | null;
        }
      | null
      | undefined
    >;
  };
}> {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    throw new Error("Stripe is not configured. Set STRIPE_SECRET_KEY to enable payments.");
  }
  const { default: Stripe } = await import("stripe");
  const stripe = new Stripe(secretKey);
  const sub = await stripe.subscriptions.retrieve(subscriptionId, {
    expand: ["items.data.price"],
  });
  // Die Stripe-v22-Typen führen `current_period_end` nicht auf der
  // Subscription-Response (obwohl die API es liefert — siehe Fixture in
  // stripe-webhook-test.ts). API-Version 2026-08-26.dahlia führt den Wert am
  // Subscription-ITEM (`items.data[].current_period_end`) — beides explizit
  // am SDK-Ergebnis ergänzen statt den übrigen Typ zu schwächen.
  const raw = sub as typeof sub & {
    current_period_end?: number | null;
    items?: {
      data?: Array<
        | {
            current_period_end?: number | null;
            price?: { lookup_key?: string | null } | null;
          }
        | null
        | undefined
      >;
    };
  };
  return {
    current_period_end: raw.current_period_end ?? null,
    items: raw.items,
  };
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * POST-Endpoint /api/stripe-webhook. Nur hier wird die Signatur geprüft
 * (roher Body — KEIN JSON-Parsing vorher!). Antwort-Codes:
 *   200  Signatur ok + Event (erfolgreich oder bewusst) verarbeitet/ignoriert
 *   400  Signatur ungültig / Header fehlt / falsche Methode
 *   500  Webhook nicht konfiguriert (fail-closed) oder Verarbeitung fehlgeschlagen
 *        → Stripe liefert das Event automatisch erneut (Retry-Semantik).
 */
export async function handleStripeWebhookApi(
  req: Request,
  pathname: string,
): Promise<Response | null> {
  if (pathname !== STRIPE_WEBHOOK_PATH) return null;
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    // Fail-closed: kein stiller Erfolg. Saubere Meldung statt Crash — Stripe retried.
    console.error(
      "[stripe-webhook] STRIPE_WEBHOOK_SECRET is not set — webhook disabled (fail-closed).",
    );
    return json({ error: "Webhook not configured" }, 500);
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) return json({ error: "Missing stripe-signature header" }, 400);

  // Roher Body — Signatur wird über den UNVERÄNDERTEN Body geprüft.
  const rawBody = await req.text();
  if (!rawBody) return json({ error: "Empty request body" }, 400);

  let event: { id?: string; type: string; data: { object: Record<string, unknown> } };
  try {
    const { default: Stripe } = await import("stripe");
    // constructEventAsync statt constructEvent: das subtile Standard-Crypto-
    // Provider ist ausschließlich async (Bun-Laufzeit wirft sonst
    // „SubtleCryptoProvider cannot be used in a synchronous context").
    const constructed = (await Stripe.webhooks.constructEventAsync(
      rawBody,
      signature,
      secret,
    )) as unknown as {
      id?: string;
      type: string;
      data: { object: Record<string, unknown> };
    };
    if (!constructed || typeof constructed.type !== "string") {
      return json({ error: "Invalid event payload" }, 400);
    }
    event = constructed;
  } catch (err) {
    console.error("[stripe-webhook] signature verification failed:", err);
    return json({ error: "Invalid signature" }, 400);
  }

  try {
    await processStripeEvent(event, {
      retrieveSubscription: retrieveSubscriptionForEvent,
    });
    return json({ received: true }, 200);
  } catch (err) {
    // DB-/Netzfehler → 500 → Stripe retried das Event (idempotente Upserts).
    // Owner-Vorgabe 2026-11-06: JEDER Verarbeitungsfehler wird protokolliert —
    // mit Event-ID, Event-Typ und Fehlerursache. Bewusst nur Name + Message des
    // Fehlers (kein Event-Objekt, keine Kopfzeilen): keine Secrets, keine PII.
    console.error(
      `[stripe-webhook] processing failed — will retry: event_id=${event.id ?? "?"} ` +
        `type=${event.type} reason=${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`,
    );
    return json({ error: "Failed to process event" }, 500);
  }
}