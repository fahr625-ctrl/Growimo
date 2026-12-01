// ─────────────────────────────────────────────────────────────────────────────
// Modul 4 (2026-12-01) — Widget „Aktuelle DACH-Trends & Saison-Sniper"
// ─────────────────────────────────────────────────────────────────────────────
// Zeigt die belegten Saisonanlässe aus der Tabelle `trends` und schiebt einen
// davon mit EINEM Klick in die Kampagne (`/app/paket`, Feld „Produkt-Idee"
// vorausgefüllt). Je Trend sind Herkunft und Messgröße SICHTBAR — das Widget
// behauptet kein Kaufinteresse, weil keines belegt ist (Dossier 2026-12-01).
//
// Die Admin-Eingabe (Anlegen/Bearbeiten) ist nur für den Owner sichtbar UND im
// Server gesperrt (`trendSave` prüft `isAdminOverride`) — die Anzeige ist keine
// Sicherheitsgrenze.
//
// Reines Lesen kostet nichts: kein KI-Aufruf, keine Einheit.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useUser } from '@clerk/clerk-react';
import { useTranslation } from '~/i18n';
import { OWNER_CLERK_ID } from '~/lib/owner-id';
import { trendsList, trendSave } from '~/lib/trends/trends-server';
import {
  TREND_HERKUNFT,
  TREND_MESSGROESSE,
  tageBisPeak,
  trendDatumAnzeige,
  trendKeywords,
  type TrendInput,
  type TrendRecord,
} from '~/lib/trends/trends-core';

const FIELD_CLASS =
  'w-full min-h-11 rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 ' +
  'placeholder:text-gray-500 [color-scheme:light] focus:border-blue-500 focus:outline-none ' +
  'focus:ring-1 focus:ring-blue-500 sm:text-sm';

type FormState = TrendInput & { id?: number };

function leererEntwurf(): FormState {
  const heute = new Date().toISOString().slice(0, 10);
  return {
    anlass: '',
    peakDatum: '',
    peakBelegt: false,
    messgroesse: TREND_MESSGROESSE,
    herkunft: TREND_HERKUNFT,
    quelleUrl: '',
    abrufdatum: heute,
    gemessenerPeak: '',
    produktIdee: '',
    keywords: '',
    zielgruppe: '',
    hinweis: '',
    aktiv: true,
  };
}

function ausTrend(trend: TrendRecord): FormState {
  const { id, ...rest } = trend;
  return { ...rest, id };
}

export default function TrendWidget() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useUser();
  const isOwner = Boolean(user?.id) && user?.id === OWNER_CLERK_ID;

  const [trends, setTrends] = useState<TrendRecord[] | null>(null);
  const [ladefehler, setLadefehler] = useState(false);
  const [entwurf, setEntwurf] = useState<FormState | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [speicherfehler, setSpeicherfehler] = useState<string | null>(null);
  const [gespeichert, setGespeichert] = useState(false);

  const laden = useCallback(async () => {
    try {
      const liste = await trendsList();
      setTrends(liste);
      setLadefehler(false);
    } catch (err) {
      console.warn('[trends] Liste nicht ladbar:', (err as Error).message);
      setLadefehler(true);
    }
  }, []);

  useEffect(() => {
    void laden();
  }, [laden]);

  // Nicht-Owner sehen nur aktive Trends; der Owner sieht auch ausgeblendete
  // (sonst könnte er sie nie wieder einschalten).
  const sichtbar = useMemo(
    () => (trends ?? []).filter((trend) => trend.aktiv || isOwner),
    [trends, isOwner],
  );

  const kampagne = useCallback(
    (trend: TrendRecord) => {
      void navigate({ to: '/app/paket', search: { idee: trend.produktIdee } });
    },
    [navigate],
  );

  const speichern = useCallback(async () => {
    if (!entwurf || speichert) return;
    setSpeichert(true);
    setSpeicherfehler(null);
    try {
      await trendSave({ data: entwurf });
      setGespeichert(true);
      setEntwurf(null);
      await laden();
      setTimeout(() => setGespeichert(false), 3000);
    } catch (err) {
      setSpeicherfehler((err as Error).message || t.trend_admin_fehler_ohne_grund);
    } finally {
      setSpeichert(false);
    }
  }, [entwurf, laden, speichert, t.trend_admin_fehler_ohne_grund]);

  return (
    <section
      data-testid="trend-widget"
      className="rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50/60 to-white p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-gray-900">{t.trend_widget_titel}</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-gray-600">
            {t.trend_widget_intro}
          </p>
        </div>
        {isOwner && (
          <button
            type="button"
            data-testid="trend-admin-neu"
            className="min-h-11 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm font-semibold text-emerald-800"
            onClick={() => {
              setSpeicherfehler(null);
              setEntwurf(leererEntwurf());
            }}
          >
            {t.trend_admin_neu}
          </button>
        )}
      </div>

      {gespeichert && (
        <p
          data-testid="trend-admin-gespeichert"
          className="mt-3 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900"
        >
          {t.trend_admin_gespeichert}
        </p>
      )}

      {ladefehler && (
        <p
          data-testid="trend-ladefehler"
          className="mt-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900"
        >
          {t.trend_fehler}
        </p>
      )}

      {trends === null && !ladefehler && (
        <p className="mt-3 text-sm text-gray-500">{t.trend_laedt}</p>
      )}

      {trends !== null && sichtbar.length === 0 && (
        <p className="mt-3 text-sm text-gray-500">{t.trend_leer}</p>
      )}

      {entwurf && isOwner && (
        <TrendFormular
          entwurf={entwurf}
          setEntwurf={setEntwurf}
          speichert={speichert}
          fehler={speicherfehler}
          onSpeichern={() => void speichern()}
          onAbbrechen={() => {
            setEntwurf(null);
            setSpeicherfehler(null);
          }}
        />
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {sichtbar.map((trend) => {
          const tage = tageBisPeak(trend.peakDatum);
          return (
            <article
              key={trend.id}
              data-testid={`trend-karte-${trend.id}`}
              className="flex flex-col rounded-xl border border-gray-200 bg-white p-4 shadow-sm"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-gray-900">{trend.anlass}</h3>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    trend.peakBelegt
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {trend.peakBelegt ? t.trend_peak_gemessen : t.trend_peak_abgeleitet}
                </span>
                {!trend.aktiv && (
                  <span className="rounded-full bg-gray-200 px-2 py-0.5 text-[11px] font-semibold text-gray-700">
                    {t.trend_inaktiv}
                  </span>
                )}
              </div>

              <p className="mt-1 text-sm font-semibold text-gray-800">
                {t.trend_peak}: {trendDatumAnzeige(trend.peakDatum)}
                {tage !== null && (
                  <span className="ml-2 text-xs font-normal text-gray-500">
                    {tage > 0
                      ? t.trend_tage_bis.replace('%d', String(tage))
                      : tage === 0
                        ? t.trend_heute
                        : t.trend_tage_vorbei}
                  </span>
                )}
              </p>

              {/* Herkunft und Messgröße stehen in JEDEM Eintrag sichtbar. */}
              <dl className="mt-2 space-y-1 text-xs text-gray-600">
                <div>
                  <dt className="inline font-semibold text-gray-700">
                    {t.trend_messgroesse}:
                  </dt>{' '}
                  <dd className="inline">{trend.messgroesse}</dd>
                </div>
                <div>
                  <dt className="inline font-semibold text-gray-700">{t.trend_herkunft}:</dt>{' '}
                  <dd className="inline">{trend.herkunft}</dd>
                </div>
                {trend.gemessenerPeak && (
                  <div>
                    <dt className="inline font-semibold text-gray-700">
                      {t.trend_gemessener_peak}:
                    </dt>{' '}
                    <dd className="inline">{trend.gemessenerPeak}</dd>
                  </div>
                )}
                <div>
                  <dt className="inline font-semibold text-gray-700">{t.trend_quelle}:</dt>{' '}
                  <dd className="inline break-all">
                    <a
                      href={trend.quelleUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-blue-700 underline"
                    >
                      {trend.quelleUrl}
                    </a>
                    {trend.abrufdatum && (
                      <span className="ml-1 text-gray-500">
                        ({t.trend_abgerufen} {trendDatumAnzeige(trend.abrufdatum)})
                      </span>
                    )}
                  </dd>
                </div>
              </dl>

              <p className="mt-2 text-sm leading-relaxed text-gray-800">
                <span className="font-semibold">{t.trend_produktidee}: </span>
                {trend.produktIdee}
              </p>
              {trend.zielgruppe && (
                <p className="mt-1 text-xs text-gray-600">
                  <span className="font-semibold">{t.trend_zielgruppe}: </span>
                  {trend.zielgruppe}
                </p>
              )}
              {trendKeywords(trend.keywords).length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {trendKeywords(trend.keywords).map((keyword) => (
                    <span
                      key={keyword}
                      className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-700"
                    >
                      {keyword}
                    </span>
                  ))}
                </div>
              )}
              {trend.hinweis && (
                <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
                  {trend.hinweis}
                </p>
              )}

              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid={`trend-kampagne-${trend.id}`}
                  className="min-h-11 flex-1 rounded-lg bg-purple-600 px-3 py-2 text-sm font-semibold text-white"
                  onClick={() => kampagne(trend)}
                >
                  {t.trend_knopf_kampagne}
                </button>
                {isOwner && (
                  <button
                    type="button"
                    data-testid={`trend-bearbeiten-${trend.id}`}
                    className="min-h-11 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800"
                    onClick={() => {
                      setSpeicherfehler(null);
                      setEntwurf(ausTrend(trend));
                    }}
                  >
                    {t.trend_admin_bearbeiten}
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

/** Owner-Formular: Anlegen und Bearbeiten in derselben Maske. */
function TrendFormular({
  entwurf,
  setEntwurf,
  speichert,
  fehler,
  onSpeichern,
  onAbbrechen,
}: {
  entwurf: FormState;
  setEntwurf: (next: FormState) => void;
  speichert: boolean;
  fehler: string | null;
  onSpeichern: () => void;
  onAbbrechen: () => void;
}) {
  const { t } = useTranslation();
  const setzen = <K extends keyof FormState>(feld: K, wert: FormState[K]) =>
    setEntwurf({ ...entwurf, [feld]: wert });

  return (
    <div
      data-testid="trend-admin-formular"
      className="mt-4 rounded-xl border border-emerald-300 bg-white p-4"
    >
      <h3 className="text-sm font-bold text-gray-900">
        {entwurf.id ? t.trend_admin_bearbeiten_titel : t.trend_admin_neu_titel}
      </h3>
      <p className="mt-1 text-xs text-gray-500">{t.trend_admin_hinweis}</p>

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-xs font-semibold text-gray-700">
          {t.trend_admin_feld_anlass} *
          <input
            className={`${FIELD_CLASS} mt-1`}
            data-testid="trend-feld-anlass"
            value={entwurf.anlass}
            onChange={(event) => setzen('anlass', event.target.value)}
          />
        </label>
        <label className="block text-xs font-semibold text-gray-700">
          {t.trend_admin_feld_peak} *
          <input
            type="date"
            className={`${FIELD_CLASS} mt-1`}
            data-testid="trend-feld-peak"
            value={entwurf.peakDatum}
            onChange={(event) => setzen('peakDatum', event.target.value)}
          />
        </label>
        <label className="block text-xs font-semibold text-gray-700 sm:col-span-2">
          {t.trend_admin_feld_quelle} *
          <input
            className={`${FIELD_CLASS} mt-1`}
            data-testid="trend-feld-quelle"
            value={entwurf.quelleUrl}
            onChange={(event) => setzen('quelleUrl', event.target.value)}
          />
        </label>
        <label className="block text-xs font-semibold text-gray-700">
          {t.trend_admin_feld_messgroesse} *
          <input
            className={`${FIELD_CLASS} mt-1`}
            data-testid="trend-feld-messgroesse"
            value={entwurf.messgroesse}
            onChange={(event) => setzen('messgroesse', event.target.value)}
          />
        </label>
        <label className="block text-xs font-semibold text-gray-700">
          {t.trend_admin_feld_herkunft} *
          <input
            className={`${FIELD_CLASS} mt-1`}
            data-testid="trend-feld-herkunft"
            value={entwurf.herkunft}
            onChange={(event) => setzen('herkunft', event.target.value)}
          />
        </label>
        <label className="block text-xs font-semibold text-gray-700">
          {t.trend_admin_feld_abruf}
          <input
            type="date"
            className={`${FIELD_CLASS} mt-1`}
            data-testid="trend-feld-abrufdatum"
            value={entwurf.abrufdatum}
            onChange={(event) => setzen('abrufdatum', event.target.value)}
          />
        </label>
        <label className="flex items-center gap-2 pt-4 text-xs font-semibold text-gray-700">
          <input
            type="checkbox"
            className="h-5 w-5"
            data-testid="trend-feld-peak-belegt"
            checked={entwurf.peakBelegt}
            onChange={(event) => setzen('peakBelegt', event.target.checked)}
          />
          {t.trend_admin_feld_peak_belegt}
        </label>
        <label className="block text-xs font-semibold text-gray-700 sm:col-span-2">
          {t.trend_admin_feld_gemessen}
          <textarea
            className={`${FIELD_CLASS} mt-1 min-h-20`}
            data-testid="trend-feld-gemessener-peak"
            value={entwurf.gemessenerPeak}
            onChange={(event) => setzen('gemessenerPeak', event.target.value)}
          />
        </label>
        <label className="block text-xs font-semibold text-gray-700 sm:col-span-2">
          {t.trend_admin_feld_idee} *
          <textarea
            className={`${FIELD_CLASS} mt-1 min-h-20`}
            data-testid="trend-feld-produktidee"
            value={entwurf.produktIdee}
            onChange={(event) => setzen('produktIdee', event.target.value)}
          />
        </label>
        <label className="block text-xs font-semibold text-gray-700 sm:col-span-2">
          {t.trend_admin_feld_keywords}
          <input
            className={`${FIELD_CLASS} mt-1`}
            data-testid="trend-feld-keywords"
            value={entwurf.keywords}
            onChange={(event) => setzen('keywords', event.target.value)}
          />
        </label>
        <label className="block text-xs font-semibold text-gray-700 sm:col-span-2">
          {t.trend_admin_feld_zielgruppe}
          <input
            className={`${FIELD_CLASS} mt-1`}
            data-testid="trend-feld-zielgruppe"
            value={entwurf.zielgruppe}
            onChange={(event) => setzen('zielgruppe', event.target.value)}
          />
        </label>
        <label className="block text-xs font-semibold text-gray-700 sm:col-span-2">
          {t.trend_admin_feld_hinweis}
          <textarea
            className={`${FIELD_CLASS} mt-1 min-h-20`}
            data-testid="trend-feld-hinweis"
            value={entwurf.hinweis}
            onChange={(event) => setzen('hinweis', event.target.value)}
          />
        </label>
        <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 sm:col-span-2">
          <input
            type="checkbox"
            className="h-5 w-5"
            data-testid="trend-feld-aktiv"
            checked={entwurf.aktiv}
            onChange={(event) => setzen('aktiv', event.target.checked)}
          />
          {t.trend_admin_feld_aktiv}
        </label>
      </div>

      {fehler && (
        <p
          data-testid="trend-admin-fehler"
          className="mt-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900"
        >
          {fehler}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="trend-admin-speichern"
          disabled={speichert}
          className="min-h-11 flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
          onClick={onSpeichern}
        >
          {speichert ? t.trend_admin_speichert : t.trend_admin_speichern}
        </button>
        <button
          type="button"
          data-testid="trend-admin-abbrechen"
          className="min-h-11 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800"
          onClick={onAbbrechen}
        >
          {t.trend_admin_abbrechen}
        </button>
      </div>
    </div>
  );
}
