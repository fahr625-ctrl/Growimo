/**
 * Kontingent-Umstellung (Owner 2026-10-22): Free 3 EINMALIG statt 5/Monat.
 * i18n de/en + UsageStatus.tsx + new-project.tsx (R4-Hinweis).
 * Jede Ersetzung muss exakt 1× treffen — sonst Abbruch ohne Schreiben.
 */
const fs = await import('node:fs');

type Job = { file: string; label: string; from: string; to: string };
const jobs: Job[] = [];

// ═══════════════════════════════════════════════════════════════════════════
// src/i18n/de.ts
// ═══════════════════════════════════════════════════════════════════════════
const DE = 'src/i18n/de.ts';
jobs.push({
  file: DE, label: 'de: landing_pricing_free_features',
  from: `    '5 Generierungen pro Monat',`,
  to: `    '3 kostenlose Generierungen (einmalig)',`,
});
jobs.push({
  file: DE, label: 'de: landing_faq_a2',
  from: `    'Ja! Unser Free-Tarif bietet 5 kostenlose Generierungen pro Monat — ohne Kreditkarte. So kannst du Growimo in Ruhe ausprobieren.',`,
  to: `    'Ja! Unser Free-Tarif enthält 3 kostenlose Generierungen — einmalig pro Konto und ohne Kreditkarte. So kannst du Growimo in Ruhe ausprobieren. Danach brauchst du für weitere KI-Funktionen ein Abo.',`,
});
jobs.push({
  file: DE, label: 'de: billing_free_desc',
  from: `  billing_free_desc: 'Du bist im Free-Tarif mit begrenzten Generierungen (5/Monat).',`,
  to: `  billing_free_desc: 'Du bist im Free-Tarif mit 3 kostenlosen Generierungen (einmalig, kein Monats-Reset).',`,
});
jobs.push({
  file: DE, label: 'de: billing_limit_used_up',
  from: `  billing_limit_used_up: 'Du hast alle deine kostenlosen Generierungen für diesen Monat genutzt.',`,
  to: `  billing_limit_used_up: 'Du hast deine 3 kostenlosen Generierungen aufgebraucht.',`,
});
jobs.push({
  file: DE, label: 'de: usage_limit_desc',
  from: `    'Du hast alle %d kostenlosen Generierungen für diesen Monat genutzt. Mit Pro erhältst du 200 KI-Generierungen pro Monat und den vollen Funktionsumfang von Growimo.',`,
  to: `    'Du hast alle %d kostenlosen Generierungen genutzt. Mit Pro erhältst du 200 KI-Generierungen pro Monat und den vollen Funktionsumfang von Growimo.',`,
});
jobs.push({
  file: DE, label: 'de: usage_limit_alert (kein "unbegrenzt")',
  from: `  usage_limit_alert: 'Limit erreicht. Wechsle zu Pro für unbegrenzte Generierungen.',`,
  to: `  usage_limit_alert: 'Limit erreicht. Wechsle zu Pro für 200 Generierungen pro Monat.',`,
});
jobs.push({
  file: DE, label: 'de: usage_limit_exhausted',
  from: `  // Phase 8.2 — serverseitiges Monatslimit (Free 5 / Pro 200, ab 2026-09-12).
  usage_limit_exhausted: 'Dein monatliches Limit ist aufgebraucht (5/Monat im Free-Plan). Upgrade für 200 pro Monat.',`,
  to: `  // Phase 8.2 — serverseitiges Limit. Owner-Entscheidung 2026-10-22: Free ist
  // EINMALIG (3, kein Monats-Reset), Pro bleibt 200/Monat.
  usage_limit_exhausted: 'Deine 3 kostenlosen Generierungen sind aufgebraucht. Für weitere brauchst du ein Abo (Pro 19 €/Monat).',`,
});
jobs.push({
  file: DE, label: 'de: usage_banner_title(_free)',
  from: `  usage_banner_title: 'Monatslimit erreicht',`,
  to: `  usage_banner_title: 'Monatslimit erreicht',
  usage_banner_title_free: 'Kostenlose Generierungen aufgebraucht',`,
});
jobs.push({
  file: DE, label: 'de: usage_remaining_free_*',
  from: `  usage_remaining_plural: '%d von %d Generierungen verbleibend',`,
  to: `  usage_remaining_plural: '%d von %d Generierungen verbleibend',
  // Free-Kontingent ist EINMALIG (Owner-Entscheidung 2026-10-22): eigenes
  // Wording, damit der Rest nicht wie ein Monats-Rest klingt.
  usage_remaining_free_singular: '%d von %d kostenloser Generierung verbleibend',
  usage_remaining_free_plural: '%d von %d kostenlosen Generierungen verbleibend',`,
});
jobs.push({
  file: DE, label: 'de: usage_banner_free',
  from: `  usage_banner_free: 'Dein Free-Kontingent ist aufgebraucht. Mit Pro erhältst du 200 Generierungen pro Monat.',`,
  to: `  usage_banner_free: 'Deine 3 kostenlosen Generierungen sind einmalig aufgebraucht. Mit Pro erhältst du 200 Generierungen pro Monat.',`,
});
jobs.push({
  file: DE, label: 'de: quota_subscription_required',
  from: `  usage_banner_plans: 'Pläne ansehen',`,
  to: `  usage_banner_plans: 'Pläne ansehen',
  // R4 (Owner-Entscheidung 2026-10-22): sichtbarer Hinweis im Strategie-/
  // Paket-/Stream-Lauf, wenn das Kontingent erschöpft ist (vorher nur Konsole).
  quota_subscription_required:
    'Kontingent erschöpft — für weitere Generierungen ist ein Abo nötig (Pro 19 €/Monat).',`,
});
jobs.push({
  file: DE, label: 'de: cta_banner_benefit1',
  from: `  cta_banner_benefit1: 'Kostenloser Plan mit 5 Generierungen pro Monat',`,
  to: `  cta_banner_benefit1: 'Kostenloser Plan mit 3 Generierungen (einmalig)',`,
});
jobs.push({
  file: DE, label: 'de: faq_a5',
  from: `  faq_a5: 'Der Free-Tarif ist dauerhaft kostenlos und enthält 5 Generierungen pro Monat. Der Pro-Tarif kostet 19 € pro Monat (Jahresplan 190 €) und enthält 200 Generierungen. Für den Free-Tarif brauchst du keine Kreditkarte.',`,
  to: `  faq_a5: 'Der Free-Tarif enthält 3 kostenlose Generierungen — einmalig pro Konto, ohne Kreditkarte. Der Pro-Tarif kostet 19 € pro Monat (Jahresplan 190 €) und enthält 200 Generierungen pro Monat.',`,
});
jobs.push({
  file: DE, label: 'de: beta_benefit1_text',
  from: `  beta_benefit1_text: 'Im Free-Tarif erstellst du 5 Generierungen pro Monat — ohne Kreditkarte.',`,
  to: `  beta_benefit1_text: 'Im Free-Tarif erstellst du 3 Generierungen (einmalig) — ohne Kreditkarte.',`,
});

// ═══════════════════════════════════════════════════════════════════════════
// src/i18n/en.ts
// ═══════════════════════════════════════════════════════════════════════════
const EN = 'src/i18n/en.ts';
jobs.push({
  file: EN, label: 'en: landing_pricing_free_features',
  from: `    '5 generations per month',`,
  to: `    '3 free generations (one-time)',`,
});
jobs.push({
  file: EN, label: 'en: landing_faq_a2',
  from: `    'Yes! Our Free plan offers 5 free generations per month — no credit card required. This lets you try Growimo at your own pace.',`,
  to: `    'Yes! Our Free plan includes 3 free generations — one-time per account and no credit card required. This lets you try Growimo at your own pace. After that, a subscription is needed for further AI features.',`,
});
jobs.push({
  file: EN, label: 'en: billing_free_desc',
  from: `  billing_free_desc: 'You are on the Free plan with limited generations (5/month).',`,
  to: `  billing_free_desc: 'You are on the Free plan with 3 free generations (one-time, no monthly reset).',`,
});
jobs.push({
  file: EN, label: 'en: billing_limit_used_up',
  from: `  billing_limit_used_up: 'You have used up all your free generations for this month.',`,
  to: `  billing_limit_used_up: 'You have used up your 3 free generations.',`,
});
jobs.push({
  file: EN, label: 'en: usage_limit_desc',
  from: `    'You have used all %d free generations for this month. With Pro you get 200 AI generations per month and the full Growimo feature set.',`,
  to: `    'You have used all %d free generations. With Pro you get 200 AI generations per month and the full Growimo feature set.',`,
});
jobs.push({
  file: EN, label: 'en: usage_limit_alert (no "unlimited")',
  from: `  usage_limit_alert: 'Limit reached. Upgrade to Pro for unlimited generations.',`,
  to: `  usage_limit_alert: 'Limit reached. Upgrade to Pro for 200 generations per month.',`,
});
jobs.push({
  file: EN, label: 'en: usage_limit_exhausted',
  from: `  // Phase 8.2 — server-side monthly limit (Free 5 / Pro 200, since 2026-09-12).
  usage_limit_exhausted: 'Your monthly limit is used up (5/month on the Free plan). Upgrade for 200 per month.',`,
  to: `  // Phase 8.2 — server-side limit. Owner decision 2026-10-22: Free is ONE-TIME
  // (3, no monthly reset), Pro stays 200/month.
  usage_limit_exhausted: 'Your 3 free generations are used up. For more you need a subscription (Pro €19/month).',`,
});
jobs.push({
  file: EN, label: 'en: usage_banner_title(_free)',
  from: `  usage_banner_title: 'Monthly limit reached',`,
  to: `  usage_banner_title: 'Monthly limit reached',
  usage_banner_title_free: 'Free generations used up',`,
});
jobs.push({
  file: EN, label: 'en: usage_remaining_free_*',
  from: `  usage_remaining_plural: '%d of %d generations remaining',`,
  to: `  usage_remaining_plural: '%d of %d generations remaining',
  // The Free quota is ONE-TIME (owner decision 2026-10-22): own wording so the
  // remaining counter does not read like a monthly allowance.
  usage_remaining_free_singular: '%d of %d free generation remaining',
  usage_remaining_free_plural: '%d of %d free generations remaining',`,
});
jobs.push({
  file: EN, label: 'en: usage_banner_free',
  from: `  usage_banner_free: 'Your free quota is used up. With Pro you get 200 generations per month.',`,
  to: `  usage_banner_free: 'Your 3 free generations are used up (one-time). With Pro you get 200 generations per month.',`,
});
jobs.push({
  file: EN, label: 'en: quota_subscription_required',
  from: `  usage_banner_plans: 'View plans',`,
  to: `  usage_banner_plans: 'View plans',
  // R4 (owner decision 2026-10-22): visible notice in the strategy/package/
  // stream run when the quota is exhausted (previously console only).
  quota_subscription_required:
    'Quota exhausted — a subscription is required for more generations (Pro €19/month).',`,
});
jobs.push({
  file: EN, label: 'en: cta_banner_benefit1',
  from: `  cta_banner_benefit1: 'Free plan with 5 generations per month',`,
  to: `  cta_banner_benefit1: 'Free plan with 3 generations (one-time)',`,
});
jobs.push({
  file: EN, label: 'en: faq_a5',
  from: `  faq_a5: 'The Free plan is free forever and includes 5 generations per month. The Pro plan costs €19 per month (€190 per year) and includes 200 generations. No credit card is needed for the Free plan.',`,
  to: `  faq_a5: 'The Free plan includes 3 free generations — one-time per account, no credit card needed. The Pro plan costs €19 per month (€190 per year) and includes 200 generations per month.',`,
});
jobs.push({
  file: EN, label: 'en: beta_benefit1_text',
  from: `  beta_benefit1_text: 'On the Free plan you create 5 generations per month — no credit card needed.',`,
  to: `  beta_benefit1_text: 'On the Free plan you create 3 generations (one-time) — no credit card needed.',`,
});

// ═══════════════════════════════════════════════════════════════════════════
// src/components/UsageStatus.tsx
// ═══════════════════════════════════════════════════════════════════════════
const US = 'src/components/UsageStatus.tsx';
jobs.push({
  file: US, label: 'UsageStatus: Header-Kommentar',
  from: `// Zeigt dem angemeldeten Nutzer sein Monatskontingent (Free 5 / Pro 200):`,
  to: `// Zeigt dem angemeldeten Nutzer sein Kontingent (Free 3 EINMALIG / Pro 200
// pro Monat — Owner-Entscheidung 2026-10-22):`,
});
jobs.push({
  file: US, label: 'UsageStatus: Rest-Text free/pro',
  from: `  const remainingText =
    usage.remaining === 1
      ? t.usage_remaining_singular
        .replace('%d', String(usage.remaining))
        .replace('%d', String(usage.limit))
      : t.usage_remaining_plural
        .replace('%d', String(usage.remaining))
        .replace('%d', String(usage.limit));`,
  to: `  // Free (Owner-Entscheidung 2026-10-22): eigenes Wording („X von 3
  // kostenlosen Generierungen"), weil das Kontingent einmalig ist. Pro bleibt
  // unverändert („X von 200 Generierungen verbleibend").
  const remainingTemplate =
    usage.planTier === 'free'
      ? usage.remaining === 1
        ? t.usage_remaining_free_singular
        : t.usage_remaining_free_plural
      : usage.remaining === 1
        ? t.usage_remaining_singular
        : t.usage_remaining_plural;
  const remainingText = remainingTemplate
    .replace('%d', String(usage.remaining))
    .replace('%d', String(usage.limit));`,
});
jobs.push({
  file: US, label: 'UsageStatus: Banner-Titel free',
  from: `                {t.usage_banner_title} <span className="font-semibold">{countLabel}</span>`,
  to: `                {usage.planTier === 'free' ? t.usage_banner_title_free : t.usage_banner_title}{' '}
                <span className="font-semibold">{countLabel}</span>`,
});

// ═══════════════════════════════════════════════════════════════════════════
// src/routes/app/new-project.tsx
// ═══════════════════════════════════════════════════════════════════════════
const NP = 'src/routes/app/new-project.tsx';
jobs.push({
  file: NP, label: 'new-project: FREE_LIMIT_FALLBACK 5→3',
  from: `  const FREE_LIMIT_FALLBACK = 5;`,
  to: `  // Owner-Entscheidung 2026-10-22: Free = 3 Generierungen EINMALIG (kein
  // Monats-Reset). Nur Anzeige-Fallback — die Autorität ist der Server-Guard.
  const FREE_LIMIT_FALLBACK = 3;`,
});
jobs.push({
  file: NP, label: 'new-project: Quota-State',
  from: `  // Upsell modal for usage limits
  const [showUpsell, setShowUpsell] = useState(false);`,
  to: `  // Upsell modal for usage limits
  const [showUpsell, setShowUpsell] = useState(false);

  // R4 (Owner-Entscheidung 2026-10-22): sichtbarer Hinweis, wenn das
  // (einmalige) Kontingent erschöpft ist — vorher landete das nur in der Konsole.
  const [quotaNotice, setQuotaNotice] = useState(false);`,
});
jobs.push({
  file: NP, label: 'new-project: Quota-State zurücksetzen',
  from: `    const uid = user?.id ?? 'anonymous';
    setErrorMessage(null);

    // Check usage limits`,
  to: `    const uid = user?.id ?? 'anonymous';
    setErrorMessage(null);
    setQuotaNotice(false);

    // Check usage limits`,
});
jobs.push({
  file: NP, label: 'new-project: R4 Stream-Fehler',
  from: `            // Isolated: mark only this channel card, keep the rest running.
            console.error('Channel generation failed (stream):', event.stepId, event.message);`,
  to: `            // Isolated: mark only this channel card, keep the rest running.
            // R4 (Owner 2026-10-22): Ein erschöpftes Kontingent darf nicht nur in
            // der Konsole landen — der Nutzer bekommt den sichtbaren Abo-Hinweis.
            if (isQuotaExhaustedMessage(event.message)) setQuotaNotice(true);
            console.error('Channel generation failed (stream):', event.stepId, event.message);`,
});
jobs.push({
  file: NP, label: 'new-project: R4 Fehlerpfad',
  from: `      const message = t.common_unknown_error;
      setResults([]);
      setErrorMessage(message);`,
  to: `      setResults([]);
      // R4 (Owner 2026-10-22): Kontingent-Fehler bekommen den sichtbaren
      // Abo-Hinweis statt der generischen „Unbekannter Fehler"-Meldung.
      if (isQuotaExhaustedError(error)) {
        setQuotaNotice(true);
        setErrorMessage(null);
      } else {
        setErrorMessage(t.common_unknown_error);
      }`,
});
jobs.push({
  file: NP, label: 'new-project: R4 Helfer',
  from: `import { analyticsChannelForContentType } from '~/lib/analytics';`,
  to: `import { analyticsChannelForContentType } from '~/lib/analytics';

/**
 * R4 (Owner-Entscheidung 2026-10-22): Erkennung eines erschöpften Kontingents
 * am Fehlertext. Der Server (usage-guard → usageLimitMessage) liefert für Free
 * und Pro je eine feste Formulierung in der Nutzersprache; beide enthalten
 * „aufgebraucht" bzw. „used up". Der Stream-Pfad verpackt den UsageLimitError
 * als Kanal-\`error\`-Event (message = derselbe Text). Diese Prüfung dient NUR
 * der Anzeige — die Sperre selbst entscheidet der Server (fail-closed).
 */
function isQuotaExhaustedMessage(msg: unknown): boolean {
  if (typeof msg !== 'string' || msg.length === 0) return false;
  const s = msg.toLowerCase();
  return s.includes('aufgebraucht') || s.includes('used up');
}

/** Wie oben, aber auch für ServerFn-Fehler mit Details in .cause/.data. */
function isQuotaExhaustedError(err: unknown): boolean {
  if (isQuotaExhaustedMessage(err instanceof Error ? err.message : err)) return true;
  try {
    if (!err || typeof err !== 'object') return false;
    const e = err as { message?: unknown; cause?: unknown; data?: unknown };
    return isQuotaExhaustedMessage(
      JSON.stringify({ message: e.message, cause: e.cause, data: e.data }),
    );
  } catch {
    return false;
  }
}`,
});
jobs.push({
  file: NP, label: 'new-project: R4 Banner',
  from: `      {/* Upsell Modal */}`,
  to: `      {/* R4 (Owner-Entscheidung 2026-10-22): sichtbarer Kontingent-Hinweis im
          Strategie-/Paket-/Stream-Lauf (vorher nur Konsole). */}
      {quotaNotice && (
        <div
          role="status"
          aria-live="polite"
          className="mb-6 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-sm font-semibold text-amber-900">{t.quota_subscription_required}</p>
          <Link
            to="/app/pricing"
            className="inline-flex shrink-0 items-center justify-center rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-all hover:bg-amber-700"
          >
            {t.usage_banner_upgrade}
          </Link>
        </div>
      )}

      {/* Upsell Modal */}`,
});

// ── Ausführen ───────────────────────────────────────────────────────────────
const cache = new Map<string, string>();
for (const j of jobs) {
  let src = cache.get(j.file) ?? fs.readFileSync(j.file, 'utf8');
  const n = src.split(j.from).length - 1;
  if (n !== 1) throw new Error(`${j.label}: erwartet 1 Treffer, gefunden ${n}`);
  cache.set(j.file, src.replace(j.from, j.to));
  console.log(`ok  ${j.label}`);
}
for (const [file, src] of cache) {
  fs.writeFileSync(file, src);
  console.log(`geschrieben: ${file}`);
}
