// ─────────────────────────────────────────────────────────────────────────────
// Startseite: „Live Foto-zu-Pin-Verwandler" (Owner-Auftrag 2026-12-03)
// ─────────────────────────────────────────────────────────────────────────────
// Owner-Auftrag 2027-01-01: Die Vorschau ist ein ECHTER KI-Studio-Hintergrund.
// Ein Besucher lädt EIN Produktfoto hoch, wählt einen von drei Stilen
// („Warmes Zuhause", „Helles Studio", „Natürlicher Holztisch") und bekommt
// ohne Anmeldung EIN KI-Bild mit dem Foto als Referenz (ein Bildaufruf).
//
// Kein Download vor der Anmeldung: ohne Clerk-Sitzung liefert der Server nur
// die reduzierte Wasserzeichen-Vorschau (≤ 720 px, „VORSCHAU · GROWIMO.APP",
// serverseitig mit sharp gerechnet). Das Original ohne Wasserzeichen gibt es
// erst nach kostenloser Registrierung über die Freigabe (Token + Sitzung) —
// zusammen mit allen 13 Etsy-Tags und der Etsy-Beschreibung.
//
// Grenzen (verbindlich, siehe src/lib/foto-pin/grenzen.ts):
//   · eine Gratis-Vorschau je IP UND signiertem Cookie in 7 Tagen,
//   · globaler Tages-Kill-Switch (Env FOTO_PIN_KI_TAGESLIMIT, Default 100),
//   · max. 8 MB, nur JPEG/PNG/WebP, jedes Bild durch die Moderation,
//   · Foto und Bild werden nach 7 Tagen gelöscht.
// Alle sichtbaren Sätze kommen aus dem i18n-System (de/en).
// ─────────────────────────────────────────────────────────────────────────────

import { useAuth } from '@clerk/clerk-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { isClerkConfigured } from '~/auth/middleware';
import { useTranslation } from '~/i18n';
import { downscalePhoto } from '~/lib/kampagne/pin-client';
import {
  PAKET_HINTERGRUND_STILE,
  type PaketHintergrundId,
} from '~/lib/kampagne/paket-hintergrund';
import {
  FOTO_PIN_KI_STIL_DEFAULT,
  FOTO_PIN_KI_VORSCHAU_BREITE,
  FOTO_PIN_MAX_BYTES,
  FOTO_PIN_MIME_TYPEN,
  FOTO_PIN_NAME_MAX,
  FOTO_PIN_TAGS_FREI,
  FOTO_PIN_TOKEN_STORAGE,
  normalisiereProduktName,
  type FotoPinFehlerCode,
} from '~/lib/foto-pin/grenzen';
import { loadFotoPinFreigabe, type FotoPinFreigabeAntwort } from '~/lib/foto-pin/freigabe';

interface FotoPinAntwort {
  ok?: boolean;
  fehler?: FotoPinFehlerCode;
  token?: string;
  /** Öffentliche Wasserzeichen-Vorschau (≤ 720 px) — nie das Original. */
  bild?: string;
  stil?: PaketHintergrundId;
  headline?: string;
  unterzeile?: string | null;
  breite?: number;
  hoehe?: number;
  wasserzeichen?: string;
  /** Kostprobe ohne Konto: höchstens die ersten 3 Etsy-Tags. */
  tags?: string[];
  /** So viele Tags hat das Bild insgesamt (13). */
  tagsGesamt?: number;
}

type Zustand = 'leer' | 'laeuft' | 'fertig' | 'gesperrt' | 'tageslimit' | 'abgelehnt' | 'fehler';

/** Ein Token sieht wie eine UUID ohne Bindestriche aus (32 Hex-Zeichen). */
const TOKEN_RE = /^[a-f0-9]{16,64}$/i;

/** Data-URL → Blob, damit die Bytes roh hochgehen (kein Base64 im Body). */
async function dataUrlZuBlob(dataUrl: string): Promise<Blob> {
  const antwort = await fetch(dataUrl);
  return antwort.blob();
}

export default function FotoPinBox() {
  // Ohne Clerk-Konfiguration gibt es keine Sitzung — dann bleibt die Box bei
  // der Vorschau (der Hook darf nur innerhalb des ClerkProvider laufen).
  if (!isClerkConfigured()) return <FotoPinBoxKern signiert={false} />;
  return <FotoPinBoxMitSitzung />;
}

function FotoPinBoxMitSitzung() {
  const { isSignedIn } = useAuth();
  return <FotoPinBoxKern signiert={isSignedIn === true} />;
}

function FotoPinBoxKern({ signiert }: { signiert: boolean }) {
  const { t, locale } = useTranslation();
  const [zustand, setZustand] = useState<Zustand>('leer');
  const [name, setName] = useState('');
  /** Hintergrund-Stil der KI-Vorschau (einer der drei vorhandenen Stile). */
  const [stil, setStil] = useState<PaketHintergrundId>(
    FOTO_PIN_KI_STIL_DEFAULT as PaketHintergrundId,
  );
  const [vorschau, setVorschau] = useState<string | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const [ergebnis, setErgebnis] = useState<FotoPinAntwort | null>(null);
  /** Nach der Registrierung: Download + alle 13 Tags + Beschreibung. */
  const [freigabe, setFreigabe] = useState<FotoPinFreigabeAntwort | null>(null);
  const [kopiert, setKopiert] = useState<string | null>(null);
  const dateiRef = useRef<HTMLInputElement>(null);
  const ctaRef = useRef<HTMLAnchorElement>(null);
  /** Letztes Token (auch aus einer früheren Runde) für den KI-Pin-Design-Knopf. */
  const [letzterToken, setLetzterToken] = useState('');

  useEffect(() => {
    try {
      const gespeichert = localStorage.getItem(FOTO_PIN_TOKEN_STORAGE) ?? '';
      if (TOKEN_RE.test(gespeichert)) setLetzterToken(gespeichert);
    } catch {
      /* ohne localStorage bleibt der Knopf ohne Parameter */
    }
  }, []);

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

  // Rückkehr mit Sitzung (Owner-Auftrag 2026-12-24): Token aus der URL
  // (`/?fotopin=<token>`) oder aus dem Browser (über die Registrierung
  // mitgenommen) — der Server prüft Sitzung UND Token gegen die eigene
  // `foto_pins`-Zeile. Ohne Sitzung passiert hier nichts.
  useEffect(() => {
    if (!signiert) return;
    let token = '';
    try {
      token = new URLSearchParams(window.location.search).get('fotopin') ?? '';
    } catch {
      /* egal — dann gilt der Browser-Speicher */
    }
    if (!token) {
      try {
        token = localStorage.getItem(FOTO_PIN_TOKEN_STORAGE) ?? '';
      } catch {
        /* ohne localStorage bleibt es bei der Vorschau */
      }
    }
    if (!TOKEN_RE.test(token)) return;
    let abgebrochen = false;
    void loadFotoPinFreigabe({ data: { token } })
      .then((antwort) => {
        if (!abgebrochen && antwort) setFreigabe(antwort);
      })
      .catch(() => {
        /* kein Freigabe-Inhalt — die Box zeigt die gesperrte Vorschau */
      });
    return () => {
      abgebrochen = true;
    };
  }, [signiert]);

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
      const antwort = await fetch(
        `/api/foto-pin?name=${encodeURIComponent(produktName)}&stil=${encodeURIComponent(stil)}`,
        {
          method: 'POST',
          body: blob,
          headers: { 'Content-Type': blob.type || 'image/jpeg' },
        },
      );
      const daten = (await antwort.json()) as FotoPinAntwort;
      if (antwort.ok && daten.ok && daten.bild) {
        setErgebnis(daten);
        if (daten.token) setLetzterToken(daten.token);
        setZustand('fertig');
        // Mit Sitzung ist der Pin sofort freigeschaltet — kein Modellaufruf,
        // keine Einheit (die Texte liegen schon in der Zeile).
        if (signiert && daten.token) {
          try {
            const voll = await loadFotoPinFreigabe({ data: { token: daten.token } });
            if (voll) setFreigabe(voll);
          } catch {
            /* dann bleibt es bei der Vorschau */
          }
        }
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
  }, [signiert, stil, t]);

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

  const merkeToken = useCallback(() => {
    // Das Token reist über die Registrierung: im Link UND im Browser (die
    // Registrierung führt nicht immer auf dieselbe Adresse zurück).
    if (ergebnis?.token) {
      try {
        localStorage.setItem(FOTO_PIN_TOKEN_STORAGE, ergebnis.token);
      } catch {
        /* ohne localStorage bleibt der Link */
      }
    }
  }, [ergebnis]);

  const kopiere = useCallback(async (text: string, marke: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setKopiert(marke);
      window.setTimeout(() => setKopiert((k) => (k === marke ? null : k)), 1800);
    } catch {
      setKopiert('__fehler__');
    }
  }, []);

  const gesperrt = zustand === 'gesperrt' || zustand === 'tageslimit';
  const kopierFehler = kopiert === '__fehler__';
  // Derselbe Token wie im Lead-CTA; ohne Token geht es ohne Parameter weiter.
  const veredelnHref = letzterToken
    ? `/app/sign-up?fotopin=${encodeURIComponent(letzterToken)}`
    : '/app/sign-up';

  return (
    <section id="foto-pin" className="relative scroll-mt-24 pb-16 pt-2 sm:pb-20">
      <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
        {/* Vorher-Nachher (Owner-Auftrag 29.12.2026): echte Bilder — links der
            heutige Renderer (weißer Textbalken), rechts das KI-Pin-Design
            desselben Produkts. Die Gratis-Box selbst bleibt unverändert. */}
        <figure
          data-testid="fotopin-vorher-nachher"
          className="mx-auto mb-6 max-w-xl sm:max-w-2xl"
        >
          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            <div className="relative">
              <img
                src="/pin-design/vorher.webp"
                alt={t.fp_vergleich_alt_vorher}
                width={600}
                height={900}
                loading="lazy"
                decoding="async"
                className="block h-auto w-full rounded-2xl border border-gray-200 shadow-sm"
              />
              <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-gray-700 shadow-sm">
                {t.fp_vergleich_vorher}
              </span>
            </div>
            <div className="relative">
              <img
                src="/pin-design/nachher.webp"
                alt={t.fp_vergleich_alt_nachher}
                width={600}
                height={900}
                loading="lazy"
                decoding="async"
                className="block h-auto w-full rounded-2xl border border-amber-200 shadow-md"
              />
              <span className="absolute left-2 top-2 rounded-full bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm">
                {t.fp_vergleich_nachher}
              </span>
            </div>
          </div>
          <figcaption className="mt-2 text-center text-xs text-gray-400">
            {t.fp_vergleich_beispiel}
          </figcaption>
        </figure>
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
                href={veredelnHref}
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

              {/* Stil-Auswahl (Owner-Auftrag 2027-01-01): die drei vorhandenen
                  KI-Hintergrund-Stile, Standard „Warmes Zuhause". */}
              <div className="mt-5">
                <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                  {t.fp_stil_label}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {PAKET_HINTERGRUND_STILE.map((stilOption) => {
                    const aktiv = stil === stilOption.id;
                    return (
                      <button
                        key={stilOption.id}
                        type="button"
                        onClick={() => setStil(stilOption.id)}
                        disabled={zustand === 'laeuft'}
                        aria-pressed={aktiv}
                        data-testid={`fotopin-stil-${stilOption.id}`}
                        className={
                          aktiv
                            ? 'inline-flex min-h-[44px] items-center justify-center rounded-xl border border-violet-500 bg-violet-50 px-4 py-2 text-sm font-semibold text-violet-900 ring-2 ring-violet-500 disabled:opacity-60'
                            : 'inline-flex min-h-[44px] items-center justify-center rounded-xl border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition-all hover:border-gray-400 hover:bg-gray-50 disabled:opacity-60'
                        }
                      >
                        {stilOption.label[locale]}
                      </button>
                    );
                  })}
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

          {/* ── Freigeschaltet (nach kostenloser Registrierung) ───────────── */}
          {freigabe && (
            <div className="mt-7 grid gap-6 border-t border-gray-100 pt-7 sm:grid-cols-[240px_1fr]">
              <figure className="mx-auto w-full max-w-[240px]">
                <img
                  src={freigabe.bild}
                  alt={freigabe.headline || t.fp_fertig}
                  width={1024}
                  height={1536}
                  draggable={false}
                  className="block h-auto w-full rounded-xl border border-gray-200 shadow-md"
                />
              </figure>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-emerald-700">{t.fp_freigabe_titel}</p>
                {freigabe.headline && (
                  <p className="mt-1 text-lg font-bold text-gray-900">{freigabe.headline}</p>
                )}
                {freigabe.unterzeile && (
                  <p className="text-sm text-gray-500">{freigabe.unterzeile}</p>
                )}
                <p className="mt-1 text-xs text-gray-400">1024 × 1536 px</p>

                <a
                  href={freigabe.bild}
                  download="growimo-ki-vorschau.jpg"
                  className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-gray-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-gray-800"
                >
                  {t.fp_freigabe_download}
                </a>

                <div className="mt-5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                    {t.fp_tags_alle.replace('13', String(freigabe.tags.length))}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {freigabe.tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => void kopiere(tag, `tag:${tag}`)}
                        title={t.fp_tags_copy}
                        className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-700 transition-colors hover:border-blue-300 hover:bg-blue-50"
                      >
                        {tag}
                        {kopiert === `tag:${tag}` && (
                          <span className="text-emerald-600">✓</span>
                        )}
                      </button>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void kopiere(freigabe.tags.join(', '), 'alle')}
                      className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-semibold text-gray-700 shadow-sm hover:bg-gray-50"
                    >
                      {kopiert === 'alle'
                        ? t.fp_tags_copied
                        : t.fp_tags_copy_all.replace('13', String(freigabe.tags.length))}
                    </button>
                    {kopiert === 'alle' && (
                      <span className="text-xs font-medium text-emerald-700">
                        {t.fp_tags_copied}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                    {t.fp_beschreibung_title}
                  </p>
                  <p className="mt-2 whitespace-pre-wrap break-words rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm leading-relaxed text-gray-700">
                    {freigabe.beschreibung}
                  </p>
                  <button
                    type="button"
                    onClick={() => void kopiere(freigabe.beschreibung, 'beschreibung')}
                    className="mt-3 inline-flex min-h-[40px] items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-semibold text-gray-700 shadow-sm hover:bg-gray-50"
                  >
                    {kopiert === 'beschreibung'
                      ? t.fp_tags_copied
                      : t.fp_beschreibung_copy}
                  </button>
                </div>

                {kopierFehler && (
                  <p className="mt-3 text-xs font-medium text-amber-700">
                    {t.fp_tags_copy_fehler}
                  </p>
                )}

                <a
                  href={`/app/paket?fotopin=${encodeURIComponent(freigabe.token)}`}
                  className="mt-5 inline-flex items-center text-sm font-semibold text-blue-600 underline"
                >
                  {t.fp_freigabe_paket}
                </a>
              </div>
            </div>
          )}

          {/* ── Vorschau ohne Konto: KI-Studio-Bild mit Wasserzeichen, KEIN
                 Download-Button; Original + alle 13 Tags erst nach Anmeldung ── */}
          {!freigabe && zustand === 'fertig' && ergebnis?.bild && (
            <div className="mt-7 border-t border-gray-100 pt-7">
              <p
                data-testid="fotopin-text-vorschau-hinweis"
                className="mb-5 rounded-xl border border-purple-200 bg-purple-50 px-4 py-3 text-center text-sm leading-relaxed text-purple-900"
              >
                {t.fp_vorschau_hinweis}
              </p>
              <div className="mx-auto w-full max-w-[340px]">
                <figure className="mx-auto w-full min-w-0">
                  {/* Kein Download vor der Anmeldung: nur die reduzierte
                      Wasserzeichen-Vorschau vom Server, Bedienung gesperrt. */}
                  <img
                    src={ergebnis.bild}
                    alt={ergebnis.headline ?? t.fp_fertig}
                    width={ergebnis.breite ?? FOTO_PIN_KI_VORSCHAU_BREITE}
                    height={ergebnis.hoehe ?? Math.round((FOTO_PIN_KI_VORSCHAU_BREITE * 3) / 2)}
                    draggable={false}
                    onContextMenu={(e) => e.preventDefault()}
                    className="pointer-events-none block h-auto w-full select-none rounded-xl border border-gray-200 shadow-md"
                  />
                  <figcaption className="mt-2 text-center text-[11px] text-gray-400">
                    {t.fp_wasserzeichen}
                  </figcaption>
                </figure>

                {/* Owner-Wunsch 01.01.: ehrlicher Hinweis, dass das die
                    Basis-Vorschau ist und was die kostenlose Anmeldung liefert. */}
                <p
                  data-testid="fotopin-basis-hinweis"
                  className="mt-4 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-center text-sm leading-relaxed text-violet-900"
                >
                  {t.fp_basis_hinweis}
                </p>

                {/* Klarer Call-to-Action direkt unter dem Vorschau-Bild
                    (Owner-Auftrag 2027-01-01), wörtlicher Text. */}
                <a
                  ref={ctaRef}
                  href={`/app/sign-up?fotopin=${encodeURIComponent(ergebnis.token ?? '')}`}
                  onClick={merkeToken}
                  data-testid="fotopin-ki-cta"
                  className="mt-4 inline-flex min-h-[56px] w-full items-center justify-center rounded-2xl bg-gradient-to-r from-blue-600 via-violet-600 to-fuchsia-600 px-5 py-4 text-center text-sm font-bold leading-snug text-white shadow-xl shadow-violet-600/35 ring-1 ring-white/25 ring-inset transition-all duration-200 hover:from-blue-700 hover:via-violet-700 hover:to-fuchsia-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600"
                >
                  {t.fp_ki_cta}
                </a>
                <p className="mt-3 text-center text-xs leading-relaxed text-gray-500">
                  {t.fp_lead_note}
                </p>
              </div>

              <div className="mt-6 min-w-0">
                <p className="text-sm font-semibold text-gray-900">{t.fp_fertig}</p>
                {ergebnis.headline && (
                  <p className="mt-1 text-lg font-bold text-gray-900">{ergebnis.headline}</p>
                )}
                {ergebnis.unterzeile && (
                  <p className="text-sm text-gray-500">{ergebnis.unterzeile}</p>
                )}

                {ergebnis.tags && ergebnis.tags.length > 0 && (
                  <div className="mt-5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                      {t.fp_tags_title}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {ergebnis.tags.slice(0, FOTO_PIN_TAGS_FREI).map((tag) => (
                        <span
                          key={tag}
                          className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-700"
                        >
                          {tag}
                        </span>
                      ))}
                      <span className="rounded-lg border border-dashed border-gray-300 px-2.5 py-1 text-xs font-medium text-gray-400">
                        +{Math.max(0, (ergebnis.tagsGesamt ?? 13) - ergebnis.tags.length)}
                      </span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-gray-500">
                      {t.fp_tags_probe.replace(/13/g, String(ergebnis.tagsGesamt ?? 13))}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        {/* Voller KI-Pin-Design-Weg (Owner-Auftrag 29.12.2026): bleibt, aber
            nur solange KEINE Vorschau erzeugt wurde — sobald das KI-Bild da
            ist, gewinnt der neue CTA direkt unter dem Bild (Owner-Auftrag
            2027-01-01). */}
        {!ergebnis && (
          <div className="mt-5 text-center">
            <a
              href={veredelnHref}
              onClick={merkeToken}
              data-testid="fotopin-ki-pin-design-cta"
              className="inline-flex min-h-[56px] w-full items-center justify-center rounded-2xl bg-gradient-to-r from-blue-600 via-violet-600 to-fuchsia-600 px-6 py-4 text-center text-base font-bold leading-snug text-white shadow-xl shadow-violet-600/35 ring-1 ring-white/25 ring-inset transition-all duration-200 hover:from-blue-700 hover:via-violet-700 hover:to-fuchsia-700 hover:shadow-2xl hover:shadow-violet-600/45 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 sm:text-lg"
            >
              {t.fp_veredeln_button}
            </a>
          </div>
        )}
        {/* Hinweis unter der Box (Owner-Entscheid 27.12.2026) — sichtbar ohne
            Anmeldung, vor und nach der Vorschau. */}
        <p
          data-testid="fotopin-ki-hintergrund-tipp"
          className="mx-auto mt-4 max-w-3xl rounded-xl border border-purple-200 bg-purple-50 px-4 py-3 text-center text-sm leading-relaxed text-purple-900"
        >
          {t.fp_ki_hintergrund_tipp}
        </p>
      </div>
    </section>
  );
}
