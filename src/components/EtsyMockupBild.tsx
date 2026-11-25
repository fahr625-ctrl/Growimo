import { useCallback, useEffect, useRef, useState } from 'react';
import { useUser } from '@clerk/clerk-react';

import { BildDownload } from '~/components/BildDownload';
import { CostHintView, useCostState } from '~/components/CostHint';
import {
  ETSY_PRODUKTBILD_FORMAT,
  buildEtsyProduktbildPrompt,
} from '~/lib/etsy-produktbild-prompt';
import {
  ImageStreamBusyError,
  ImageStreamQuotaError,
  ImageStreamServerError,
  ImageStreamUnavailableError,
  runImageStream,
} from '~/lib/image-studio-stream';
import { refreshUsage } from '~/lib/usage-client';
import { useTranslation } from '~/i18n';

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
  const gesperrt = !hatListing || !hatIdee || costState.blocked || laeuft;

  const erstelle = useCallback(async () => {
    if (laeuftRef.current) return;
    const prompt = buildEtsyProduktbildPrompt(produktIdee, ETSY_MOCKUP_BILD_SZENE);
    if (!prompt) {
      // Ohne Produktidee gibt es keinen Prompt und damit kein Bild (fail-closed).
      setZustand('fehler');
      setFehler(t.etsy_mockup_bild_no_listing);
      return;
    }

    laeuftRef.current = true;
    setZustand('laeuft');
    setFehler(null);
    setVorschau(null);
    setGespeichert(null);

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
          onPartial: (partial) => setVorschau(partial.dataUrl),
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
    } catch (err) {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (err instanceof EtsyMockupZeitlimitError || controller.signal.aborted) {
        // Zeitlimit oder Seitenwechsel: kein Bild angekommen. Nichts wird als
        // Erfolg behauptet — und der Hinweis sagt, dass ein serverseitig fertig
        // gewordenes Bild trotzdem berechnet sein kann.
        refreshUsage();
        setZustand('fehler');
        setFehler(t.etsy_mockup_bild_zeitlimit);
      } else if (err instanceof ImageStreamQuotaError) {
        refreshUsage();
        setZustand('fehler');
        setFehler(t.cost_hint_blocked);
      } else if (err instanceof ImageStreamBusyError) {
        setZustand('fehler');
        setFehler(t.etsy_mockup_bild_busy);
      } else if (err instanceof ImageStreamUnavailableError) {
        setZustand('fehler');
        setFehler(t.pinimg_error_unavailable);
      } else if (err instanceof ImageStreamServerError) {
        setZustand('fehler');
        setFehler(`${t.etsy_mockup_bild_fehler} ${err.message}`.trim());
      } else {
        setZustand('fehler');
        setFehler(t.etsy_mockup_bild_fehler);
      }
    } finally {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      abbruchRef.current = null;
      setVorschau(null);
      laeuftRef.current = false;
    }
  }, [produktIdee, projectId, t]);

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

        {/* Fortschritt zeigt den tatsächlichen Stand: Anfrage läuft, oder ein
            Zwischenbild des Modells ist da und das fertige Bild folgt. */}
        {laeuft ? (
          <p
            data-testid="etsy-mockup-bild-fortschritt"
            data-stand={vorschau ? 'zwischenbild' : 'wartet'}
            role="status"
            aria-live="polite"
            className="text-xs leading-relaxed text-gray-600"
          >
            {vorschau ? t.etsy_mockup_bild_zwischenbild : t.etsy_mockup_bild_wartet}
          </p>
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
