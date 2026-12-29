import { seoHead } from "~/lib/seo";
import { createFileRoute, Link, useSearch } from '@tanstack/react-router';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useUser } from '@clerk/clerk-react';
import { ProtectedRoute } from '~/components/ProtectedRoute';
import { useTranslation } from '~/i18n';
import { formatDate } from '~/lib/date';
import { track } from '~/lib/tracking-client';
import { OWNER_USER_ID } from '~/lib/tracking';
import {
  getUserSubscription,
  setUserSubscription,
  getGenerationLimit,
  isStripeConfigured,
} from '~/store/subscriptions';
import { getSubscriptionStatus } from '~/stripe/subscription';
import { getBillingOverview, type InvoiceSummary } from '~/stripe/invoices';
import { createPortalSession } from '~/stripe/portal';
import { createCheckoutSession } from '~/stripe/checkout';
import {
  WIDERRUF_CONSENT_VERSION,
  WIDERRUF_CONSENT_VERSION_PAKET,
} from '~/stripe/checkout-consent';
import { BILDPAKETE } from '~/lib/bildpaket';
import {
  BILLING_COUNTRY_DE,
  BillingCountryField,
  isBlockedBillingCountry,
} from '~/components/BillingCountryField';

export const Route = createFileRoute('/app/billing')({
  head: () => seoHead({ titleKey: 'meta_app_billing_title' }),
  component: BillingPage,
});

function BillingPage() {
  return (
    <ProtectedRoute>
      <BillingContent />
    </ProtectedRoute>
  );
}

function formatMoney(cents: number, currency: string, locale: string): string {
  const cur = (currency || 'eur').toUpperCase();
  try {
    return new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-US', {
      style: 'currency',
      currency: cur,
    }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${cur}`;
  }
}

function BillingContent() {
  const { user } = useUser();
  const { t, locale } = useTranslation();
  const userId = user?.id ?? 'anonymous';
  // Owner-/Admin-Override (8.2): unbegrenzt, KEINE irreführende Nutzungsanzeige,
  // KEIN Druck-Upgrade-CTA — Billing bleibt neutral sichtbar (8.4b-Vorgabe).
  const isOwner = user?.id === OWNER_USER_ID;

  const search = useSearch({ strict: false }) as { session_id?: string; bildpaket?: string };
  const sessionId = typeof search?.session_id === 'string' ? search.session_id : undefined;
  // Bildpaket-Kauf zurück aus dem Checkout (success_url setzt `bildpaket=1`).
  const paketRueckkehr = search?.bildpaket === '1';

  const initialSub = getUserSubscription(userId);
  const [sub, setSub] = useState(initialSub);
  const [usage, setUsage] = useState<{
    used: number;
    remaining: number;
    limit: number;
    planTier: 'free' | 'pro';
    creditRemaining: number;
    creditTotal: number;
  } | null>(null);
  const [invoices, setInvoices] = useState<InvoiceSummary[] | null>(null);
  const [invoicesError, setInvoicesError] = useState<string | null>(null);
  const [livePeriodEnd, setLivePeriodEnd] = useState<string | null>(null);
  // P2 Kündigungs-/Refund-Statusabbildung (2026-10-07): Kündigungszustand live
  // aus Stripe (autoritativ) — funktioniert auch ohne zugestelltes Webhook-Event.
  const [cancelState, setCancelState] = useState<{
    atPeriodEnd: boolean;
    cancelAt: string | null;
  } | null>(null);
  const [portalLoading, setPortalLoading] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stripeConfigured, setStripeConfigured] = useState<boolean | null>(null);
  // ENTWURF 2026-10-24: Zustimmung zum vorzeitigen Beginn der Leistung
  // (§§ 356 Abs. 4/5, 357a Abs. 1 BGB) — IDENTISCH zu /app/pricing.
  // Startwert false = nicht zugestimmt. Die Checkbox steht auch hier VOR dem
  // Upgrade-Button, weil der ServerFn bei Modus 'required' (Default,
  // fail-closed) ohne Zustimmung KEINE Checkout-Session baut.
  const [consentChecked, setConsentChecked] = useState(false);
  // Fail-closed-Default true: solange der Server den Modus nicht gemeldet hat,
  // wird die Zustimmung verlangt (nicht stillschweigend weggelassen).
  const [consentRequired, setConsentRequired] = useState(true);
  // DE-Launch-Gate (2026-10-26): Rechnungsland-Auswahl, Default Deutschland —
  // identisch zu /app/pricing. Nicht-DE blockiert den Upgrade-Button.
  const [billingCountry, setBillingCountry] = useState(BILLING_COUNTRY_DE);

  // ── Bildpaket (Owner-Entscheid 2026-12-02) ────────────────────────────────
  // Einmalkauf von Guthaben (`mode=payment`). Eigene Zustimmungs-Checkbox, weil
  // das Paket auch Pro-Nutzer kaufen können (dort gibt es keinen Upgrade-Block).
  const [paketLoading, setPaketLoading] = useState<string | null>(null);
  const [paketError, setPaketError] = useState<string | null>(null);
  const [paketConsentChecked, setPaketConsentChecked] = useState(false);

  // Owner-Auftrag 2026-12-29: Fehlt das Pflicht-Häkchen, stand die rote Meldung
  // bisher nur ganz unten auf der Seite (außerhalb des Sichtbereichs) — der
  // Klick auf „Upgrade" wirkte folgenlos. Jetzt erscheint die Meldung direkt am
  // Häkchen, das Feld wird rot umrandet und angesprungen. Die Rechtslogik
  // (Zustimmung bleibt Pflicht, Server prüft erneut) ist unverändert.
  const [consentError, setConsentError] = useState<{ msg: string } | null>(null);
  const [paketConsentError, setPaketConsentError] = useState<{ msg: string } | null>(null);
  const consentRef = useRef<HTMLInputElement | null>(null);
  const paketConsentRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!consentError) return;
    consentRef.current?.focus({ preventScroll: true });
    consentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [consentError]);

  useEffect(() => {
    if (!paketConsentError) return;
    paketConsentRef.current?.focus({ preventScroll: true });
    paketConsentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [paketConsentError]);

  // Server-Status laden (Phase 8.3): initial + wenn ein session_id zurückkommt
  // (Checkout abgeschlossen → Webhook ggf. noch unterwegs → manuell refreshen).
  // Zusätzlich (Phase 8.4b): Rechnungen (Stripe, ServerFn, sk_test) + Live-Periodenende.
  const refreshFromServer = useCallback(async () => {
    setRefreshing(true);
    try {
      const [status, overview] = await Promise.all([
        getSubscriptionStatus(),
        getBillingOverview(),
      ]);
      if (status.signedIn && userId !== 'anonymous') {
        const next = {
          userId,
          tier: status.tier,
          status: status.status,
          stripeCustomerId: status.stripeCustomerId,
          stripeSubscriptionId: status.stripeSubscriptionId,
          currentPeriodEnd: status.currentPeriodEnd
            ? new Date(status.currentPeriodEnd)
            : undefined,
          cancelAtPeriodEnd: status.cancelAtPeriodEnd ?? false,
          cancelAt: status.cancelAt ? new Date(status.cancelAt) : undefined,
        };
        setUserSubscription(userId, next);
        setSub(next);
      }
      setUsage(
        status.usage
          ? {
              used: status.usage.used,
              remaining: status.usage.remaining,
              limit: status.usage.limit,
              planTier: status.usage.planTier,
              creditRemaining: status.usage.creditRemaining ?? 0,
              creditTotal: status.usage.creditTotal ?? 0,
            }
          : null,
      );
      if (status.stripeConfigured !== undefined) setStripeConfigured(status.stripeConfigured);
      // Checkbox-Modus kommt aus derselben Server-Quelle wie in /app/pricing
      // (getSubscriptionStatus → earlyStartMode()); die UI liest die Env nie direkt.
      if (status.earlyStartConsentRequired !== undefined) {
        setConsentRequired(status.earlyStartConsentRequired);
      }
      if (overview.signedIn) {
        setInvoices(overview.invoices);
        setInvoicesError(overview.error);
        setLivePeriodEnd(overview.currentPeriodEnd);
        // P2: Live-Kündigungszustand (Stripe = Autorität; DB-Wert nur Fallback).
        // Nur übernehmen, wenn das Overview wirklich gerechnet hat — bei einem
        // Komplett-Fehler ('billing_overview_failed') sind die Felder Defaults und
        // dürfen einen korrekten DB-Wert nicht überschreiben.
        if (overview.error !== 'billing_overview_failed') {
          setCancelState({
            atPeriodEnd: overview.cancelAtPeriodEnd,
            cancelAt: overview.cancelAt,
          });
        }
      }
    } catch {
      // kein Key/Session → Store-Fallback (bisheriges Verhalten)
    } finally {
      setRefreshing(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  useEffect(() => {
    refreshFromServer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stripeReady = stripeConfigured ?? isStripeConfigured();

  const handleManageBilling = async () => {
    setPortalLoading(true);
    setError(null);
    try {
      const result = await createPortalSession({
        data: { userId },
      });
      if (result.url) {
        window.location.href = result.url;
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t.billing_portal_error,
      );
    } finally {
      setPortalLoading(false);
    }
  };

  const handleUpgrade = async () => {
    track('upgrade_clicked', user?.id, { source: 'billing' });
    // DE-Launch-Gate (2026-10-26): kein Kauf ohne Rechnungsadresse in DE
    // (Server prüft erneut, Webhook cancelt+erstattet als letzte Sperre).
    if (isBlockedBillingCountry(billingCountry)) {
      setError(t.pricing_billing_country_blocked);
      return;
    }
    // ENTWURF 2026-10-24: Ohne Zustimmung wird gar nicht erst angefragt.
    // Der Server prüft dasselbe noch einmal (fail-closed) — die Vorprüfung
    // hier ist nur die bessere Fehlermeldung, nie die einzige Prüfung.
    if (consentRequired && !consentChecked) {
      // 2026-12-29: Meldung direkt am Häkchen statt nur unten auf der Seite.
      setError(null);
      setConsentError({ msg: t.widerruf_consent_required });
      return;
    }
    setCheckoutLoading(true);
    setError(null);
    try {
      const result = await createCheckoutSession({
        data: {
          userId,
          priceLookupKey: 'pro_monthly',
          earlyStartConsent: consentRequired ? consentChecked : false,
          consentVersion: WIDERRUF_CONSENT_VERSION,
          billingCountry,
        },
      });
      if (result.url) {
        window.location.href = result.url;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      // Serverseitige Ablehnung der Zustimmung → übersetzte, klare Meldung
      // statt der englischen Server-Meldung.
      setError(
        /widerruf_consent|Widerruf/i.test(message)
          ? t.widerruf_consent_required
          : /billing_country_not_de/i.test(message)
            ? t.pricing_billing_country_blocked
            : err instanceof Error
              ? err.message
              : t.billing_checkout_error,
      );
    } finally {
      setCheckoutLoading(false);
    }
  };

  /**
   * Bildpaket kaufen (Owner-Entscheid 2026-12-02): eigener ServerFn-Aufruf mit
   * `mode=payment` — dieselben Riegel wie beim Abo (Rechnungsland DE,
   * Widerrufs-Zustimmung). Der Preis kommt aus Stripe (lookup_key), nie aus der UI.
   */
  const handleBuyPaket = async (lookupKey: string) => {
    if (isBlockedBillingCountry(billingCountry)) {
      setPaketError(t.pricing_billing_country_blocked);
      return;
    }
    if (consentRequired && !paketConsentChecked) {
      setPaketError(null);
      setPaketConsentError({ msg: t.widerruf_consent_required });
      return;
    }
    setPaketLoading(lookupKey);
    setPaketError(null);
    try {
      const result = await createCheckoutSession({
        data: {
          userId,
          priceLookupKey: lookupKey,
          earlyStartConsent: consentRequired ? paketConsentChecked : false,
          // Einmalkauf-Wortlaut hat eine eigene Textversion (Owner-Entscheid
          // 2026-12-02) — der Server prüft genau diese Version für bildpaket_*.
          consentVersion: WIDERRUF_CONSENT_VERSION_PAKET,
          billingCountry,
        },
      });
      if (result.url) {
        window.location.href = result.url;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      setPaketError(
        /widerruf_consent|Widerruf/i.test(message)
          ? t.widerruf_consent_required
          : /billing_country_not_de/i.test(message)
            ? t.pricing_billing_country_blocked
            : err instanceof Error
              ? err.message
              : t.billing_checkout_error,
      );
    } finally {
      setPaketLoading(null);
    }
  };

  const isPro = sub.tier === 'pro';
  // FIX-BLOCK 1 (2026-10-08): Rest-Anzeige ausschließlich aus dem Server-Zähler
  // (getSubscriptionStatus → usage-guard → usage_monthly.count). Vorher fiel die
  // Anzeige hier auf den lokalen Client-Zähler zurück, der bei jedem Aufruf bei 0
  // begann — eine zweite, nicht DB-identische Quelle.
  const used = usage?.used ?? 0;
  const limit = usage?.limit ?? getGenerationLimit(sub.tier);
  const remaining = usage?.remaining ?? Math.max(limit - used, 0);
  const usagePercent =
    limit <= 0 || !isFinite(limit) ? 0 : Math.min(100, Math.round((used / limit) * 100));
  const isProLimit = usage?.planTier === 'pro' || (!usage && sub.tier === 'pro');

  // Periodenende: live aus Stripe (Item-Pfad, dahlia — heilt die bekannte
  // current_period_end-NULL-Einschränkung in der ANZEIGE); Fallback DB-Wert.
  const shownPeriodEnd = livePeriodEnd
    ? new Date(livePeriodEnd)
    : sub.currentPeriodEnd;

  // ── P2 (2026-10-07): Kündigungs-/Refund-Statusabbildung ─────────────────────
  // Kündigung zum Periodenende: Live-Wert aus Stripe hat Vorrang, danach der
  // DB-Wert (Webhook). „Läuft bis" ist cancel_at; fehlt das Feld, ist das
  // Periodenende der belegte Zeitpunkt (Owner-Vorgabe).
  const cancelAtPeriodEnd =
    cancelState?.atPeriodEnd ?? sub.cancelAtPeriodEnd ?? false;
  const cancelAtDate = cancelState?.cancelAt
    ? new Date(cancelState.cancelAt)
    : sub.cancelAt;
  const cancelUntilDate = cancelAtDate ?? shownPeriodEnd;
  // P2-Nachfass: der Zusatz „läuft bis <Datum>" ist nur dann wahr, wenn der
  // Zugriff wirklich noch läuft (Status aktiv) und der Termin in der Zukunft
  // liegt. Sonst bleibt es beim schlichten „Gekündigt" — keine Aussage über
  // einen bereits vergangenen Zeitraum.
  const cancelUntilMs = cancelUntilDate ? cancelUntilDate.getTime() : null;
  const isCancelledAtPeriodEnd =
    cancelAtPeriodEnd &&
    sub.status === 'active' &&
    cancelUntilMs !== null &&
    cancelUntilMs > Date.now();
  const isCancelled = isCancelledAtPeriodEnd || sub.status === 'cancelled';

  const statusLabel = (s: string): string => {
    if (isCancelledAtPeriodEnd) {
      return cancelUntilDate
        ? t.billing_status_cancelled_until.replace(
            '%s',
            formatDate(cancelUntilDate, locale),
          )
        : t.billing_status_cancelled;
    }
    return s === 'active'
      ? t.billing_status_active
      : s === 'cancelled'
        ? t.billing_status_cancelled
        : s === 'expired'
          ? t.billing_status_expired
          : s;
  };

  // Refund-Status (P2): Stripe lässt invoice.status nach einer Erstattung auf
  // 'paid' stehen — maßgeblich ist amount_refunded > 0 → „Erstattet"/„Refunded".
  const invoiceStatusLabel = (inv: InvoiceSummary): string =>
    inv.refunded
      ? t.billing_invoice_refunded
      : invoiceStatusLabelByStatus(inv.status);

  const invoiceStatusLabelByStatus = (s: string): string =>
    s === 'paid'
      ? t.billing_invoice_paid
      : s === 'open'
        ? t.billing_invoice_open
        : s === 'void'
          ? t.billing_invoice_void
          : s;

  const invoiceStatusClass = (inv: InvoiceSummary): string => {
    if (inv.refunded) return 'bg-rose-100 text-rose-700';
    return invoiceStatusClassByStatus(inv.status);
  };

  const invoiceStatusClassByStatus = (s: string): string => {
    if (s === 'paid') return 'bg-emerald-100 text-emerald-700';
    if (s === 'open') return 'bg-amber-100 text-amber-700';
    if (s === 'void' || s === 'uncollectible') return 'bg-gray-100 text-gray-500';
    return 'bg-gray-100 text-gray-600';
  };

  // ENTWURF 2026-10-24: Checkbox „vorzeitiger Beginn" — identisches Muster und
  // identischer Wortlaut wie /app/pricing (eine Textquelle:
  // src/stripe/checkout-consent.ts → i18n `widerruf_consent_label/_hint`).
  // Steht bewusst VOR dem Kauf-Button, damit die Zustimmung vor der Zahlung
  // sichtbar und abwählbar ist (Art. 246a § 1 Abs. 2 EGBGB / § 312j BGB).
  const consentBlock =
    isPro || isOwner || !consentRequired ? null : (
      <div
        className={`mb-4 rounded-xl border p-3 text-left ${
          consentError
            ? 'border-red-400 bg-red-50 ring-2 ring-red-200'
            : 'border-gray-200 bg-gray-50'
        }`}
      >
        <label className="flex items-start gap-2">
          <input
            ref={consentRef}
            type="checkbox"
            checked={consentChecked}
            aria-invalid={consentError ? true : undefined}
            onChange={(e) => {
              setConsentChecked(e.target.checked);
              if (e.target.checked) setConsentError(null);
            }}
            className={`mt-0.5 h-4 w-4 flex-shrink-0 rounded text-blue-600 focus:ring-blue-500 ${
              consentError ? 'border-red-500 ring-2 ring-red-300' : 'border-gray-300'
            }`}
          />
          <span className="text-xs font-medium leading-relaxed text-gray-800">
            {t.widerruf_consent_label}
          </span>
        </label>
        {consentError && (
          <p
            role="alert"
            className="mt-2 text-xs font-semibold leading-relaxed text-red-700"
          >
            {consentError.msg}
          </p>
        )}
        <p className="mt-2 text-[11px] leading-relaxed text-gray-500">
          {t.widerruf_consent_hint}
        </p>
        {/* 2026-10-25: die Widerrufsbelehrung ist eine echte Route. */}
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
          <a
            href="/widerruf"
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 underline hover:text-blue-700"
          >
            {t.legal_widerruf_title}
          </a>
          <a
            href="/agb"
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 underline hover:text-blue-700"
          >
            {t.legal_agb_title}
          </a>
        </div>
      </div>
    );

  return (
    <div>
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl font-extrabold text-gray-900">
          {t.billing_title}
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          {t.billing_subtitle}
        </p>
      </div>

      {/* Payment pending after checkout (session_id present, but webhook not there yet) */}
      {sessionId && !isPro && !isOwner && !paketRueckkehr && (
        <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3">
          <p className="text-sm font-medium text-blue-800">{t.billing_session_pending}</p>
          <p className="mt-1 text-xs text-blue-600">{t.billing_session_pending_desc}</p>
          <button
            type="button"
            onClick={refreshFromServer}
            disabled={refreshing}
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 transition-all hover:bg-blue-100 disabled:opacity-60"
          >
            {refreshing ? t.common_loading : t.billing_refresh_status}
          </button>
        </div>
      )}

      <div className={`grid gap-6 ${isOwner ? '' : 'lg:grid-cols-2'}`}>
        {/* Current Plan */}
        <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-gray-900">{t.billing_current_plan}</h2>
            <button
              type="button"
              onClick={refreshFromServer}
              disabled={refreshing}
              className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-600 transition-all hover:bg-gray-100 disabled:opacity-60"
            >
              <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h5M20 20v-5h-5M4.5 9A8 8 0 0119 7.5M19.5 15A8 8 0 015 16.5" />
              </svg>
              {refreshing ? t.common_loading : t.billing_refresh_status}
            </button>
          </div>

          <div className="mt-4 flex items-center gap-3">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold ${
                isPro
                  ? 'bg-gradient-to-r from-blue-100 to-purple-100 text-blue-700'
                  : 'bg-gray-100 text-gray-700'
              }`}
            >
              {isPro ? (
                <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
                </svg>
              ) : null}
              {isPro ? t.pricing_pro_name : t.pricing_free_name}
            </span>
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                isCancelled
                  ? 'bg-amber-100 text-amber-700'
                  : sub.status === 'active'
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-red-100 text-red-700'
              }`}
            >
              {statusLabel(sub.status)}
            </span>
          </div>

          <p className="mt-3 text-sm text-gray-600">
            {isPro
              ? t.billing_pro_desc
              : t.billing_free_desc}
          </p>

          {/* P2: Kündigung zum Periodenende — Zugriff bleibt bis zum Datum. */}
          {isCancelledAtPeriodEnd && (
            <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {t.billing_cancelled_hint}
            </p>
          )}

          {isPro && shownPeriodEnd && (
            <p className="mt-2 text-xs text-gray-400">
              {t.billing_period_ends}{' '}
              {formatDate(shownPeriodEnd, locale)}
            </p>
          )}

          {/* Action buttons */}
          <div className="mt-6 space-y-3">
            {isPro && sub.stripeCustomerId ? (
              <button
                type="button"
                onClick={handleManageBilling}
                disabled={portalLoading}
                className={`inline-flex w-full items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-5 py-2.5 text-sm font-semibold text-gray-700 transition-all hover:bg-gray-50 ${
                  portalLoading ? 'cursor-wait opacity-60' : ''
                }`}
              >
                {portalLoading ? (
                  <>
                    <svg
                      className="h-4 w-4 animate-spin"
                      fill="none"
                      viewBox="0 0 24 24"
                    >
                      <circle
                        className="opacity-25"
                        cx="12"
                        cy="12"
                        r="10"
                        stroke="currentColor"
                        strokeWidth="4"
                      />
                      <path
                        className="opacity-75"
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                      />
                    </svg>
                    {t.common_loading}
                  </>
                ) : (
                  <>
                    <svg
                      className="h-4 w-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={1.5}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                      />
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                      />
                    </svg>
                    {t.billing_manage_subscription}
                  </>
                )}
              </button>
            ) : !isPro && !isOwner ? (
              // Owner-Override (8.4b-Vorgabe): KEIN Druck-Upgrade-CTA für den Owner.
              <div>
                <BillingCountryField
                  value={billingCountry}
                  onChange={setBillingCountry}
                />
                {consentBlock}
                <button
                  type="button"
                  onClick={handleUpgrade}
                  disabled={checkoutLoading || isBlockedBillingCountry(billingCountry)}
                  className={`inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-blue-200 transition-all hover:from-blue-700 hover:to-purple-700 hover:shadow-xl ${
                    checkoutLoading ? 'cursor-wait opacity-60' : ''
                  }`}
                >
                  {checkoutLoading ? (
                    <>
                      <svg
                        className="h-4 w-4 animate-spin"
                        fill="none"
                        viewBox="0 0 24 24"
                      >
                        <circle
                          className="opacity-25"
                          cx="12"
                          cy="12"
                          r="10"
                          stroke="currentColor"
                          strokeWidth="4"
                        />
                        <path
                          className="opacity-75"
                          fill="currentColor"
                          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                        />
                      </svg>
                      {t.billing_redirecting}
                    </>
                  ) : (
                    <>
                      <svg
                        className="h-4 w-4"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={2}
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M13 10V3L4 14h7v7l9-11h-7z"
                        />
                      </svg>
                      {t.billing_upgrade_pro}
                    </>
                  )}
                </button>
              </div>
            ) : null}

            <Link
              to="/app/pricing"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-gray-200 bg-gray-50 px-5 py-2.5 text-sm font-semibold text-gray-600 transition-all hover:bg-gray-100"
            >
              {t.billing_view_plans}
              <svg
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9 5l7 7-7 7"
                />
              </svg>
            </Link>
          </div>
        </div>

        {/* Usage Stats — Owner bewusst KEINE Nutzungsanzeige (8.4a-Vorgabe, unbegrenzt) */}
        {!isOwner ? (
          <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-bold text-gray-900">{t.billing_usage_title}</h2>

            <div className="mt-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-gray-600">
                  {t.billing_generations}
                </span>
                <span className="text-sm font-semibold text-gray-900">
                  {t.billing_usage_of.replace('%s', String(used)).replace('%s', String(limit))}
                </span>
              </div>

              {/* Progress bar */}
              <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-gray-100">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    usagePercent >= 100
                      ? 'bg-red-500'
                    : usagePercent >= 80
                      ? 'bg-amber-500'
                      : 'bg-gradient-to-r from-blue-500 to-purple-600'
                  }`}
                  style={{ width: `${usagePercent}%` }}
                />
              </div>

              <p className="mt-2 text-xs text-gray-400">
                {remaining === 0
                  ? t.billing_limit_used_up
                  : remaining === 1
                    ? t.billing_remaining_singular.replace('%d', String(remaining))
                    : t.billing_remaining_plural.replace('%d', String(remaining))}
              </p>

              {isProLimit && (
                <p className="mt-2 text-xs text-blue-600 font-medium">
                  {t.billing_unlimited}
                </p>
              )}

              {/* Usage warning */}
              {!isPro && remaining <= 2 && remaining > 0 && (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
                  <p className="text-xs text-amber-700">
                    {t.billing_warning_low}{' '}
                    <Link
                      to="/app/pricing"
                      className="font-semibold underline decoration-amber-400"
                    >
                      {t.billing_upgrade_pro}
                    </Link>{' '}
                    {t.billing_warning_low_suffix}
                  </p>
                </div>
              )}

              {!isPro && remaining === 0 && (
                <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2">
                  <p className="text-xs text-red-700">
                    {t.billing_warning_limit}{' '}
                    <Link
                      to="/app/pricing"
                      className="font-semibold underline decoration-red-400"
                    >
                      {t.billing_upgrade_pro}
                    </Link>{' '}
                    {t.billing_warning_limit_suffix}
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {/* ── Bildpaket (Owner-Entscheid 2026-12-02) ────────────────────────── */}
      <div className="mt-6 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-gray-900">{t.bildpaket_titel}</h2>
            <p className="mt-1 text-sm text-gray-500">{t.bildpaket_untertitel}</p>
          </div>
          {(usage?.creditTotal ?? 0) > 0 && (
            <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
              {t.bildpaket_guthaben.replace('%d', String(usage?.creditRemaining ?? 0))}
            </span>
          )}
        </div>

        {/* Rückkehr aus dem Checkout mit Einmalkauf (bildpaket=1): Guthaben ist
            da — grün bestätigen. Das ist kein Abo, also kein Abo-Hinweis. */}
        {paketRueckkehr && (usage?.creditRemaining ?? 0) > 0 && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
            <p className="text-sm font-medium text-emerald-800">
              {t.bildpaket_erfolg.replace('%d', String(usage?.creditRemaining ?? 0))}
            </p>
          </div>
        )}

        {/* Rückkehr aus dem Checkout: ehrlich sagen, dass die Gutschrift noch
            unterwegs ist — kein „fertig", bevor die DB es zeigt. */}
        {paketRueckkehr && (usage?.creditRemaining ?? 0) === 0 && (
          <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3">
            <p className="text-sm font-medium text-blue-800">{t.bildpaket_bestaetigung}</p>
            <button
              type="button"
              onClick={refreshFromServer}
              disabled={refreshing}
              className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 transition-all hover:bg-blue-100 disabled:opacity-60"
            >
              {refreshing ? t.common_loading : t.billing_refresh_status}
            </button>
          </div>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {BILDPAKETE.map((p) => (
            <div key={p.lookupKey} className="rounded-xl border border-gray-200 bg-gray-50 p-4">
              <p className="text-2xl font-extrabold text-gray-900">
                {formatMoney(p.preisCent, 'eur', locale)}
              </p>
              <p className="mt-1 text-sm font-semibold text-gray-700">
                {t.bildpaket_bilder.replace('%d', String(p.bilder))}
              </p>
              <p className="mt-1 text-xs text-gray-500">{t.bildpaket_einmalig}</p>
              <button
                type="button"
                onClick={() => handleBuyPaket(p.lookupKey)}
                disabled={paketLoading !== null || isBlockedBillingCountry(billingCountry)}
                className={`mt-3 inline-flex w-full items-center justify-center rounded-lg bg-gray-900 px-3 py-2 text-sm font-semibold text-white transition-all hover:bg-gray-800 ${
                  paketLoading !== null ? 'cursor-wait opacity-60' : ''
                }`}
              >
                {paketLoading === p.lookupKey ? t.billing_redirecting : t.bildpaket_kaufen}
              </button>
            </div>
          ))}
        </div>

        {consentRequired && (
          <div
            className={`mt-4 rounded-xl border p-3 ${
              paketConsentError
                ? 'border-red-400 bg-red-50 ring-2 ring-red-200'
                : 'border-transparent'
            }`}
          >
            <label className="flex items-start gap-2">
              <input
                ref={paketConsentRef}
                type="checkbox"
                checked={paketConsentChecked}
                aria-invalid={paketConsentError ? true : undefined}
                onChange={(e) => {
                  setPaketConsentChecked(e.target.checked);
                  if (e.target.checked) setPaketConsentError(null);
                }}
                className={`mt-0.5 h-4 w-4 flex-shrink-0 rounded text-blue-600 focus:ring-blue-500 ${
                  paketConsentError ? 'border-red-500 ring-2 ring-red-300' : 'border-gray-300'
                }`}
              />
              <span className="text-xs font-medium leading-relaxed text-gray-800">
                {t.widerruf_consent_label_paket}
              </span>
            </label>
            {paketConsentError && (
              <p
                role="alert"
                className="mt-2 text-xs font-semibold leading-relaxed text-red-700"
              >
                {paketConsentError.msg}
              </p>
            )}
          </div>
        )}

        <div className="mt-3">
          <BillingCountryField value={billingCountry} onChange={setBillingCountry} />
        </div>

        {paketError && (
          <p className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {paketError}
          </p>
        )}

        <p className="mt-3 text-xs text-gray-400">{t.bildpaket_hinweis}</p>
      </div>

      {/* Billing History (Phase 8.4b: echte Stripe-Invoices, Testmodus) */}
      <div className="mt-6 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-bold text-gray-900">{t.billing_history_title}</h2>

        {invoices === null && invoicesError === null ? (
          <p className="mt-4 text-sm text-gray-400">{t.common_loading}</p>
        ) : invoicesError && invoices?.length === 0 ? (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
            <p className="text-sm text-amber-800">{t.billing_invoices_error}</p>
          </div>
        ) : invoices && invoices.length === 0 ? (
          <div className="mt-4 flex flex-col items-center justify-center py-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-gray-100">
              <svg
                className="h-5 w-5 text-gray-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={1.5}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                />
              </svg>
            </div>
            <p className="mt-3 text-sm font-medium text-gray-500">
              {t.billing_history_empty}
            </p>
            <p className="mt-1 text-xs text-gray-400">
              {t.billing_history_empty_desc}
            </p>
          </div>
        ) : invoices ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-400">
                  <th className="py-2 pr-4 font-semibold">{t.billing_invoice_date}</th>
                  <th className="py-2 pr-4 font-semibold">{t.billing_invoice_number}</th>
                  <th className="py-2 pr-4 font-semibold">{t.billing_invoice_period}</th>
                  <th className="py-2 pr-4 font-semibold">{t.billing_invoice_amount}</th>
                  <th className="py-2 pr-4 font-semibold">{t.billing_invoice_status}</th>
                  <th className="py-2 font-semibold">{t.billing_invoice_pdf}</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => (
                  <tr key={inv.id} className="border-b border-gray-100 last:border-0">
                    <td className="whitespace-nowrap py-3 pr-4 text-gray-600">
                      {formatDate(new Date(inv.created * 1000), locale)}
                    </td>
                    <td className="py-3 pr-4">
                      <span className="font-medium text-gray-900">
                        {inv.number ?? inv.id.slice(0, 12)}
                      </span>
                      {inv.description ? (
                        <span className="block max-w-[26ch] truncate text-xs text-gray-400">
                          {inv.description}
                        </span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap py-3 pr-4 text-xs text-gray-500">
                      {inv.periodStart
                        ? `${formatDate(new Date(inv.periodStart * 1000), locale)} – ${formatDate(new Date(inv.periodEnd ? inv.periodEnd * 1000 : inv.periodStart * 1000), locale)}`
                        : '—'}
                    </td>
                    <td className="whitespace-nowrap py-3 pr-4 font-medium text-gray-900">
                      {formatMoney(inv.amountPaid, inv.currency, locale)}
                      {/* P2: erstatteter Betrag sichtbar machen (auch Teilerstattung). */}
                      {inv.refunded && (
                        <span className="block text-xs font-normal text-rose-600">
                          {t.billing_invoice_refunded_amount.replace(
                            '%s',
                            formatMoney(inv.amountRefunded, inv.currency, locale),
                          )}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-3 pr-4">
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${invoiceStatusClass(inv)}`}
                      >
                        {invoiceStatusLabel(inv)}
                      </span>
                    </td>
                    <td className="py-3">
                      {inv.hostedInvoiceUrl ? (
                        <a
                          href={inv.hostedInvoiceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs font-semibold text-gray-600 transition-all hover:bg-gray-100"
                        >
                          <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                          </svg>
                          {t.billing_invoice_pdf}
                        </a>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      {/* Stripe not configured warning */}
      {!stripeReady && (
        <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-center">
          <span className="inline-flex items-center gap-2 text-sm text-amber-800">
            <span>⚡</span>
            <span>
              {t.billing_stripe_pending}
            </span>
          </span>
        </div>
      )}

      {/* Error display */}
      {error && (
        <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-center">
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}
    </div>
  );
}