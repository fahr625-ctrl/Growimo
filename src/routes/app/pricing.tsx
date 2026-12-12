import { ROBOTS_PUBLIC, seoHead } from "~/lib/seo";
import { createFileRoute, Link } from '@tanstack/react-router';
import { useState, useEffect } from 'react';
import { useUser } from '@clerk/clerk-react';
import {
  getUserSubscription,
  setUserSubscription,
  isStripeConfigured,
} from '~/store/subscriptions';
import { createCheckoutSession } from '~/stripe/checkout';
import { WIDERRUF_CONSENT_VERSION } from '~/stripe/checkout-consent';
import {
  BILLING_COUNTRY_DE,
  BillingCountryField,
  isBlockedBillingCountry,
} from '~/components/BillingCountryField';
import { getSubscriptionStatus } from '~/stripe/subscription';
import { useTranslation } from '~/i18n';
import { track } from '~/lib/tracking-client';

export const Route = createFileRoute('/app/pricing')({
  head: () =>
    seoHead({
      titleKey: 'meta_app_pricing_title',
      robots: ROBOTS_PUBLIC,
      canonical: '/app/pricing',
    }),
  component: PricingPage,
});

function PricingPage() {
  const { t } = useTranslation();
  const [isAnnual, setIsAnnual] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  let userId = 'anonymous';
  try {
    const { user } = useUser();
    userId = user?.id ?? 'anonymous';
  } catch {
    // useUser may fail if Clerk is not configured
  }

  // Server-verifizierter Abo-/Beta-/Stripe-Status (Phase 8.3). Start vom
  // Client-Store (bisheriges Verhalten), dann Refresh aus der DB.
  const initialSub = (() => {
    try {
      return getUserSubscription(userId);
    } catch {
      return { tier: 'free' as const, status: 'active' as const, userId };
    }
  })();
  const [userTier, setUserTier] = useState<'free' | 'pro'>(initialSub.tier);
  const [isBeta, setIsBeta] = useState(false);
  const [stripeConfigured, setStripeConfigured] = useState<boolean | null>(null);
  // ENTWURF 2026-10-24: Zustimmung zum vorzeitigen Beginn der Leistung
  // (§§ 356 Abs. 4/5, 357a Abs. 1 BGB). Startwert false = nicht zugestimmt.
  const [consentChecked, setConsentChecked] = useState(false);
  // Owner-Auftrag 2026-12-03: der lange Widerrufs-Wortlaut liegt hinter
  // „Mehr anzeigen" (Standard: zu), damit der Kauf-Button auf dem Handy früher
  // sichtbar ist. Der kurze Zustimmungssatz bleibt immer sichtbar.
  const [consentDetailsOpen, setConsentDetailsOpen] = useState(false);
  // Fail-closed-Default true: solange der Server den Modus nicht gemeldet hat,
  // wird die Zustimmung verlangt (nicht stillschweigend weggelassen).
  const [consentRequired, setConsentRequired] = useState(true);
  // DE-Launch-Gate (2026-10-26): Rechnungsland, Default Deutschland. Alles
  // andere blockiert den Kauf-Button (keine Session, kein Stripe-Call).
  const [billingCountry, setBillingCountry] = useState(BILLING_COUNTRY_DE);

  useEffect(() => {
    let cancelled = false;
    getSubscriptionStatus()
      .then((status) => {
        if (cancelled) return;
        if (status.signedIn && userId !== 'anonymous') {
          setUserSubscription(userId, {
            userId,
            tier: status.tier,
            status: status.status,
            stripeCustomerId: status.stripeCustomerId,
            stripeSubscriptionId: status.stripeSubscriptionId,
            currentPeriodEnd: status.currentPeriodEnd
              ? new Date(status.currentPeriodEnd)
              : undefined,
          });
          setUserTier(status.tier);
        }
        setIsBeta(status.isBeta);
        if (status.earlyStartConsentRequired !== undefined) {
          setConsentRequired(status.earlyStartConsentRequired);
        }
        if (status.stripeConfigured !== undefined) setStripeConfigured(status.stripeConfigured);
      })
      .catch(() => {
        // kein Key/Session → bisheriges Verhalten (Store-Fallback), Hinweis unten
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const stripeReady = stripeConfigured ?? isStripeConfigured();

  const monthlyPrice = 19;
  const annualPrice = 190;
  const annualMonthlyEquivalent = Math.round(annualPrice / 12);
  // Server-side beta-tracking (additive): pricing page opened.
  useEffect(() => { track('package_or_pricing_opened', userId === 'anonymous' ? undefined : userId, { page: 'pricing' }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const handleUpgrade = async () => {
    track('upgrade_clicked', userId === 'anonymous' ? undefined : userId, { source: 'pricing' });
    if (!stripeReady) return;
    // DE-Launch-Gate (2026-10-26): kein Kauf ohne Rechnungsadresse in DE.
    // Der Server prüft dasselbe noch einmal (assertDeBillingCountry) und der
    // Webhook ein drittes Mal (cancel + Erstattung) — hier nur die Meldung.
    if (isBlockedBillingCountry(billingCountry)) {
      setError(t.pricing_billing_country_blocked);
      return;
    }
    // ENTWURF 2026-10-24: Ohne Zustimmung wird gar nicht erst angefragt.
    // Der Server prüft dasselbe noch einmal (fail-closed) — die Vorprüfung
    // hier ist nur die bessere Fehlermeldung, nie die einzige Prüfung.
    if (consentRequired && !consentChecked) {
      setError(t.widerruf_consent_required);
      return;
    }
    setIsLoading(true);
    setError(null);

    try {
      const result = await createCheckoutSession({
        data: {
          userId,
          priceLookupKey: isAnnual ? 'pro_yearly' : 'pro_monthly',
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
              : t.pricing_error_generic,
      );
    } finally {
      setIsLoading(false);
    }
  };

  // ENTWURF 2026-10-24: Checkbox „vorzeitiger Beginn" — steht bewusst VOR dem
  // Kauf-Button, damit die Zustimmung vor der Zahlung sichtbar und abwählbar
  // ist (Art. 246a § 1 Abs. 2 EGBGB / § 312j BGB: Informationen vor der
  // Bestellung). Owner-Auftrag 2026-12-03: sichtbar nur der kurze Zustimmungs-
  // satz (zwei Zeilen); der vollständige gesetzliche Wortlaut (label + hint)
  // steht unverändert hinter „Mehr anzeigen" — dadurch erscheint der Kauf-Button
  // auf dem Handy deutlich früher. Die Widerrufsbelehrung bleibt verlinkt.
  const consentBlock =
    userTier === 'pro' || !consentRequired ? null : (
      <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3 text-left">
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={consentChecked}
            onChange={(e) => setConsentChecked(e.target.checked)}
            className="mt-0.5 h-4 w-4 flex-shrink-0 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          />
          <span className="text-xs font-medium leading-relaxed text-gray-800">
            {t.widerruf_consent_label_short}
          </span>
        </label>
        <button
          type="button"
          onClick={() => setConsentDetailsOpen((open) => !open)}
          aria-expanded={consentDetailsOpen}
          className="mt-1.5 text-[11px] font-medium text-blue-600 underline hover:text-blue-700"
        >
          {consentDetailsOpen ? t.widerruf_consent_less : t.widerruf_consent_more}
        </button>
        {consentDetailsOpen && (
          <div className="mt-2">
            <p className="text-[11px] leading-relaxed text-gray-600">
              {t.widerruf_consent_label}
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-gray-500">
              {t.widerruf_consent_hint}
            </p>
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
        )}
      </div>
    );

  return (
    <div>
      {/* Header */}
      <div className="mb-10 text-center">
        <h1 className="text-3xl font-extrabold text-gray-900">{t.pricing_title}</h1>
        <p className="mt-3 text-base text-gray-500 max-w-md mx-auto">
          {t.pricing_subtitle}
        </p>
      </div>

      {/* Annual toggle */}
      <div className="mb-10 flex items-center justify-center gap-3">
        <span
          className={`text-sm font-medium ${
            !isAnnual ? 'text-gray-900' : 'text-gray-400'
          }`}
        >
          {t.pricing_monthly}
        </span>
        <button
          type="button"
          onClick={() => setIsAnnual(!isAnnual)}
          className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${
            isAnnual
              ? 'bg-gradient-to-r from-blue-500 to-purple-600'
              : 'bg-gray-300'
          }`}
        >
          <span
            className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
              isAnnual ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
        <span
          className={`text-sm font-medium ${
            isAnnual ? 'text-gray-900' : 'text-gray-400'
          }`}
        >
          {t.pricing_yearly}{' '}
          <span className="ml-1 inline-flex items-center rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">
            {t.pricing_save}
          </span>
        </span>
      </div>

      {/* Plan cards */}
      <div className="mx-auto grid max-w-4xl gap-8 md:grid-cols-2">
        {/* Free Plan */}
        <PlanCard
          name={t.pricing_free_name}
          price={0}
          period={isAnnual ? t.pricing_per_year : t.pricing_per_month}
          description={t.pricing_free_desc}
          features={t.pricing_free_features}
          cta={
            userTier === 'free' ? (
              <span className="inline-flex w-full items-center justify-center rounded-xl border-2 border-blue-200 bg-blue-50 px-6 py-3 text-sm font-semibold text-blue-700">
                {t.pricing_free_current}
              </span>
            ) : null
          }
          highlighted={false}
        />

        {/* Pro Plan */}
        <PlanCard
          name={t.pricing_pro_name}
          price={isAnnual ? annualPrice : monthlyPrice}
          period={isAnnual ? t.pricing_per_year : t.pricing_per_month}
          description={t.pricing_pro_desc}
          features={t.pricing_pro_features}
          monthlyNote={
            isAnnual
              ? t.pricing_pro_monthly_note.replace('%d', String(annualMonthlyEquivalent))
              : undefined
          }
          betaBadge={isBeta ? t.pricing_beta_badge : undefined}
          betaPriceNote={t.pricing_pro_beta_price_note}
          cta={
            <div>
              {userTier === 'pro' ? null : (
                <BillingCountryField
                  value={billingCountry}
                  onChange={setBillingCountry}
                />
              )}
              {consentBlock}
              {userTier === 'pro' ? (
              <Link
                to="/app/billing"
                className="inline-flex w-full items-center justify-center rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-200 transition-all hover:from-blue-700 hover:to-purple-700 hover:shadow-xl"
              >
                {t.pricing_pro_manage}
              </Link>
            ) : (
              <button
                type="button"
                onClick={handleUpgrade}
                disabled={isLoading || isBlockedBillingCountry(billingCountry)}
                className={`inline-flex w-full items-center justify-center rounded-xl px-6 py-3 text-sm font-semibold text-white shadow-lg transition-all ${
                  isLoading
                    ? 'cursor-wait bg-blue-400'
                    : isBlockedBillingCountry(billingCountry)
                      ? 'cursor-not-allowed bg-gray-400 shadow-none'
                      : 'bg-gradient-to-r from-blue-600 to-purple-600 shadow-blue-200 hover:from-blue-700 hover:to-purple-700 hover:shadow-xl'
                }`}
              >
                {isLoading ? (
                  <span className="flex items-center gap-2">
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
                    {t.auth_redirecting}
                  </span>
                ) : (
                  t.pricing_pro_upgrade
                )}
              </button>
              )}
            </div>
          }
          highlighted={true}
          badge={t.pricing_popular}
        />
      </div>

      {/* Stripe not configured warning */}
      {!stripeReady && (
        <div className="mx-auto mt-8 max-w-2xl rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-center">
          <span className="inline-flex items-center gap-2 text-sm text-amber-800">
            <span>⚡</span>
            <span>{t.pricing_stripe_pending}</span>
          </span>
        </div>
      )}

      {/* Error display */}
      {error && (
        <div className="mx-auto mt-4 max-w-2xl rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-center">
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}
    </div>
  );
}

// ── Plan Card ──────────────────────────────────────────────────────────────────

function PlanCard({
  name,
  price,
  period,
  description,
  features,
  cta,
  highlighted,
  badge,
  monthlyNote,
  betaBadge,
  betaPriceNote,
}: {
  name: string;
  price: number;
  period: string;
  description: string;
  features: readonly string[];
  cta: React.ReactNode;
  highlighted: boolean;
  badge?: string;
  monthlyNote?: string;
  betaBadge?: string;
  betaPriceNote?: string;
}) {
  return (
    <div
      className={`relative flex flex-col rounded-2xl border-2 bg-white p-8 shadow-sm transition-all ${
        highlighted
          ? 'border-blue-400 ring-2 ring-blue-100 shadow-xl shadow-blue-100'
          : 'border-gray-200'
      }`}
    >
      {badge && (
        <div className="absolute -top-3 left-1/2 -translate-x-1/2">
          <span className="inline-flex items-center rounded-full bg-gradient-to-r from-blue-500 to-purple-600 px-4 py-1 text-xs font-bold text-white shadow-md">
            {badge}
          </span>
        </div>
      )}

      <h3 className="text-xl font-bold text-gray-900">{name}</h3>
      <p className="mt-1 text-sm text-gray-500">{description}</p>

      <div className="mt-6 flex items-baseline gap-1">
        <span className="text-4xl font-extrabold text-gray-900">
          {price} €
        </span>
        <span className="text-sm text-gray-500">{period}</span>
      </div>
      {betaPriceNote && (
        <p className="mt-2 text-xs font-semibold text-emerald-700">{betaPriceNote}</p>
      )}
      {betaBadge && (
        <p className="mt-2 inline-flex w-fit items-center rounded-full bg-purple-50 px-2.5 py-0.5 text-xs font-semibold text-purple-700 ring-1 ring-purple-200">
          {betaBadge}
        </p>
      )}
      {monthlyNote && (
        <p className="mt-1 text-xs text-gray-400">{monthlyNote}</p>
      )}

      <ul className="mt-6 flex-1 space-y-3">
        {features.map((feature) => (
          <li key={feature} className="flex items-start gap-3">
            <svg
              className={`mt-0.5 h-4 w-4 flex-shrink-0 ${
                highlighted ? 'text-blue-500' : 'text-emerald-500'
              }`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2.5}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M5 13l4 4L19 7"
              />
            </svg>
            <span className="text-sm text-gray-600">{feature}</span>
          </li>
        ))}
      </ul>

      <div className="mt-8">{cta}</div>
    </div>
  );
}