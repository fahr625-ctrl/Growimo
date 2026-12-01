import { seoHead } from "~/lib/seo";
import { createFileRoute } from '@tanstack/react-router';
import { useState, useEffect, useRef } from 'react';
import { ProtectedRoute } from '~/components/ProtectedRoute';
import BrandProfileToggle from '~/components/BrandProfileToggle';
import { useTranslation } from '~/i18n';
import { trackEvent } from '~/store/analytics';
import { toneLabel } from '~/lib/tones';
import {
  getBrandProfile,
  saveBrandProfile,
  isHexColor,
  BRAND_FONT_STYLES,
  fontStyleToFontId,
  type BrandProfile,
  type BrandFontStyle,
  type BrandTonality,
} from '~/store/brand';
import { brandGet, brandSave } from '~/lib/brand-kit-server';
import { LOGO_ACCEPT, prepareLogo, type LogoErrorCode } from '~/lib/kampagne/logo-client';

export const Route = createFileRoute('/app/brand')({
  head: () => seoHead({ titleKey: 'meta_app_brand_title' }),
  component: BrandPage,
});

function BrandPage() {
  return (
    <ProtectedRoute>
      <BrandContent />
    </ProtectedRoute>
  );
}

const TONE_OPTIONS = [
  { value: '' },
  { value: 'professionell' },
  { value: 'locker' },
  { value: 'emotional' },
  { value: 'frech' },
  { value: 'inspirierend' },
] as const;

const EMPTY_PROFILE: BrandProfile = {
  brandName: '',
  website: '',
  tagline: '',
  tone: '',
  targetAudience: '',
  uniqueSellingPoint: '',
  offerings: '',
  mainGoal: '',
  statusChallenge: '',
  brandColors: '',
  competitors: '',
  products: [],
  avoidTopics: '',
  neverClaim: '',
  brandVoice: '',
  logo: '',
  fontId: '',
  primaryColor: '',
  secondaryColor: '',
  fontStyle: 'modern',
  tonality: 'du',
  enabled: true,
  lastUpdated: '',
};

const FONT_STYLE_LABEL_KEYS = {
  modern: 'brandkit_fontstyle_modern',
  elegant: 'brandkit_fontstyle_elegant',
  verspielt: 'brandkit_fontstyle_verspielt',
} as const;

/**
 * Schriftprobe je Stil — dieselben Familien wie im Renderer (Modern = serifenlos,
 * Elegant = Serife, Verspielt = Comic Neue). Die Systemschriften danach sind nur
 * Rückfall für die Anzeige.
 */
const FONT_STYLE_PREVIEW: Record<BrandFontStyle, string> = {
  modern: 'ui-sans-serif, system-ui, "Segoe UI", Arial, sans-serif',
  elegant: 'Georgia, "Liberation Serif", "Times New Roman", serif',
  verspielt: '"Comic Neue", "Comic Sans MS", "Chalkboard SE", cursive',
};

const LOGO_ERROR_KEYS = {
  logo_type: 'brand_logo_err_type',
  logo_unreadable: 'brand_logo_err_unreadable',
  logo_too_large: 'brand_logo_err_too_large',
} as const;

function BrandContent() {
  const { t } = useTranslation();
  const [profile, setProfile] = useState<BrandProfile>(EMPTY_PROFILE);
  const [saved, setSaved] = useState(false);
  const [hasExisting, setHasExisting] = useState(false);
  const [productsInput, setProductsInput] = useState('');
  // Brand Kit (2026-11-16): Logo-Datei + Meldung
  const [logoError, setLogoError] = useState<LogoErrorCode | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  // Modul 1 (2026-12-01): DB-Sync. `loading` bis der DB-Stand da ist, `saveError`
  // statt eines falschen „Gespeichert", `synced` = DB ist die Quelle.
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [, setSynced] = useState(false);
  // Roh-Eingabe der Hex-Felder: ungültige Zwischenstände werden NICHT ins Profil
  // geschrieben und blockieren das Speichern (kein stilles Übernehmen).
  const [primaryInput, setPrimaryInput] = useState('');
  const [secondaryInput, setSecondaryInput] = useState('');

  const handleLogoFile = async (file: File | null | undefined) => {
    if (!file) return;
    setLogoError(null);
    setLogoBusy(true);
    try {
      const result = await prepareLogo(file);
      if (!result.ok) {
        setLogoError(result.code);
        return;
      }
      setProfile((p) => ({ ...p, logo: result.dataUrl }));
    } finally {
      setLogoBusy(false);
    }
  };

  const applyProfile = (next: BrandProfile) => {
    setProfile(next);
    setProductsInput((next.products || []).join(', '));
    setPrimaryInput(next.primaryColor ?? '');
    setSecondaryInput(next.secondaryColor ?? '');
    setHasExisting(true);
  };

  // Laden: die DB ist die Wahrheit, `localStorage` nur Cache/Fallback.
  // Erstes Lesen ohne DB-Zeile + vorhandenes localStorage-Profil ⇒ das Profil
  // wird EINMALIG hochgeschrieben (Migration, bestehende Profile bleiben so).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const local = getBrandProfile();
      try {
        const remote = await brandGet();
        if (cancelled) return;
        if (remote?.profile) {
          applyProfile(remote.profile);
          saveBrandProfile(remote.profile);
          setSynced(true);
        } else if (local) {
          try {
            const saved = await brandSave({ data: local });
            if (cancelled) return;
            applyProfile(saved.profile);
            saveBrandProfile(saved.profile);
            setSynced(true);
          } catch {
            if (cancelled) return;
            applyProfile(local);
            setSaveError(true);
          }
        }
      } catch {
        // DB nicht erreichbar: das localStorage-Profil bleibt nutzbar.
        if (cancelled) return;
        if (local) applyProfile(local);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const colorInvalid =
    (primaryInput !== '' && !isHexColor(primaryInput)) ||
    (secondaryInput !== '' && !isHexColor(secondaryInput));

  const handleSave = async () => {
    if (colorInvalid) return;
    const productsList = productsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const colorText = [profile.primaryColor, profile.secondaryColor]
      .filter((c) => isHexColor(c))
      .join(', ');
    const toSave: BrandProfile = {
      ...profile,
      products: productsList,
      // Der alte Freitext `brandColors` bleibt die Farbquelle des Pin-Renderers —
      // er wird aus den beiden geprüften Feldern nachgeführt, damit Pin und
      // Brand Kit dieselben Farben zeigen.
      ...(colorText ? { brandColors: colorText } : {}),
    };
    setSaveError(false);
    setSaving(true);
    try {
      const stored = await brandSave({ data: toSave });
      // Nur was nachweislich in der DB steht, gilt als gespeichert.
      applyProfile(stored.profile);
      saveBrandProfile(stored.profile);
      setSynced(true);
      setHasExisting(true);
      setSaved(true);
      try { trackEvent('brand_profile_saved'); } catch { /* ignore */ }
      setTimeout(() => setSaved(false), 3000);
    } catch {
      // Schreibfehler werden EHRLICH gemeldet — kein „Gespeichert" bei Fehler.
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  };

  /** Hex-Feld: gültig ⇒ ins Profil, ungültig ⇒ nur Roh-Eingabe (Fehler sichtbar). */
  const setColor = (which: 'primary' | 'secondary', raw: string) => {
    if (which === 'primary') {
      setPrimaryInput(raw);
      if (raw === '' || isHexColor(raw)) {
        setProfile((p) => ({ ...p, primaryColor: raw === '' ? '' : raw.toLowerCase() }));
      }
    } else {
      setSecondaryInput(raw);
      if (raw === '' || isHexColor(raw)) {
        setProfile((p) => ({ ...p, secondaryColor: raw === '' ? '' : raw.toLowerCase() }));
      }
    }
  };

  return (
    <div>
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl font-extrabold text-gray-900">{t.brand_title}</h1>
        <p className="mt-1 text-sm text-gray-500">{t.brand_subtitle}</p>
      </div>

      {/* Erfolg NUR, wenn die DB-Zeile gelesen zurückkam */}
      {saved && (
        <div className="mb-6 animate-fadeIn rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 shadow-sm">
          {t.brand_saved}
        </div>
      )}

      {/* Ehrliche Fehlermeldung statt eines falschen „Gespeichert" */}
      {saveError && (
        <div className="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800 shadow-sm">
          {t.brandkit_save_failed}
        </div>
      )}

      {loading && (
        <p className="mb-6 text-xs text-gray-400">{t.brandkit_loading}</p>
      )}

      <div className="space-y-6">
        {/* Card 1 — sichtbar: zwei Farben, drei Schriftstile, Anrede (Owner 01.12.) */}
        <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-sm font-bold text-gray-800">
            {t.brandkit_core_section}
          </h2>

          {/* Markenfarben (Modul 1): Picker + Hex-Eingabe, geprüft */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-gray-600">
              {t.brandkit_colors_label}
            </label>
            <p className="mb-2 text-[11px] text-gray-400">{t.brandkit_colors_hint}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {([
                ['primary', t.brandkit_color_primary, primaryInput, profile.primaryColor],
                ['secondary', t.brandkit_color_secondary, secondaryInput, profile.secondaryColor],
              ] as const).map(([which, label, raw, value]) => (
                <div key={which}>
                  <span className="mb-1 block text-[11px] font-semibold text-gray-500">{label}</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      aria-label={label}
                      data-testid={`brand-color-picker-${which}`}
                      value={value || '#000000'}
                      onChange={(e) => setColor(which, e.target.value)}
                      className="h-9 w-12 cursor-pointer rounded-lg border border-gray-200 bg-white p-0.5"
                    />
                    <input
                      type="text"
                      data-testid={`brand-color-hex-${which}`}
                      value={raw}
                      onChange={(e) => setColor(which, e.target.value.trim())}
                      placeholder="#4F46E5"
                      aria-invalid={raw !== '' && !isHexColor(raw)}
                      className={
                        raw !== '' && !isHexColor(raw)
                          ? 'w-full rounded-xl border border-red-400 px-3 py-2.5 font-mono text-sm text-gray-900 transition-all focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20'
                          : 'w-full rounded-xl border border-gray-200 px-3 py-2.5 font-mono text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20'
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
            {colorInvalid && (
              <p className="mt-2 text-[11px] font-medium text-red-600">
                {t.brandkit_color_invalid}
              </p>
            )}
          </div>

          {/* Schriftstil (Modul 1, 2026-12-01): drei benannte Stile mit Probe */}
          <div className="mt-6">
            <label className="mb-1.5 block text-xs font-semibold text-gray-600">
              {t.brandkit_fontstyle_label}
            </label>
            <p className="mb-2 text-[11px] text-gray-400">{t.brandkit_fontstyle_hint}</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {BRAND_FONT_STYLES.map((style) => {
                const active = profile.fontStyle === style;
                return (
                  <button
                    key={style}
                    type="button"
                    aria-pressed={active}
                    data-testid={`brand-fontstyle-${style}`}
                    onClick={() =>
                      setProfile((p) => ({
                        ...p,
                        fontStyle: style,
                        // Die Pin-Schrift folgt der Wahl, damit PNG und ZIP
                        // dieselbe Familie zeigen wie die Probe.
                        fontId: fontStyleToFontId(style),
                      }))
                    }
                    className={
                      active
                        ? 'rounded-xl border border-blue-500 bg-blue-50 px-3 py-2 text-left'
                        : 'rounded-xl border border-gray-200 px-3 py-2 text-left transition-all hover:border-blue-500'
                    }
                  >
                    <span
                      className={
                        active
                          ? 'block text-xs font-semibold text-blue-700'
                          : 'block text-xs font-semibold text-gray-700'
                      }
                    >
                      {t[FONT_STYLE_LABEL_KEYS[style]]}
                    </span>
                    <span
                      className="mt-1 block text-base text-gray-800"
                      style={{ fontFamily: FONT_STYLE_PREVIEW[style] }}
                    >
                      {t.brandkit_fontstyle_preview}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Anrede-Schalter (Modul 1): Du/locker ↔ Sie/professionell */}
          <div className="mt-6">
            <label className="mb-1.5 block text-xs font-semibold text-gray-600">
              {t.brandkit_tonality_label}
            </label>
            <div className="flex flex-wrap gap-2" role="group">
              {(['du', 'sie'] as BrandTonality[]).map((value) => {
                const active = profile.tonality === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    data-testid={`brand-tonality-${value}`}
                    onClick={() => setProfile((p) => ({ ...p, tonality: value }))}
                    className={
                      active
                        ? 'rounded-xl border border-blue-500 bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-700'
                        : 'rounded-xl border border-gray-200 px-4 py-2 text-xs font-semibold text-gray-700 transition-all hover:border-blue-500 hover:text-blue-600'
                    }
                  >
                    {value === 'du' ? t.brandkit_tonality_du : t.brandkit_tonality_sie}
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-[11px] text-gray-400">{t.brandkit_tonality_hint}</p>
          </div>
        </div>

        {/* Card 2 — Erweiterte Optionen (Owner 01.12.): standardmäßig eingeklappt.
            Ausblenden statt löschen: alle Werte bleiben im Profil, werden gespeichert
            und weiter in die Prompts gegeben. */}
        <details
          className="rounded-2xl border border-gray-200 bg-white shadow-sm"
          data-testid="brand-advanced"
        >
          <summary className="cursor-pointer select-none list-none rounded-2xl px-6 py-4 text-sm font-bold text-gray-800 transition-colors hover:bg-gray-50">
            {t.brandkit_advanced_toggle}
          </summary>
          <div className="space-y-8 px-6 pb-6">
            <p className="text-[11px] text-gray-400">{t.brandkit_advanced_hint}</p>

            {/* Basics */}
            <div>
              <h2 className="mb-4 text-sm font-bold text-gray-800">
                {t.brand_section_basics}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                    {t.brand_name}
                  </label>
                  <input
                    type="text"
                    value={profile.brandName}
                    onChange={(e) =>
                      setProfile((p) => ({ ...p, brandName: e.target.value }))
                    }
                    placeholder={t.brand_name_placeholder}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                    {t.brand_website}
                  </label>
                  <input
                    type="text"
                    value={profile.website}
                    onChange={(e) =>
                      setProfile((p) => ({ ...p, website: e.target.value }))
                    }
                    placeholder={t.brand_website_placeholder}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                    {t.brand_tagline}
                  </label>
                  <input
                    type="text"
                    value={profile.tagline}
                    onChange={(e) =>
                      setProfile((p) => ({ ...p, tagline: e.target.value }))
                    }
                    placeholder={t.brand_tagline_placeholder}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                    {t.brand_status_challenge}
                  </label>
                  <input
                    type="text"
                    value={profile.statusChallenge}
                    onChange={(e) =>
                      setProfile((p) => ({ ...p, statusChallenge: e.target.value }))
                    }
                    placeholder={t.brand_status_placeholder}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
              </div>
              <div className="mt-4">
                <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                  {t.brand_offerings}
                </label>
                <textarea
                  value={profile.offerings}
                  onChange={(e) =>
                    setProfile((p) => ({ ...p, offerings: e.target.value }))
                  }
                  rows={3}
                  placeholder={t.brand_offerings_placeholder}
                  className="w-full resize-none rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
                <p className="mt-1 text-[11px] text-gray-400">
                  {t.brand_offerings_hint}
                </p>
              </div>
            </div>

            {/* Logo (Brand Kit, 2026-11-16) */}
            <div>
              <h2 className="text-sm font-bold text-gray-800">{t.brand_kit_section}</h2>
              <p className="mb-4 mt-1 text-[11px] text-gray-400">{t.brand_kit_hint}</p>
              <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                {t.brand_logo_label}
              </label>
              <p className="mb-2 text-[11px] text-gray-400">{t.brand_logo_hint}</p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  disabled={logoBusy}
                  className="rounded-xl border border-gray-200 px-4 py-2 text-xs font-semibold text-gray-700 transition-all hover:border-blue-500 hover:text-blue-600 disabled:opacity-50"
                >
                  {t.brand_logo_upload}
                </button>
                {profile.logo ? (
                  <button
                    type="button"
                    onClick={() => {
                      setProfile((p) => ({ ...p, logo: '' }));
                      setLogoError(null);
                    }}
                    className="rounded-xl border border-gray-200 px-4 py-2 text-xs font-semibold text-gray-500 transition-all hover:border-red-300 hover:text-red-600"
                  >
                    {t.brand_logo_remove}
                  </button>
                ) : null}
                <input
                  ref={logoInputRef}
                  type="file"
                  accept={LOGO_ACCEPT}
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    e.target.value = '';
                    void handleLogoFile(file);
                  }}
                />
              </div>
              {logoError ? (
                <p className="mt-2 text-[11px] font-medium text-red-600">
                  {t[LOGO_ERROR_KEYS[logoError]]}
                </p>
              ) : null}
              {profile.logo ? (
                <div className="mt-3 flex flex-wrap gap-4">
                  <figure className="m-0">
                    <div className="flex h-20 w-28 items-center justify-center rounded-lg border border-gray-200 bg-white p-2">
                      <img
                        src={profile.logo}
                        alt={t.brand_logo_preview_light}
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>
                    <figcaption className="mt-1 text-[10px] text-gray-400">
                      {t.brand_logo_preview_light}
                    </figcaption>
                  </figure>
                  <figure className="m-0">
                    <div className="flex h-20 w-28 items-center justify-center rounded-lg border border-gray-700 bg-gray-900 p-2">
                      <img
                        src={profile.logo}
                        alt={t.brand_logo_preview_dark}
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>
                    <figcaption className="mt-1 text-[10px] text-gray-400">
                      {t.brand_logo_preview_dark}
                    </figcaption>
                  </figure>
                </div>
              ) : (
                <p className="mt-2 text-[11px] text-gray-400">{t.brand_logo_none}</p>
              )}
            </div>

            {/* Tone & Audience */}
            <div>
              <h2 className="mb-4 text-sm font-bold text-gray-800">
                {t.brand_section_tone}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                    {t.brand_tone}
                  </label>
                  <select
                    value={profile.tone}
                    onChange={(e) =>
                      setProfile((p) => ({ ...p, tone: e.target.value }))
                    }
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm text-gray-900 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  >
                    {TONE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.value === '' ? '—' : toneLabel(t, opt.value)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                    {t.brand_main_goal}
                  </label>
                  <select
                    value={profile.mainGoal}
                    onChange={(e) =>
                      setProfile((p) => ({ ...p, mainGoal: e.target.value }))
                    }
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm text-gray-900 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  >
                    <option value="">{t.brand_main_goal_placeholder}</option>
                    <option value="Reichweite">{t.brand_main_goal_reach}</option>
                    <option value="Follower">{t.brand_main_goal_followers}</option>
                    <option value="Leads">{t.brand_main_goal_leads}</option>
                    <option value="Verkäufe">{t.brand_main_goal_sales}</option>
                    <option value="Bekanntheit">{t.brand_main_goal_awareness}</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                    {t.brand_audience}
                  </label>
                  <input
                    type="text"
                    value={profile.targetAudience}
                    onChange={(e) =>
                      setProfile((p) => ({ ...p, targetAudience: e.target.value }))
                    }
                    placeholder={t.brand_audience_placeholder}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
              </div>
            </div>

            {/* Brand Details */}
            <div>
              <h2 className="mb-4 text-sm font-bold text-gray-800">
                {t.brand_section_details}
              </h2>
              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                    {t.brand_usp}
                  </label>
                  <input
                    type="text"
                    value={profile.uniqueSellingPoint}
                    onChange={(e) =>
                      setProfile((p) => ({
                        ...p,
                        uniqueSellingPoint: e.target.value,
                      }))
                    }
                    placeholder={t.brand_usp_placeholder}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                    {t.brand_competitors}
                  </label>
                  <input
                    type="text"
                    value={profile.competitors}
                    onChange={(e) =>
                      setProfile((p) => ({ ...p, competitors: e.target.value }))
                    }
                    placeholder={t.brand_competitors_placeholder}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                    {t.brand_products}
                  </label>
                  <input
                    type="text"
                    value={productsInput}
                    onChange={(e) => setProductsInput(e.target.value)}
                    placeholder={t.brand_products_placeholder}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                  <p className="mt-1 text-[11px] text-gray-400">
                    {t.brand_products_hint}
                  </p>
                </div>
              </div>
            </div>

            {/* Voice & Restrictions */}
            <div>
              <h2 className="mb-4 text-sm font-bold text-gray-800">
                {t.brand_section_voice}
              </h2>
              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                    {t.brand_voice}
                  </label>
                  <textarea
                    value={profile.brandVoice}
                    onChange={(e) =>
                      setProfile((p) => ({ ...p, brandVoice: e.target.value }))
                    }
                    rows={3}
                    placeholder={t.brand_voice_placeholder}
                    className="w-full resize-none rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                    {t.brand_avoid}
                  </label>
                  <input
                    type="text"
                    value={profile.avoidTopics}
                    onChange={(e) =>
                      setProfile((p) => ({ ...p, avoidTopics: e.target.value }))
                    }
                    placeholder={t.brand_avoid_placeholder}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-600">
                    {t.brand_never_claim}
                  </label>
                  <textarea
                    value={profile.neverClaim}
                    onChange={(e) =>
                      setProfile((p) => ({ ...p, neverClaim: e.target.value }))
                    }
                    rows={2}
                    placeholder={t.brand_never_claim_placeholder}
                    className="w-full resize-none rounded-xl border border-gray-200 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                  <p className="mt-1 text-[11px] text-gray-400">
                    {t.brand_never_claim_hint}
                  </p>
                </div>
              </div>
            </div>

            {/* EIN/AUS-Schalter: sichtbarer Zustand, ohne das Profil zu löschen */}
            {hasExisting && (
              <div>
                <BrandProfileToggle
                  onChange={(enabled) => {
                    setProfile((p) => ({ ...p, enabled }));
                  }}
                />
              </div>
            )}
          </div>
        </details>

        {/* Save button */}
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={colorInvalid || saving || loading}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-200 transition-all hover:from-blue-700 hover:to-purple-700 hover:shadow-xl hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0"
          >
            {saving ? t.brandkit_saving : t.brand_save}
          </button>
        </div>
      </div>
    </div>
  );
}
