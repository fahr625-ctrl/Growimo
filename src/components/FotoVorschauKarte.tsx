// ─────────────────────────────────────────────────────────────────────────────
// /app: die freigeschaltete Startseiten-Vorschau (Owner-Auftrag 2027-01-01)
// ─────────────────────────────────────────────────────────────────────────────
// Nach der kostenlosen Anmeldung ist genau das Foto aus der Startseiten-Box
// ohne Wasserzeichen freigeschaltet — und zwar nicht nur dort, sondern direkt
// im angemeldeten Bereich. Das Token reist über `?fotopin=<token>` oder den
// Browser-Speicher (dieselbe Mechanik wie in FotoPinBox). Der Abruf geht über
// `loadFotoPinFreigabe` (Clerk-Sitzung + Token, keine Einheit) und liefert das
// Originalbild als data-URL. Ohne Token oder ohne Freigabe: nichts sichtbar.
// ─────────────────────────────────────────────────────────────────────────────

import { useAuth } from '@clerk/clerk-react';
import { useEffect, useState } from 'react';

import { useTranslation } from '~/i18n';
import { FOTO_PIN_TOKEN_STORAGE } from '~/lib/foto-pin/grenzen';
import { loadFotoPinFreigabe, type FotoPinFreigabeAntwort } from '~/lib/foto-pin/freigabe';

const TOKEN_RE = /^[a-f0-9]{16,64}$/i;

export default function FotoVorschauKarte() {
  const { t } = useTranslation();
  const { isSignedIn } = useAuth();
  const [freigabe, setFreigabe] = useState<FotoPinFreigabeAntwort | null>(null);

  // Owner-Befund 01.01.: Der Abruf braucht die Clerk-Sitzung. Ohne `isSignedIn`
  // lief er einmal beim Mounten — vor der Sitzung —, der ServerFn warf, der
  // Fehler wurde verschluckt und die Karte blieb für immer unsichtbar. Deshalb
  // hängt der Effekt an `isSignedIn` (wie in FotoPinBox) und wiederholt einen
  // fehlgeschlagenen Abruf einmal, bevor er aufgibt.
  useEffect(() => {
    if (!isSignedIn) return;
    let token = '';
    try {
      token = new URLSearchParams(window.location.search).get('fotopin') ?? '';
      if (!TOKEN_RE.test(token)) {
        token = localStorage.getItem(FOTO_PIN_TOKEN_STORAGE) ?? '';
      }
    } catch {
      /* ohne Speicher bleibt es beim leeren Token */
    }
    if (!TOKEN_RE.test(token)) return;
    let abgebrochen = false;
    let versuch = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hole = () => {
      versuch += 1;
      void loadFotoPinFreigabe({ data: { token } })
        .then((antwort) => {
          if (abgebrochen) return;
          if (antwort) setFreigabe(antwort);
        })
        .catch(() => {
          if (abgebrochen || versuch >= 2) return;
          timer = setTimeout(hole, 1500);
        });
    };
    hole();
    return () => {
      abgebrochen = true;
      if (timer) clearTimeout(timer);
    };
  }, [isSignedIn]);

  if (!freigabe) return null;

  return (
    <section
      data-testid="fotopin-freigeschaltete-vorschau"
      className="mb-6 rounded-2xl border border-violet-200 bg-gradient-to-br from-white via-violet-50/60 to-fuchsia-50/60 p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
        <figure className="mx-auto w-full max-w-[200px] shrink-0 sm:mx-0">
          <img
            src={freigabe.bild}
            alt={freigabe.headline || t.fp_app_karte_titel}
            width={1024}
            height={1536}
            draggable={false}
            className="block h-auto w-full rounded-xl border border-gray-200 shadow-md"
          />
        </figure>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-violet-700">{t.fp_app_karte_titel}</p>
          {freigabe.headline && (
            <p className="mt-1 text-lg font-bold text-gray-900">{freigabe.headline}</p>
          )}
          {freigabe.unterzeile && (
            <p className="text-sm text-gray-500">{freigabe.unterzeile}</p>
          )}
          <p className="mt-1 text-xs text-gray-400">1024 × 1536 px</p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <a
              href={freigabe.bild}
              download="growimo-ki-vorschau.jpg"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-gray-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-gray-800"
            >
              {t.fp_freigabe_download}
            </a>
            <a
              href={`/app/paket?fotopin=${encodeURIComponent(freigabe.token)}`}
              className="inline-flex items-center text-sm font-semibold text-blue-600 underline"
            >
              {t.fp_freigabe_paket}
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
