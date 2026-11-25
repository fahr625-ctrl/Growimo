import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';

import { BildDownload } from '~/components/BildDownload';
import { ladeListingBild, type ListingBild } from '~/lib/etsy-listing-bild';
import { useTranslation } from '~/i18n';

/**
 * Das Listing-Bild des Etsy-Listings (2026-11-25).
 *
 * Quelle ist der Knopf „Für Etsy-Listing übernehmen" im Mockup-Ablauf
 * (`/mockups`). Das PNG liegt danach im Browser (IndexedDB, siehe
 * `src/lib/etsy-listing-bild.ts`) — kein Server, keine Datenbank, keine Einheit,
 * kein KI-Aufruf. Hier wird es nur gezeigt und heruntergeladen.
 *
 * Gibt es (noch) kein übernommenes Bild, steht hier ein Hinweis mit Weg zum
 * Mockup-Ablauf — nie ein leerer Kasten und nie ein stiller Fehler.
 */
export function EtsyListingBild({ hatListing }: { hatListing: boolean }) {
  const { t } = useTranslation();
  const [zustand, setZustand] = useState<'laedt' | 'leer' | 'da'>('laedt');
  const [bild, setBild] = useState<ListingBild | null>(null);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let abgebrochen = false;
    let objektUrl: string | null = null;
    void (async () => {
      const gelesen = await ladeListingBild();
      if (abgebrochen) return;
      if (!gelesen) {
        setZustand('leer');
        return;
      }
      objektUrl = URL.createObjectURL(gelesen.blob);
      setBild(gelesen);
      setUrl(objektUrl);
      setZustand('da');
    })();
    return () => {
      abgebrochen = true;
      if (objektUrl) URL.revokeObjectURL(objektUrl);
    };
  }, []);

  return (
    <div
      data-testid="etsy-listing-bild"
      className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm"
    >
      <h2 className="text-sm font-bold text-gray-900">{t.etsy_bild_title}</h2>

      {zustand === 'laedt' ? (
        <p className="mt-2 text-sm text-gray-500">{t.etsy_bild_loading}</p>
      ) : null}

      {zustand === 'leer' ? (
        <div className="mt-2 space-y-2">
          <p className="text-sm text-gray-700">{t.etsy_bild_none}</p>
          <Link
            to="/mockups"
            className="inline-flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50"
          >
            🖼️ {t.etsy_bild_none_cta}
          </Link>
        </div>
      ) : null}

      {zustand === 'da' && bild && url ? (
        <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start">
          <img
            src={url}
            alt={t.etsy_bild_title}
            className="w-full max-w-[240px] rounded-lg border border-gray-200"
          />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-xs break-all text-gray-500">{bild.dateiname}</p>
            <p className="text-xs leading-relaxed text-gray-600">{t.etsy_bild_intro}</p>
            <p className="text-xs font-medium text-gray-900">{t.etsy_bild_free}</p>
            {!hatListing ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                {t.etsy_bild_no_listing}
              </p>
            ) : null}
            <BildDownload
              url={url}
              dateiname={bild.dateiname}
              testId="etsy-listing-bild-download"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
