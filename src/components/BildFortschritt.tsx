import { useEffect, useState } from 'react';

import { useTranslation } from '~/i18n';

// ─────────────────────────────────────────────────────────────────────────────
// Ehrliche Fortschrittsanzeige für die Bilderstellung (Owner-Auftrag 2026-11-30)
// ─────────────────────────────────────────────────────────────────────────────
// Gezeigt wird nur, was WIRKLICH passiert:
//   • benannte Phasen (Auftrag übergeben → Modell zeichnet → Feinschliff →
//     Zusammensetzen), deren Stand aus echten Ereignissen kommt (Klick,
//     Zwischenbild des Streams, Renderer),
//   • eine mitlaufende, gestoppte Uhr in Sekunden ab dem Klick,
//   • die ehrliche Erwartung („meist 30–40 Sekunden") — und ein Hinweis, wenn
//     es länger dauert.
// Es gibt KEINEN Prozentbalken: der Server meldet keinen Fortschritt in Prozent,
// jede Zahl darüber wäre erfunden.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ab dieser Laufzeit gilt der Lauf als „länger als üblich". Belegt gemessen
 * (2026-11-30, `quality=medium`): 1:1 35,2 s, 2:3 28,9 s. 45 s lässt den
 * üblichen Bereich plus Reserve durch und behauptet nichts über die Ursache.
 */
export const BILD_FORTSCHRITT_LANGSAM_AB_SEKUNDEN = 45;

export interface BildFortschrittProps {
  /** Startzeitpunkt (ms seit Epoche) — `null` blendet die Anzeige aus. */
  startZeit: number | null;
  /** Die Phasen in Reihenfolge, bereits übersetzt (Namen aus dem Aufrufer). */
  schritte: readonly string[];
  /** Index der gerade laufenden Phase; alles davor gilt als erledigt. */
  aktivIndex: number;
  testId: string;
  /**
   * Erwartungstext oben in der Box. Fehlt er, gilt der kurze Text für EIN
   * Bild (`bild_fortschritt_erwartung`, 30–40 s). Der Paketlauf erzeugt
   * mehrere Bilder und übergibt deshalb seine eigene, längere Erwartung
   * (`bild_fortschritt_erwartung_paket`, 60–90 s).
   */
  erwartung?: string;
}

export function BildFortschritt({ startZeit, schritte, aktivIndex, testId, erwartung }: BildFortschrittProps) {
  const { t } = useTranslation();
  const [sekunden, setSekunden] = useState(0);

  useEffect(() => {
    if (startZeit === null) {
      setSekunden(0);
      return;
    }
    const tick = () => setSekunden(Math.max(0, Math.floor((Date.now() - startZeit) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [startZeit]);

  if (startZeit === null) return null;

  const langsam = sekunden >= BILD_FORTSCHRITT_LANGSAM_AB_SEKUNDEN;

  return (
    <div
      data-testid={testId}
      data-sekunden={sekunden}
      data-phase={aktivIndex}
      data-langsam={langsam ? 'ja' : 'nein'}
      className="w-full rounded-xl border border-purple-200 bg-purple-50 px-3 py-2.5 text-xs text-purple-900"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-semibold">{erwartung ?? t.bild_fortschritt_erwartung}</span>
        {/* Die Uhr läuft sichtbar mit; für Screenreader ist sie ausgeblendet,
            damit nicht jede Sekunde vorgelesen wird. */}
        <span
          data-testid={`${testId}-sekunden`}
          aria-hidden="true"
          className="tabular-nums font-semibold text-purple-700"
        >
          {t.bild_fortschritt_sekunden.replace('%d', String(sekunden))}
        </span>
      </div>

      <ol className="mt-2 space-y-1" role="status" aria-live="polite">
        {schritte.map((label, index) => {
          const erledigt = index < aktivIndex;
          const aktiv = index === aktivIndex;
          return (
            <li
              key={label}
              data-testid={`${testId}-schritt-${index}`}
              data-stand={erledigt ? 'erledigt' : aktiv ? 'laeuft' : 'offen'}
              className={`flex items-start gap-2 ${
                erledigt ? 'text-purple-700' : aktiv ? 'font-semibold text-purple-900' : 'text-purple-400'
              }`}
            >
              <span aria-hidden="true" className="mt-[1px] w-3 shrink-0 text-center">
                {erledigt ? '✓' : aktiv ? '●' : '○'}
              </span>
              <span className="min-w-0">{label}</span>
            </li>
          );
        })}
      </ol>

      {langsam && (
        <p
          data-testid={`${testId}-langsam`}
          className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 leading-relaxed text-amber-900"
        >
          {t.bild_fortschritt_langsam}
        </p>
      )}
    </div>
  );
}
