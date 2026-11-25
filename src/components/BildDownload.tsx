import { useEffect, useRef, useState } from 'react';

import { useTranslation } from '~/i18n';

/**
 * PNG-Download, der auch auf Android trägt (2026-11-25).
 *
 * Zwei Wege, ein Ziel:
 *  1. `<a download>` auf einer Blob-URL — der übliche Weg am Desktop und in
 *     Chrome. Auf Android ignoriert der Browser das `download`-Attribut
 *     teilweise und öffnet das Bild nur; dann landet nichts in der Galerie.
 *  2. Deshalb der sichtbare Rückfall: „lange drücken → Bild speichern".
 *
 * Wann der Hinweis erscheint: nach dem Klick — auf Geräten mit grober
 * Zeigeeingabe (Touch) sofort, sonst nach kurzer Wartezeit, wenn die Seite noch
 * sichtbar ist (ein gestarteter Download schickt die Seite nicht in den
 * Hintergrund, ein geöffnetes Bild in Chrome schon).
 */
export function BildDownload({
  url,
  dateiname,
  className = '',
  testId,
}: {
  url: string;
  dateiname: string;
  className?: string;
  testId?: string;
}) {
  const { t } = useTranslation();
  const [hinweis, setHinweis] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  function geklickt() {
    if (timerRef.current) clearTimeout(timerRef.current);
    const grob =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    if (grob) {
      setHinweis(true);
      return;
    }
    timerRef.current = setTimeout(() => {
      if (document.visibilityState === 'visible') setHinweis(true);
    }, 1500);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <a
        href={url}
        download={dateiname}
        onClick={geklickt}
        data-testid={testId}
        className={`inline-flex items-center justify-center rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white ${className}`}
      >
        {t.mockups_download}
      </a>
      <p
        aria-live="polite"
        data-testid={testId ? `${testId}-hinweis` : undefined}
        className={`max-w-xs text-[11px] leading-snug text-neutral-600 ${hinweis ? '' : 'hidden'}`}
      >
        {t.mockups_download_hint}
      </p>
    </div>
  );
}
