import { useCallback, useEffect, useRef, useState } from 'react';
import { useUser } from '@clerk/clerk-react';

import { BildFortschritt } from '~/components/BildFortschritt';
import { BildDownload } from '~/components/BildDownload';
import { CostHintView, useCostState } from '~/components/CostHint';
import {
  ETSY_PRODUKTBILD_FORMAT,
  buildEtsyProduktbildPrompt,
} from '~/lib/etsy-produktbild-prompt';
import {
  ImageStreamBusyError,
  ImageStreamQuotaError,
  ImageStreamUnavailableError,
  runImageStream,
} from '~/lib/image-studio-stream';
import { refreshUsage } from '~/lib/usage-client';
import { useTranslation } from '~/i18n';
// Fix 2026-11-29 (Punkt 3): Der Mockup-Pfad schreibt eine eigene analytics-Spur
// (Kanal `image`), damit ein Fehlschlag künftig zuordenbar ist — vorher
// hinterließ er weder DB-Zeile noch Kategorie.
import { trackAnalytics } from '~/lib/analytics-client';
import { classifyGenerationError } from '~/lib/analytics-error';
import { isProviderNotConfigured } from '~/lib/provider-not-configured';

// ─────────────────────────────────────────────────────────────────────────────
// EIN optionales Produktbild im Etsy-Generator (Owner-Auftrag 2026-11-25)
// ─────────────────────────────────────────────────────────────────────────────
// Der Pflichtweg endet beim Listing (Titel, Beschreibung, 13 Tags). Darunter
// steht genau EINE freiwillige Schaltfläche „Mockup erstellen": ein Klick
// erzeugt genau EIN Produktbild (1:1) aus der Produktidee — über die vorhandene
// Bildfunktion (`/api/image/stream`), mit der bestehenden dauerhaften Ablage
// (`generated_images`, sobald eine `projectId` vorliegt) und dem bestehenden
// Download (`BildDownload`).
//
// Keine Vorlagenauswahl, keine fünf Bilder, keine Kategorien, keine Bildpakete.
// Preis (Einheiten) und Dauer stehen VOR dem Klick; gesperrt ist der Knopf ohne
// fertiges Listing, ohne Produktidee, bei aufgebrauchtem Kontingent und während
// eines Laufs.
//
// Zuverlässigkeit:
//   • Zeitlimit im Client (`ETSY_MOCKUP_BILD_ZEITLIMIT_MS`): ein hängender
//     Stream endet als Fehler und nie in „entsteht …".
//   • Ehrliche Meldung je Ursache (Kontingent, belegter Stream, Zeitlimit,
//     Serverfehler) — kein stiller Abbruch.
//   • Gebucht wird serverseitig nur ein erfolgreiches Bild (withGenerationGuard
//     kompensiert bei Fehlschlag auf netto 0); die Oberfläche behauptet nichts
//     anderes.
// ─────────────────────────────────────────────────────────────────────────────

/** Kosten eines Bildes in Einheiten (eine Quelle für Anzeige und Sperre). */
export const ETSY_MOCKUP_BILD_EINHEITEN = 1;

/** Zeitlimit eines Laufs. Ein Bild dauert belegt ~75–90 s; 3 Minuten sind die
 *  harte Grenze, danach endet der Lauf als Fehler statt als „entsteht …". */
export const ETSY_MOCKUP_BILD_ZEITLIMIT_MS = 180_000;

/** Die eine Szene des optionalen Bildes: das Produkt vollständig und frei
 *  gestellt — die neutralste Präsentation für ein Etsy-Listing. */
const ETSY_MOCKUP_BILD_SZENE = 'freisteller' as const;

/** Der Lauf hat das Zeitlimit überschritten — eigenes Signal für die Meldung. */
export class EtsyMockupZeitlimitError extends Error {
  constructor() {
    super('Zeitlimit erreicht');
    this.name = 'EtsyMockupZeitlimitError';
  }
}

/**
 * Führt einen Lauf mit HARTEM Zeitlimit aus: nach `ms` endet er als
 * `EtsyMockupZeitlimitError`, auch wenn der Stream nie ein Ergebnis schickt.
 * Das ist der Riegel gegen ein hängendes „entsteht …": der Abbruch wird
 * zusätzlich an den Stream gereicht (`controller.abort()`), damit die
 * Verbindung wirklich zugeht — die Meldung hängt aber nicht daran.
 */
export async function mitZeitlimit<T>(
  lauf: Promise<T>,
  controller: AbortController,
  ms: number = ETSY_MOCKUP_BILD_ZEITLIMIT_MS,
): Promise<T> {
  // Der Verlierer des Wettlaufs darf keine unbehandelte Ablehnung hinterlassen.
  lauf.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      lauf,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new EtsyMockupZeitlimitError());
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type Zustand = 'leer' | 'laeuft' | 'fertig' | 'fehler';

/** Netzwerk-Abbruch auf Geräteebene (Browser-TypeError, je Browser anders benannt). */
function istNetzAbbruch(err: unknown): boolean {
  const m = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return /failed to fetch|fetch failed|network ?error|network request failed|load failed|network connection was lost|err_internet|err_network/i.test(
    m,
  );
}

/**
 * Nach Zeitlimit/Abbruch: liegt im Konto ein Bild, das WÄHREND dieses Laufs
 * entstanden ist? Der Server bucht nur ein fertig gewordenes Bild und legt es
 * dauerhaft ab — diese Abfrage ist deshalb die einzige belastbare Auskunft
 * darüber, ob eine Einheit verbraucht wurde. Lesen kostet nichts.
 *
 * Drei Ausgänge, weil „nichts gefunden" und „nicht nachschaubar" zwei
 * verschiedene Wahrheiten sind: `found` (Bild da), `none` (Konto geprüft, kein
 * neues Bild), `unknown` (Abfrage selbst gescheitert — dann wird nichts
 * behauptet).
 */
async function findeNeuesKontoBild(
  seitMs: number,
  projectId: string | null,
): Promise<{ status: 'found'; id: string } | { status: 'none' | 'unknown' }> {
  try {
    const res = await fetch('/api/images', { credentials: 'same-origin' });
    if (!res.ok) return { status: 'unknown' };
    const body = (await res.json()) as {
      images?: Array<{ id?: unknown; createdAt?: unknown; projectId?: unknown }>;
    };
    const liste = Array.isArray(body?.images) ? body.images : [];
    const treffer = liste
      .map((img) => ({
        id: typeof img?.id === 'string' ? img.id : '',
        at: Date.parse(String(img?.createdAt ?? '')),
        projectId: typeof img?.projectId === 'string' ? img.projectId : null,
      }))
      .filter((img) => img.id.length > 0 && Number.isFinite(img.at) && img.at >= seitMs - 5_000)
      .filter((img) => (projectId ? img.projectId === projectId : true))
      .sort((a, b) => b.at - a.at);
    const id = treffer[0]?.id;
    return id ? { status: 'found', id } : { status: 'none' };
  } catch {
    return { status: 'unknown' };
  }
}

export interface EtsyMockupBildProps {
  /** Steht in dieser Ansicht schon ein fertiges Listing? */
  hatListing: boolean;
  /** Produktidee, aus der das Listing entstand (Quelle des Prompts). */
  produktIdee: string;
  /** Projekt-Zuordnung der dauerhaften Ablage (K4-B) — optional. */
  projectId?: string | null;
}

export function EtsyMockupBild({
  hatListing,
  produktIdee,
  projectId = null,
}: EtsyMockupBildProps) {
  const { t } = useTranslation();
  const { user } = useUser();
  const costState = useCostState(user?.id);

  const [zustand, setZustand] = useState<Zustand>('leer');
  const [bild, setBild] = useState<string | null>(null);
  const [vorschau, setVorschau] = useState<string | null>(null);
  const [gespeichert, setGespeichert] = useState<boolean | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // Ehrlicher Hinweis ohne Fehlerfarbe (z. B. „Bild ist doch fertig geworden").
  const [hinweis, setHinweis] = useState<string | null>(null);
  // Fortschrittsanzeige (2026-11-30): Startzeitpunkt ab dem Klick und die Phase,
  // die aus einem ECHTEN Ereignis kommt (Zwischenbild des Streams).
  const [fortschrittStart, setFortschrittStart] = useState<number | null>(null);
  const [fortschrittPhase, setFortschrittPhase] = useState<'modell' | 'feinschliff'>('modell');

  // Doppelklick-Riegel: höchstens ein Lauf gleichzeitig (je Nutzer läuft
  // serverseitig ohnehin genau ein Stream — der zweite bekäme 429).
  const laeuftRef = useRef(false);
  const abbruchRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Beim Verlassen der Seite: Lauf sauber beenden, keinen Timer zurücklassen.
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      abbruchRef.current?.abort();
    },
    [],
  );

  const hatIdee = produktIdee.trim().length > 0;
  const laeuft = zustand === 'laeuft';
  // Fix 2026-11-29 (Punkt 3): Der Knopf ist NIE still gesperrt. Gesperrt wird nur
  // während eines Laufs und bei aufgebrauchtem Kontingent (dafür steht der
  // Kostenhinweis daneben). Fehlt Listing oder Produktidee, sagt der KLICK den
  // Grund — statt eines grauen Knopfes ohne Erklärung.
  const gesperrt = costState.blocked || laeuft;

  const erstelle = useCallback(async () => {
    if (laeuftRef.current) return;
    setHinweis(null);
    // Fix 2026-11-29: Nie ein toter Knopf — fehlt etwas, sagt der Klick den Grund.
    if (!hatIdee) {
      setZustand('fehler');
      setFehler(t.etsy_mockup_bild_keine_idee);
      return;
    }
    if (!hatListing) {
      setZustand('fehler');
      setFehler(t.etsy_mockup_bild_no_listing);
      return;
    }
    const prompt = buildEtsyProduktbildPrompt(produktIdee, ETSY_MOCKUP_BILD_SZENE);
    if (!prompt) {
      // Fail-closed: ohne Prompt kein Bild — aber mit lesbarer Ursache.
      setZustand('fehler');
      setFehler(t.etsy_mockup_bild_keine_idee);
      return;
    }

    laeuftRef.current = true;
    setZustand('laeuft');
    setFortschrittStart(Date.now());
    setFortschrittPhase('modell');
    setFehler(null);
    setVorschau(null);
    setGespeichert(null);
    setBild(null);

    const start = Date.now();
    // Spur (Fix 2026-11-29): jeder Lauf hinterlässt einen Anfang — sonst ist ein
    // Fehlschlag im Mockup-Pfad später nicht zuordenbar.
    try {
      trackAnalytics('generation_started', { channel: 'image', status: 'started' });
    } catch {
      /* analytics must never block */
    }

    const controller = new AbortController();
    abbruchRef.current = controller;
    try {
      // Zeitlimit: ein hängender Stream endet als Fehler, nicht als „entsteht …".
      const done = await mitZeitlimit(
        runImageStream({
          body: {
            prompt,
            aspectRatio: ETSY_PRODUKTBILD_FORMAT,
            ...(projectId ? { projectId } : {}),
          },
          onPartial: (partial) => {
            setVorschau(partial.dataUrl);
            setFortschrittPhase('feinschliff');
          },
          signal: controller.signal,
        }),
        controller,
      );
      if (timerRef.current) clearTimeout(timerRef.current);
      // Gebucht ist gebucht: der Zähler wird sofort nachgezogen.
      refreshUsage();
      setBild(done.url);
      setGespeichert(done.saved === true);
      setZustand('fertig');
      try {
        trackAnalytics('generation_finished', {
          channel: 'image',
          status: 'done',
          durationMs: Date.now() - start,
        });
      } catch {
        /* analytics must never block */
      }
    } catch (err) {
      if (timerRef.current) clearTimeout(timerRef.current);
      // Spur (Fix 2026-11-29): Kategorie + Code, niemals die Meldung selbst.
      try {
        const cls = classifyGenerationError(
          err,
          err instanceof EtsyMockupZeitlimitError ? 'timeout' : null,
        );
        trackAnalytics('generation_finished', {
          channel: 'image',
          status: 'error',
          durationMs: Date.now() - start,
          errorCategory: cls.category,
          errorCode: cls.code,
        });
      } catch {
        /* analytics must never block */
      }
      if (err instanceof ImageStreamQuotaError) {
        refreshUsage();
        setZustand('fehler');
        setFehler(t.cost_hint_blocked);
      } else if (err instanceof ImageStreamBusyError) {
        setZustand('fehler');
        setFehler(t.etsy_mockup_bild_busy);
      } else if (err instanceof ImageStreamUnavailableError) {
        setZustand('fehler');
        setFehler(t.pinimg_error_unavailable);
      } else if (
        err instanceof EtsyMockupZeitlimitError ||
        controller.signal.aborted ||
        istNetzAbbruch(err)
      ) {
        // Zeitlimit, Seitenwechsel oder abgerissene Verbindung: NICHTS behaupten,
        // sondern im Konto nachsehen und dann ehrlich sagen, was gilt —
        // „Bild ist doch fertig geworden" oder „nichts berechnet".
        refreshUsage();
        const konto = await findeNeuesKontoBild(start, projectId ?? null);
        if (konto.status === 'found') {
          setBild(`/api/images/${konto.id}`);
          setGespeichert(true);
          setZustand('fertig');
          setFehler(null);
          setHinweis(t.etsy_mockup_bild_doch_fertig);
        } else {
          setZustand('fehler');
          setFehler(
            konto.status === 'none'
              ? t.etsy_mockup_bild_nichts_berechnet
              : istNetzAbbruch(err)
                ? t.etsy_mockup_bild_netz
                : t.etsy_mockup_bild_zeitlimit,
          );
        }
      } else if (isProviderNotConfigured(err)) {
        setZustand('fehler');
        setFehler(t.etsy_mockup_bild_provider_fehlt);
      } else {
        // Fix 2026-11-29: Die echte Ursache wird NIE mehr verworfen — auch eine
        // leere Meldung bekommt einen lesbaren deutschen Satz.
        const roh = err instanceof Error ? err.message.trim() : typeof err === 'string' ? err.trim() : '';
        setZustand('fehler');
        if (!roh) setFehler(t.etsy_mockup_bild_ohne_grund);
        else setFehler(`${t.etsy_mockup_bild_fehler} ${roh}`.trim());
      }
    } finally {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      abbruchRef.current = null;
      setFortschrittStart(null);
      setVorschau(null);
      laeuftRef.current = false;
    }
  }, [produktIdee, projectId, t, hatIdee, hatListing]);

  return (
    <div
      data-testid="etsy-mockup-bild"
      data-status={zustand}
      className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm"
    >
      <h2 className="text-sm font-bold text-gray-900">{t.etsy_mockup_bild_title}</h2>
      <p className="mt-1 text-xs leading-relaxed text-gray-600">{t.etsy_mockup_bild_intro}</p>

      {/* Hinweis am Bild: eine KI-Szene ist kein Foto des Produkts. */}
      <p
        data-testid="etsy-mockup-bild-hinweis"
        className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800"
      >
        {t.etsy_mockup_bild_hinweis}
      </p>

      <div className="mt-4 flex flex-col gap-2">
        {/* Kosten und Dauer stehen VOR dem Klick. */}
        <CostHintView
          state={costState}
          units={ETSY_MOCKUP_BILD_EINHEITEN}
          testId="etsy-mockup-bild-kosten"
        />
        <p className="text-xs leading-snug text-gray-600">{t.etsy_mockup_bild_dauer}</p>

        {!hatListing ? (
          <p className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-600">
            {t.etsy_mockup_bild_no_listing}
          </p>
        ) : null}

        <button
          type="button"
          onClick={() => void erstelle()}
          disabled={gesperrt}
          data-testid="etsy-mockup-bild-start"
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-neutral-900 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-600"
        >
          🖼️ {laeuft ? t.etsy_mockup_bild_laeuft : t.etsy_mockup_bild_cta}
        </button>

        {/* Fortschritt (2026-11-30): benannte Phasen, mitlaufende Uhr und die
            ehrliche Erwartung — kein Prozentbalken, weil der Server keinen
            Fortschritt in Prozent meldet. */}
        {laeuft ? (
          <BildFortschritt
            startZeit={fortschrittStart}
            aktivIndex={fortschrittPhase === 'feinschliff' ? 2 : 1}
            schritte={[
              t.bild_fortschritt_phase_auftrag,
              t.bild_fortschritt_phase_modell,
              t.bild_fortschritt_phase_feinschliff,
            ]}
            testId="etsy-mockup-bild-fortschritt"
          />
        ) : null}

        {fehler ? (
          <p
            data-testid="etsy-mockup-bild-fehler"
            role="status"
            className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs leading-relaxed text-red-700"
          >
            {fehler}
          </p>
        ) : null}

        {/* Ergebnis der Nachschau nach Zeitlimit/Abbruch — kein Fehler, sondern
            die geprüfte Wahrheit („doch fertig" oder „nichts berechnet"). */}
        {hinweis ? (
          <p
            data-testid="etsy-mockup-bild-hinweis-status"
            role="status"
            className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-700"
          >
            {hinweis}
          </p>
        ) : null}
      </div>

      {bild ? (
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-start">
          <div className="w-full max-w-[240px] overflow-hidden rounded-lg border border-gray-200 bg-gray-50">
            <img
              src={bild}
              alt={t.etsy_mockup_bild_title}
              data-testid="etsy-mockup-bild-ergebnis"
              className="block aspect-square w-full object-cover"
            />
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <p
              data-testid="etsy-mockup-bild-status"
              className="text-xs leading-relaxed text-gray-700"
            >
              {gespeichert ? t.etsy_mockup_bild_gespeichert : t.etsy_mockup_bild_nicht_gespeichert}
            </p>
            <BildDownload
              url={bild}
              dateiname="growimo-etsy-produktbild.png"
              testId="etsy-mockup-bild-download"
            />
          </div>
        </div>
      ) : null}

      {laeuft && vorschau ? (
        <div className="mt-4 w-full max-w-[240px] overflow-hidden rounded-lg border border-gray-200 bg-gray-50">
          <img
            src={vorschau}
            alt={t.etsy_mockup_bild_laeuft}
            className="block aspect-square w-full object-cover opacity-70"
          />
        </div>
      ) : null}
    </div>
  );
}
