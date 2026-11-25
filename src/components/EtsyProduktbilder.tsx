import { useCallback, useRef, useState } from 'react';
import { useUser } from '@clerk/clerk-react';

import { BildDownload } from '~/components/BildDownload';
import { CostHintView, useCostState } from '~/components/CostHint';
import {
  ETSY_PRODUKTBILD_ANZAHL,
  ETSY_PRODUKTBILD_FORMAT,
  ETSY_PRODUKTBILD_SZENEN,
  buildEtsyProduktbildPrompt,
  type EtsyProduktbildSzene,
} from '~/lib/etsy-produktbild-prompt';
import {
  ImageStreamQuotaError,
  ImageStreamServerError,
  ImageStreamUnavailableError,
  runImageStream,
} from '~/lib/image-studio-stream';
import { refreshUsage } from '~/lib/usage-client';
import { useTranslation, type Translations } from '~/i18n';

// ─────────────────────────────────────────────────────────────────────────────
// Fünf optionale KI-Produktbilder im Etsy-Generator (2026-11-25)
// ─────────────────────────────────────────────────────────────────────────────
// Freiwilliger Block UNTER dem fertigen Listing. Kein Teil des Pflichtwegs: das
// Listing ist ohne ihn fertig. Preis, Dauer und Grenze stehen VOR dem Klick.
//
// FREISCHALTUNG: Der Owner hat die Funktion vorbereiten lassen, aber
// kostenpflichtige Bilder noch NICHT freigegeben (Entscheid 25.11., D1/D2).
// Solange `PRODUKTBILDER_FREIGESCHALTET` false ist, ist der Knopf sichtbar und
// gesperrt — es wird kein Aufruf ausgelöst, nichts erzeugt, nichts gebucht.
// Zum Freischalten: genau diese eine Konstante auf true setzen.
// ─────────────────────────────────────────────────────────────────────────────
// 2026-11-25: Der Block ist im Generator AUSGEBLENDET (siehe
// src/routes/app/generate/etsy.tsx, FUNF_BILDER_BLOCK_ANZEIGEN) — dieser Wert
// bleibt false, damit ein versehentliches Einblenden nicht sofort Bilder bucht.
const PRODUKTBILDER_FREIGESCHALTET = false;

/** Szenen-Beschriftungen (i18n-Keys, Reihenfolge = Erzeugungsreihenfolge). */
const SZENEN_LABEL: Record<EtsyProduktbildSzene, keyof Translations> = {
  freisteller: 'etsy_bilder_szene_freisteller',
  lifestyle: 'etsy_bilder_szene_lifestyle',
  nahaufnahme: 'etsy_bilder_szene_nahaufnahme',
  arrangement: 'etsy_bilder_szene_arrangement',
  werkstatt: 'etsy_bilder_szene_werkstatt',
};

export interface EtsyProduktbilderProps {
  /** Steht in dieser Ansicht schon ein fertiges Listing? */
  hatListing: boolean;
  /** Produktidee, aus der das Listing entstand (Quelle des Prompts). */
  produktIdee: string;
  /** Projekt-Zuordnung der dauerhaften Ablage (K4-B) — optional. */
  projectId?: string | null;
  /** Liegt ein eigenes Foto als Vorlage vor? (Foto-Feld folgt in einem eigenen Schritt.) */
  hatFoto?: boolean;
}

type Lauf = {
  aktiv: boolean;
  /** In diesem Lauf fertig gewordene Bilder. */
  fertig: number;
  /** In diesem Lauf NICHT erzeugte Bilder (dafür wurde nichts gebucht). */
  nichtErzeugt: number;
};

export function EtsyProduktbilder({
  hatListing,
  produktIdee,
  projectId = null,
  hatFoto = false,
}: EtsyProduktbilderProps) {
  const { t } = useTranslation();
  const { user } = useUser();
  const costState = useCostState(user?.id);

  const [bilder, setBilder] = useState<(string | null)[]>(() =>
    Array.from({ length: ETSY_PRODUKTBILD_ANZAHL }, () => null),
  );
  const [aktiv, setAktiv] = useState<number | null>(null);
  const [vorschau, setVorschau] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [lauf, setLauf] = useState<Lauf | null>(null);
  // Doppelklick-Riegel: ein Satz läuft höchstens einmal gleichzeitig.
  const laeuftRef = useRef(false);

  const hatIdee = produktIdee.trim().length > 0;
  // Sperre bei Rest unter 5 (Owner-Vorgabe: Kostenpflichtiges vor dem Klick
  // sichtbar). Der Owner-/Admin-Override hat keinen Zähler und keine Sperre.
  const zuWenig =
    Boolean(costState.usage) && !costState.isOwner && (costState.usage?.remaining ?? 0) < ETSY_PRODUKTBILD_ANZAHL;
  const laeuft = lauf?.aktiv === true;
  const gesperrt = !PRODUKTBILDER_FREIGESCHALTET || !hatListing || !hatIdee || zuWenig || laeuft;

  /** Ein Bild erzeugen. Rückgabe sagt dem Lauf, wie es ausgegangen ist. */
  const erzeuge = useCallback(
    async (szene: EtsyProduktbildSzene, index: number): Promise<'fertig' | 'fehler' | 'gesperrt'> => {
      const prompt = buildEtsyProduktbildPrompt(produktIdee, szene);
      if (!prompt) return 'fehler';
      setAktiv(index);
      setVorschau(null);
      try {
        const done = await runImageStream({
          body: {
            prompt,
            aspectRatio: ETSY_PRODUKTBILD_FORMAT,
            ...(projectId ? { projectId } : {}),
          },
          onPartial: (p) => setVorschau(p.dataUrl),
        });
        // Gebucht ist gebucht: der Zähler wird sofort nachgezogen.
        refreshUsage();
        setBilder((prev) => prev.map((bild, i) => (i === index ? done.url : bild)));
        return 'fertig';
      } catch (err) {
        if (err instanceof ImageStreamQuotaError) {
          refreshUsage();
          setFehler(t.cost_hint_blocked);
          return 'gesperrt';
        }
        if (err instanceof ImageStreamUnavailableError) {
          setFehler(t.pinimg_error_unavailable);
        } else if (err instanceof ImageStreamServerError) {
          setFehler(`${t.etsy_bilder_fehler} ${err.message}`.trim());
        } else {
          setFehler(t.etsy_bilder_fehler);
        }
        return 'fehler';
      } finally {
        setAktiv(null);
        setVorschau(null);
      }
    },
    [produktIdee, projectId, t],
  );

  /** Fünf Bilder NACHEINANDER (je Nutzer läuft genau ein Stream). */
  const starteSatz = useCallback(async () => {
    if (gesperrt || laeuftRef.current) return;
    laeuftRef.current = true;
    setFehler(null);
    setBilder(Array.from({ length: ETSY_PRODUKTBILD_ANZAHL }, () => null));
    setLauf({ aktiv: true, fertig: 0, nichtErzeugt: 0 });

    let fertig = 0;
    let nichtErzeugt = 0;
    for (let index = 0; index < ETSY_PRODUKTBILD_SZENEN.length; index += 1) {
      const ergebnis = await erzeuge(ETSY_PRODUKTBILD_SZENEN[index], index);
      if (ergebnis === 'fertig') {
        fertig += 1;
      } else {
        nichtErzeugt += 1;
      }
      setLauf({ aktiv: true, fertig, nichtErzeugt });
      // Kontingent zu Ende: nicht weiterlaufen — der Rest wäre nur ein Fehler.
      if (ergebnis === 'gesperrt') {
        nichtErzeugt += ETSY_PRODUKTBILD_SZENEN.length - index - 1;
        break;
      }
    }
    setLauf({ aktiv: false, fertig, nichtErzeugt });
    laeuftRef.current = false;
  }, [gesperrt, erzeuge]);

  /** „Anders" — genau diese Szene neu, kostet 1 Einheit. */
  const anders = useCallback(
    async (szene: EtsyProduktbildSzene, index: number) => {
      if (!PRODUKTBILDER_FREIGESCHALTET || laeuftRef.current) return;
      if (costState.blocked) return;
      laeuftRef.current = true;
      setFehler(null);
      await erzeuge(szene, index);
      laeuftRef.current = false;
    },
    [costState.blocked, erzeuge],
  );

  const abbruch = lauf && !lauf.aktiv && lauf.nichtErzeugt > 0;

  return (
    <div
      data-testid="etsy-produktbilder"
      data-freigeschaltet={PRODUKTBILDER_FREIGESCHALTET ? 'ja' : 'nein'}
      className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm"
    >
      <h2 className="text-sm font-bold text-gray-900">{t.etsy_bilder_title}</h2>
      <p className="mt-1 text-xs leading-relaxed text-gray-600">{t.etsy_bilder_intro}</p>

      {/* Hinweis am Bild (Owner-Vorgabe 25.11.): ohne Foto eine KI-Szene, mit
          Foto bleibt das Produkt erkennbar, das Aussehen kann abweichen. */}
      <p
        data-testid="etsy-produktbilder-hinweis"
        className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800"
      >
        {hatFoto ? t.etsy_bilder_hinweis_mit_foto : t.etsy_bilder_hinweis_ohne_foto}
      </p>

      <div className="mt-4 flex flex-col gap-2">
        <CostHintView state={costState} units={ETSY_PRODUKTBILD_ANZAHL} testId="etsy-produktbilder-kosten" />
        <p className="text-xs leading-snug text-gray-600">{t.etsy_bilder_dauer}</p>

        {zuWenig ? (
          <p
            data-testid="etsy-produktbilder-zu-wenig"
            className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium leading-relaxed text-red-700"
          >
            {t.etsy_bilder_zu_wenig
              .replace('%d', String(costState.usage?.remaining ?? 0))
              .replace('%d', String(ETSY_PRODUKTBILD_ANZAHL))}
          </p>
        ) : null}

        {!hatListing ? (
          <p className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-600">
            {t.etsy_bilder_no_listing}
          </p>
        ) : null}

        {!PRODUKTBILDER_FREIGESCHALTET ? (
          <p
            data-testid="etsy-produktbilder-gesperrt"
            className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-600"
          >
            {t.etsy_bilder_nicht_frei}
          </p>
        ) : null}

        <button
          type="button"
          onClick={() => void starteSatz()}
          disabled={gesperrt}
          data-testid="etsy-produktbilder-start"
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-neutral-900 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-600"
        >
          🖼️ {laeuft ? t.etsy_bilder_laeuft.replace('%d', String((lauf?.fertig ?? 0) + 1)) : t.etsy_bilder_cta}
        </button>

        {fehler ? (
          <p role="status" className="text-xs leading-relaxed text-red-700">
            {fehler}
          </p>
        ) : null}

        {/* Ehrlicher Abbruch: was fertig ist, bleibt — der Rest wird benannt. */}
        {abbruch ? (
          <p
            data-testid="etsy-produktbilder-abbruch"
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800"
          >
            {t.etsy_bilder_abbruch
              .replace('%d', String(lauf?.fertig ?? 0))
              .replace('%d', String(ETSY_PRODUKTBILD_ANZAHL))
              .replace('%d', String(lauf?.nichtErzeugt ?? 0))}
          </p>
        ) : null}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {ETSY_PRODUKTBILD_SZENEN.map((szene, index) => {
          const bild = bilder[index];
          const istAktiv = aktiv === index;
          const szeneLabel = String(t[SZENEN_LABEL[szene]]);
          return (
            <div
              key={szene}
              data-testid={`etsy-produktbild-${szene}`}
              data-status={bild ? 'fertig' : istAktiv ? 'laeuft' : 'leer'}
              className="flex flex-col gap-2 rounded-xl border border-gray-200 p-3"
            >
              <p className="text-xs font-semibold text-gray-900">{szeneLabel}</p>
              <div className="aspect-square w-full overflow-hidden rounded-lg border border-gray-100 bg-gray-50">
                {bild ? (
                  <img src={bild} alt={szeneLabel} className="h-full w-full object-cover" />
                ) : istAktiv && vorschau ? (
                  <img src={vorschau} alt={szeneLabel} className="h-full w-full object-cover opacity-70" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center px-3 text-center text-[11px] leading-snug text-gray-500">
                    {istAktiv ? t.etsy_bilder_kachel_laeuft : t.etsy_bilder_kachel_leer}
                  </div>
                )}
              </div>

              {bild ? (
                <div className="flex flex-col gap-2">
                  <BildDownload
                    url={bild}
                    dateiname={`growimo-etsy-produktbild-${szene}.png`}
                    testId={`etsy-produktbild-${szene}-download`}
                  />
                  <button
                    type="button"
                    onClick={() => void anders(szene, index)}
                    disabled={!PRODUKTBILDER_FREIGESCHALTET || laeuft || costState.blocked}
                    data-testid={`etsy-produktbild-${szene}-anders`}
                    className="inline-flex items-center justify-center rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-400"
                  >
                    ↻ {t.etsy_bilder_anders}
                  </button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <p className="mt-3 text-[11px] leading-snug text-gray-500">{t.etsy_bilder_anders_hinweis}</p>
    </div>
  );
}
