// ─────────────────────────────────────────────────────────────────────────────
// Startseite: „Live Foto-zu-Pin-Verwandler" (Owner-Auftrag 2026-12-03)
// ─────────────────────────────────────────────────────────────────────────────
// Ein Besucher lädt EIN Produktfoto hoch und bekommt ohne Anmeldung einen
// fertigen Pinterest-Pin (1000 × 1500 px). Der Pin wird komponiert, nicht
// generiert — deshalb ist der Lauf fast kostenlos und dauert Sekunden.
//
// Grenzen (verbindlich, siehe src/lib/foto-pin/grenzen.ts):
//   · ein Gratis-Pin je IP UND signiertem Cookie in 7 Tagen,
//   · globales Tageslimit (Env FOTO_PIN_TAGESLIMIT, Default 100),
//   · max. 8 MB, nur JPEG/PNG/WebP, jedes Bild durch die Moderation,
//   · Foto und Pin werden nach 24 Stunden gelöscht.
// Alle sichtbaren Sätze kommen aus dem i18n-System (de/en).
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useRef, useState } from 'react';

import { useTranslation } from '~/i18n';
import { downscalePhoto } from '~/lib/kampagne/pin-client';
import {
  FOTO_PIN_MAX_BYTES,
  FOTO_PIN_MIME_TYPEN,
  FOTO_PIN_NAME_MAX,
  FOTO_PIN_TOKEN_STORAGE,
  normalisiereProduktName,
  type FotoPinFehlerCode,
} from '~/lib/foto-pin/grenzen';

interface FotoPinAntwort {
  ok?: boolean;
  fehler?: FotoPinFehlerCode;
  token?: string;
  bild?: string;
  headline?: string;
  unterzeile?: string | null;
  designName?: string;
  breite?: number;
  hoehe?: number;
  wasserzeichen?: string;
}

type Zustand = 'leer' | 'laeuft' | 'fertig' | 'gesperrt' | 'tageslimit' | 'abgelehnt' | 'fehler';

/** Data-URL → Blob, damit die Bytes roh hochgehen (kein Base64 im Body). */
async function dataUrlZuBlob(dataUrl: string): Promise<Blob> {
  const antwort = await fetch(dataUrl);
  return antwort.blob();
}

export default function FotoPinBox() {
  const { t } = useTranslation();
  const [zustand, setZustand] = useState<Zustand>('leer');
  const [name, setName] = useState('');
  const [vorschau, setVorschau] = useState<string | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const [ergebnis, setErgebnis] = useState<FotoPinAntwort | null>(null);
  const dateiRef = useRef<HTMLInputElement>(null);

  const dateiWaehlen = useCallback((file: File | null) => {
    setHinweis(null);
    if (!file) {
      setVorschau(null);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setVorschau(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => setVorschau(null);
    reader.readAsDataURL(file);
  }, []);

  // Ein Lauf mit Foto + Produktname — gemeinsam für Upload und Beispiel-Foto.
  const lauf = useCallback(async (datei: File, produktName: string) => {
    if (datei.size > FOTO_PIN_MAX_BYTES) {
      setHinweis(t.fp_fehler_datei);
      setZustand('leer');
      return;
    }
    setHinweis(null);
    setZustand('laeuft');
    setErgebnis(null);
    try {
      // Im Browser verkleinern (schnellerer Upload, EXIF fällt dabei weg) —
      // der Server prüft das Bild trotzdem selbst.
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('read_failed'));
        reader.readAsDataURL(datei);
      });
      const klein = await downscalePhoto(dataUrl);
      const blob = await dataUrlZuBlob(klein);
      const antwort = await fetch(`/api/foto-pin?name=${encodeURIComponent(produktName)}`, {
        method: 'POST',
        body: blob,
        headers: { 'Content-Type': blob.type || 'image/jpeg' },
      });
      const daten = (await antwort.json()) as FotoPinAntwort;
      if (antwort.ok && daten.ok && daten.bild) {
        setErgebnis(daten);
        setZustand('fertig');
        return;
      }
      const code = daten.fehler;
      if (code === 'limit') setZustand('gesperrt');
      else if (code === 'tageslimit') setZustand('tageslimit');
      else if (code === 'moderation') setZustand('abgelehnt');
      else if (code === 'foto_passt_nicht') {
        // Das Foto selbst passt nicht (zu viel leerer Hintergrund) — der
        // Besucher kann es sofort mit einem anderen Foto erneut versuchen.
        setHinweis(t.fp_fehler_zuschnitt);
        setZustand('leer');
      } else if (code === 'name') {
        setHinweis(t.fp_fehler_name);
        setZustand('leer');
      } else if (code === 'datei' || code === 'zu_gross') {
        setHinweis(t.fp_fehler_datei);
        setZustand('leer');
      } else setZustand('fehler');
    } catch {
      setZustand('fehler');
    }
  }, [t]);

  const erstellen = useCallback(async () => {
    if (zustand === 'laeuft') return;
    const datei = dateiRef.current?.files?.[0] ?? null;
    const produktName = normalisiereProduktName(name);
    if (!datei) {
      setHinweis(t.fp_fehler_foto);
      setZustand('leer');
      return;
    }
    if (produktName.length < 2) {
      setHinweis(t.fp_fehler_name);
      setZustand('leer');
      return;
    }
    await lauf(datei, produktName);
  }, [lauf, name, t, zustand]);

  // Beispiel-Produktfoto (Owner-Auftrag 2026-12-23): dasselbe Lauf wie ein
  // Upload, nur mit mitgeliefertem Foto und Beispiel-Produktnamen.
  const beispielStarten = useCallback(async () => {
    if (zustand === 'laeuft') return;
    const produktName = normalisiereProduktName(t.fp_beispiel_name);
    if (produktName.length < 2) return;
    setHinweis(null);
    try {
      const antwort = await fetch('/beispiel-produktfoto.jpg');
      if (!antwort.ok) throw new Error('beispiel_fehlt');
      const blob = await antwort.blob();
      const datei = new File([blob], 'beispiel-produktfoto.jpg', { type: 'image/jpeg' });
      // Eingabefeld und Vorschau mitziehen, damit der Zustand sichtbar ist.
      try {
        const dt = new DataTransfer();
        dt.items.add(datei);
        if (dateiRef.current) dateiRef.current.files = dt.files;
      } catch {
        /* ohne DataTransfer läuft der Lauf trotzdem */
      }
      dateiWaehlen(datei);
      setName(t.fp_beispiel_name);
      await lauf(datei, produktName);
    } catch {
      setZustand('fehler');
    }
  }, [dateiWaehlen, lauf, t, zustand]);

  const paketOeffnen = useCallback(() => {
    // Das Token reist über die Anmeldung: im Link UND im Browser (die
    // Registrierung führt nicht immer auf dieselbe Adresse zurück).
    if (ergebnis?.token) {
      try {
        localStorage.setItem(FOTO_PIN_TOKEN_STORAGE, ergebnis.token);
      } catch {
        /* ohne localStorage bleibt der Link */
      }
    }
  }, [ergebnis]);

  const gesperrt = zustand === 'gesperrt' || zustand === 'tageslimit';

  return (
    <section id="foto-pin" className="relative pb-16 pt-2 sm:pb-20">
      <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
        <div className="rounded-3xl border border-gray-200 bg-white p-6 shadow-xl shadow-gray-900/5 sm:p-8">
          <div className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
            {t.fp_badge}
          </div>
          <h2 className="mt-4 text-xl font-bold leading-snug text-gray-900 sm:text-2xl">
            {t.fp_title}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-gray-500">{t.fp_sub}</p>

          {gesperrt ? (
            <div className="mt-6 rounded-2xl border border-blue-200 bg-blue-50/70 p-5">
              <p className="text-sm font-semibold text-blue-900">
                {zustand === 'tageslimit' ? t.fp_tageslimit : t.fp_limit}
              </p>
              <a
                href="/app/sign-up"
                className="mt-4 inline-flex min-h-[48px] items-center justify-center rounded-xl bg-gray-900 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-gray-900/10 transition-all hover:bg-gray-800"
              >
                {t.fp_cta_button}
              </a>
            </div>
          ) : (
            <>
              <div className="mt-6 grid gap-4 sm:grid-cols-[1fr_1fr]">
                <div>
                  <label
                    htmlFor="foto-pin-datei"
                    className="block text-xs font-semibold uppercase tracking-wider text-gray-500"
                  >
                    {t.fp_upload_label}
                  </label>
                  <input
                    id="foto-pin-datei"
                    ref={dateiRef}
                    type="file"
                    accept={FOTO_PIN_MIME_TYPEN.join(',')}
                    onChange={(e) => dateiWaehlen(e.target.files?.[0] ?? null)}
                    className="mt-2 block w-full cursor-pointer rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-700 file:mr-3 file:rounded-lg file:border-0 file:bg-gray-900 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="foto-pin-name"
                    className="block text-xs font-semibold uppercase tracking-wider text-gray-500"
                  >
                    {t.fp_name_label}
                  </label>
                  <input
                    id="foto-pin-name"
                    value={name}
                    onChange={(e) => setName(e.target.value.slice(0, FOTO_PIN_NAME_MAX))}
                    placeholder={t.fp_name_placeholder}
                    className="mt-2 w-full min-h-11 rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => void beispielStarten()}
                disabled={zustand === 'laeuft'}
                className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-gray-300 bg-white px-5 py-2.5 text-sm font-semibold text-gray-700 shadow-sm transition-all hover:border-gray-400 hover:bg-gray-50 disabled:opacity-60 sm:w-auto"
              >
                {t.fp_beispiel_button}
              </button>

              <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={() => void erstellen()}
                  disabled={zustand === 'laeuft'}
                  className="inline-flex min-h-[52px] items-center justify-center rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-7 py-4 text-base font-semibold text-white shadow-lg shadow-blue-600/20 transition-all hover:from-blue-700 hover:to-purple-700 disabled:opacity-60"
                >
                  {zustand === 'laeuft' ? t.fp_running : t.fp_button}
                </button>
                {vorschau && zustand !== 'laeuft' && (
                  <img
                    src={vorschau}
                    alt={t.fp_upload_label}
                    className="h-16 w-16 rounded-lg border border-gray-200 object-cover"
                  />
                )}
              </div>

              {hinweis && <p className="mt-3 text-sm font-medium text-amber-700">{hinweis}</p>}
              {zustand === 'abgelehnt' && (
                <p className="mt-3 text-sm font-medium text-amber-700">{t.fp_moderation}</p>
              )}
              {zustand === 'fehler' && (
                <p className="mt-3 text-sm font-medium text-amber-700">{t.fp_fehler}</p>
              )}

              <p className="mt-4 text-xs leading-relaxed text-gray-500">
                {t.fp_privacy}{' '}
                <a href="/datenschutz" className="font-semibold text-blue-600 underline">
                  {t.fp_privacy_link}
                </a>
              </p>
            </>
          )}

          {zustand === 'fertig' && ergebnis?.bild && (
            <div className="mt-7 grid gap-6 border-t border-gray-100 pt-7 sm:grid-cols-[240px_1fr]">
              <figure className="mx-auto w-full max-w-[240px]">
                <img
                  src={ergebnis.bild}
                  alt={ergebnis.headline ?? t.fp_fertig}
                  width={ergebnis.breite ?? 1000}
                  height={ergebnis.hoehe ?? 1500}
                  className="block h-auto w-full rounded-xl border border-gray-200 shadow-md"
                />
                <figcaption className="mt-2 text-center text-[11px] text-gray-400">
                  {t.fp_wasserzeichen}
                </figcaption>
              </figure>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900">{t.fp_fertig}</p>
                {ergebnis.headline && (
                  <p className="mt-1 text-lg font-bold text-gray-900">{ergebnis.headline}</p>
                )}
                {ergebnis.unterzeile && (
                  <p className="text-sm text-gray-500">{ergebnis.unterzeile}</p>
                )}
                <p className="mt-1 text-xs text-gray-400">
                  {`${String(ergebnis.breite ?? 1000)} × ${String(ergebnis.hoehe ?? 1500)} px`}
                </p>
                <a
                  href={ergebnis.bild}
                  download="pinterest-pin.png"
                  className="mt-3 inline-flex items-center justify-center rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 shadow-sm hover:bg-gray-50"
                >
                  {t.fp_download}
                </a>

                <div className="mt-5 rounded-2xl border border-blue-200 bg-blue-50/70 p-5">
                  <p className="text-sm font-bold text-blue-900">{t.fp_cta_title}</p>
                  <p className="mt-1 text-sm leading-relaxed text-blue-900/80">{t.fp_cta_body}</p>
                  <a
                    href={`/app/paket?fotopin=${encodeURIComponent(ergebnis.token ?? '')}`}
                    onClick={paketOeffnen}
                    className="mt-4 inline-flex min-h-[48px] items-center justify-center rounded-xl bg-gray-900 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-gray-900/10 transition-all hover:bg-gray-800"
                  >
                    {t.fp_cta_button}
                  </a>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
