import { ROBOTS_PUBLIC, seoHead } from "~/lib/seo";
import { createFileRoute, Link } from '@tanstack/react-router';
import { useState, useEffect, useRef } from 'react';
import { useUser } from '@clerk/clerk-react';
import {
  getUserSubscription,
  setUserSubscription,
  isStripeConfigured,
} from '~/store/subscriptions';
import { createCheckoutSession } from '~/stripe/checkout';
import {
  WIDERRUF_CONSENT_VERSION,
  WIDERRUF_CONSENT_VERSION_PAKET,
} from '~/stripe/checkout-consent';
import { BILDPAKETE } from '~/lib/bildpaket';
import { paketEinheiten } from '~/lib/kampagne/paket';
import { PRO_LIMIT } from '~/lib/plan-limits';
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

/** Anzeige-Preis aus Cent — identisch zu `/app/billing` (eine Formatierung). */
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

function PricingPage() {
  const { t, locale } = useTranslation();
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
  const [stripeConfigured, setStripeConfigured] = useState<boolean | null>(null);
  // ENTWURF 2026-10-24: Zustimmung zum vorzeitigen Beginn der Leistung
  // (§§ 356 Abs. 4/5, 357a Abs. 1 BGB). Startwert false = nicht zugestimmt.
  const [consentChecked, setConsentChecked] = useState(false);
  // Owner-Auftrag 2026-12-03/23: der lange Widerrufs-Wortlaut (§ 356 BGB)
  // liegt hinter „Details anzeigen" (Standard: zu), damit der Kauf-Button auf
  // dem Handy ohne Scrollen sichtbar ist. Der kurze Zustimmungssatz bleibt
  // immer sichtbar.
  const [consentDetailsOpen, setConsentDetailsOpen] = useState(false);
  // Fail-closed-Default true: solange der Server den Modus nicht gemeldet hat,
  // wird die Zustimmung verlangt (nicht stillschweigend weggelassen).
  const [consentRequired, setConsentRequired] = useState(true);
  // DE-Launch-Gate (2026-10-26): Rechnungsland, Default Deutschland. Alles
  // andere blockiert den Kauf-Button (keine Session, kein Stripe-Call).
  const [billingCountry, setBillingCountry] = useState(BILLING_COUNTRY_DE);
  // Einmal-Bildpakete (Owner-Auftrag 2026-12-12): eigener Zustimmungs-Haken,
  // eigener Lade-/Fehlerzustand — der Einmalkauf hat seinen eigenen Wortlaut.
  const [paketConsentChecked, setPaketConsentChecked] = useState(false);
  const [paketDetailsOpen, setPaketDetailsOpen] = useState(false);
  const [paketLoading, setPaketLoading] = useState<string | null>(null);
  const [paketError, setPaketError] = useState<string | null>(null);

  // Owner-Auftrag 2026-12-29: Fehlt das Pflicht-Häkchen, erscheint die rote
  // Meldung direkt am Häkchen (statt nur unten auf der Seite), das Feld wird
  // rot umrandet und angesprungen. Die Rechtslogik bleibt unverändert: ohne
  // Zustimmung wird keine Checkout-Session erzeugt (Server prüft erneut).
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
      // 2026-12-29: Meldung direkt am Häkchen statt nur unten auf der Seite.
      setError(null);
      setConsentError({ msg: t.widerruf_consent_required });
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

  /**
   * Bildpaket kaufen (Owner-Auftrag 2026-12-12): derselbe ServerFn wie auf
   * `/app/billing` (`mode=payment`) und dieselben Riegel (Rechnungsland DE,
   * Widerrufs-Zustimmung mit dem Einmalkauf-Wortlaut). Der Preis kommt aus
   * Stripe (`lookup_key`), nie aus der UI. Ohne Häkchen: keine Session.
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
          // Einmalkauf hat eine eigene Textversion — der Server prüft genau
          // diese Version für `bildpaket_*`.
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
              : t.pricing_error_generic,
      );
    } finally {
      setPaketLoading(null);
    }
  };

  // ENTWURF 2026-10-24: Checkbox „vorzeitiger Beginn" — steht bewusst VOR dem
  // Kauf-Button, damit die Zustimmung vor der Zahlung sichtbar und abwählbar
  // ist (Art. 246a § 1 Abs. 2 EGBGB / § 312j BGB: Informationen vor der
  // Bestellung). Owner-Auftrag 2026-12-03: sichtbar nur der kurze Zustimmungs-
  // satz (zwei Zeilen); der vollständige gesetzliche Wortlaut (label + hint)
  // steht unverändert hinter „Details anzeigen" — dadurch erscheint der
  // Kauf-Button auf dem Handy ohne Scrollen. Die Widerrufsbelehrung bleibt
  // verlinkt.
  const consentBlock =
    userTier === 'pro' || !consentRequired ? null : (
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
            {t.widerruf_consent_label_short}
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

  // Einmalkauf-Wortlaut (Bildpakete): sichtbar nur der kurze Zustimmungssatz,
  // der vollständige §-356-Wortlaut steht hinter „Details anzeigen".
  const paketConsentBlock = !consentRequired ? null : (
    <div
      className={`rounded-xl border p-3 text-left ${
        paketConsentError
          ? 'border-red-400 bg-red-50 ring-2 ring-red-200'
          : 'border-gray-200 bg-gray-50'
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
          {t.widerruf_consent_label_paket_short}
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
      <button
        type="button"
        onClick={() => setPaketDetailsOpen((open) => !open)}
        aria-expanded={paketDetailsOpen}
        className="mt-1.5 text-[11px] font-medium text-blue-600 underline hover:text-blue-700"
      >
        {paketDetailsOpen ? t.widerruf_consent_less : t.widerruf_consent_more}
      </button>
      {paketDetailsOpen && (
        <p className="mt-2 text-[11px] leading-relaxed text-gray-600">
          {t.widerruf_consent_label_paket}
        </p>
      )}
    </div>
  );

  // Pro-Bullet: die Zahl der kompletten 1-Klick-Pakete wird GERECHNET, nicht
  // getippt (Pro-Kontingent / Einheiten je Paket ohne Foto → 40 / 3 = 13).
  // Vorher stand dort „rund 8" — das käme aus 5 Einheiten je Paket und war falsch.
  // Günstigstes Einmal-Paket (Bildpaket 10) — Preis und Bildzahl kommen aus
  // BILDPAKETE, nichts davon steht hier im Code.
  const kleinPaket = BILDPAKETE[0];
  const weiterePakete = BILDPAKETE.slice(1);

  const proFeatures = [
    t.pricing_pro_feature_pakete
      .replace('%d', String(PRO_LIMIT))
      .replace('%d', String(Math.floor(PRO_LIMIT / paketEinheiten(false)))),
    ...t.pricing_pro_features,
  ];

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
      <div className="mx-auto grid max-w-5xl gap-8 md:grid-cols-3">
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
          className="order-1 md:order-1"
        />

        {/* Pro Plan */}
        <PlanCard
          name={t.pricing_pro_name}
          price={isAnnual ? annualPrice : monthlyPrice}
          period={isAnnual ? t.pricing_per_year : t.pricing_per_month}
          description={t.pricing_pro_desc}
          features={proFeatures}
          monthlyNote={
            isAnnual
              ? t.pricing_pro_monthly_note.replace('%d', String(annualMonthlyEquivalent))
              : undefined
          }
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
          className="order-3 md:order-2"
        />

        {/* Günstigstes Einmal-Bildpaket (5,90 €) — auf Augenhöhe mit Free und
            Pro, Werte ausschließlich aus BILDPAKETE. */}
        <PlanCard
          name={t.bildpaket_titel}
          price={kleinPaket.preisCent / 100}
          priceLabel={formatMoney(kleinPaket.preisCent, 'eur', locale)}
          period=""
          description={t.bildpaket_einmalig}
          features={[
            t.bildpaket_bilder.replace('%d', String(kleinPaket.bilder)),
            t.pricing_einmal_pakete.replace(
              '%d',
              String(Math.floor(kleinPaket.bilder / paketEinheiten(false))),
            ),
          ]}
          cta={
            <div>
              {paketConsentBlock}
              <button
                type="button"
                onClick={() => handleBuyPaket(kleinPaket.lookupKey)}
                disabled={
                  paketLoading !== null || isBlockedBillingCountry(billingCountry)
                }
                className={`inline-flex w-full items-center justify-center rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-all ${
                  paketLoading !== null
                    ? 'cursor-wait bg-gray-400'
                    : isBlockedBillingCountry(billingCountry)
                      ? 'cursor-not-allowed bg-gray-400 shadow-none'
                      : 'bg-gray-900 hover:bg-gray-800'
                }`}
              >
                {paketLoading === kleinPaket.lookupKey
                  ? t.billing_redirecting
                  : t.bildpaket_kaufen}
              </button>
            </div>
          }
          highlighted={false}
          className="order-2 md:order-3"
        />
      </div>

      {/* ── Weitere Einmal-Bildpakete (Owner-Auftrag 2026-12-12/23) ──────────
          Das günstigste Paket steht oben neben Free und Pro; hier folgen die
          größeren Pakete — Preis und Einheiten ausschließlich aus BILDPAKETE. */}
      <section className="mx-auto mt-14 max-w-4xl">
        <h2 className="text-center text-xl font-extrabold text-gray-900">
          {t.pricing_einmal_title}
        </h2>
        <p className="mx-auto mt-2 max-w-lg text-center text-sm text-gray-500">
          {t.pricing_einmal_subtitle}
        </p>

        {/* Einmalkauf-Wortlaut (eigene Textversion, s. checkout-consent.ts):
            ohne Häkchen erzeugt `handleBuyPaket` keine Session. */}
        {paketConsentBlock && (
          <div className="mx-auto mt-6 max-w-2xl">{paketConsentBlock}</div>
        )}

        <div className="mx-auto mt-4 grid max-w-2xl gap-4 sm:grid-cols-2">
          {weiterePakete.map((p) => (
            <div
              key={p.lookupKey}
              className="flex flex-col rounded-2xl border border-gray-200 bg-white p-6 shadow-sm"
            >
              <p className="text-3xl font-extrabold text-gray-900">
                {formatMoney(p.preisCent, 'eur', locale)}
              </p>
              <p className="mt-1 text-sm font-semibold text-gray-700">
                {t.bildpaket_bilder.replace('%d', String(p.bilder))}
              </p>
              {/* Gerechnet aus den Einheiten des Pakets und den Einheiten eines
                  kompletten 1-Klick-Pakets ohne Foto (3) — nicht getippt. */}
              <p className="mt-1 text-xs text-gray-500">
                {t.pricing_einmal_pakete.replace(
                  '%d',
                  String(Math.floor(p.bilder / paketEinheiten(false))),
                )}
              </p>
              <p className="mt-1 text-xs text-gray-400">{t.bildpaket_einmalig}</p>
              <button
                type="button"
                onClick={() => handleBuyPaket(p.lookupKey)}
                disabled={
                  paketLoading !== null || isBlockedBillingCountry(billingCountry)
                }
                className={`mt-4 inline-flex w-full items-center justify-center rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-all ${
                  paketLoading !== null
                    ? 'cursor-wait bg-gray-400'
                    : isBlockedBillingCountry(billingCountry)
                      ? 'cursor-not-allowed bg-gray-400 shadow-none'
                      : 'bg-gray-900 hover:bg-gray-800'
                }`}
              >
                {paketLoading === p.lookupKey
                  ? t.billing_redirecting
                  : t.bildpaket_kaufen}
              </button>
            </div>
          ))}
        </div>

        {paketError && (
          <p className="mx-auto mt-3 max-w-2xl rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-center text-xs text-red-700">
            {paketError}
          </p>
        )}

        <div className="mt-5 text-center">
          <p className="text-xs text-gray-500">{t.pricing_einmal_note}</p>
          {/* Derselbe Endpreis-Hinweis wie im Rechnungsland-Feld (§ 19 UStG). */}
          <p className="mt-1 text-xs text-gray-500">{t.pricing_vat_note}</p>
        </div>
      </section>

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
  betaPriceNote,
  priceLabel,
  className = '',
}: {
  name: string;
  price: number;
  priceLabel?: string;
  period: string;
  description: string;
  features: readonly string[];
  cta: React.ReactNode;
  highlighted: boolean;
  badge?: string;
  monthlyNote?: string;
  betaPriceNote?: string;
  className?: string;
}) {
  return (
    <div
      className={`relative flex flex-col rounded-2xl border-2 bg-white p-6 sm:p-8 shadow-sm transition-all ${
        highlighted
          ? 'border-blue-400 ring-2 ring-blue-100 shadow-xl shadow-blue-100'
          : 'border-gray-200'
      } ${className}`}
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
          {priceLabel ?? `${price} €`}
        </span>
        <span className="text-sm text-gray-500">{period}</span>
      </div>
      {betaPriceNote && (
        <p className="mt-2 text-xs font-semibold text-emerald-700">{betaPriceNote}</p>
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