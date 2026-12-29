// ─────────────────────────────────────────────────────────────────────────────
// Modul 2 (2026-12-01) — /app/paket: ein Feld, ein Foto, ein Knopf
// ─────────────────────────────────────────────────────────────────────────────
// Stufe A: ein Feld (Produkt-Idee), optional ein Foto, ein Knopf
//          „Komplettes Paket erstellen" — 3 Einheiten ohne Foto, 2 mit, und die
//          erwartete Dauer stehen VOR dem Klick (dieselbe Quelle wie die Buchung).
// Stufe B: die Grenzen (140/900/13×20/100/500) setzt der Server durch; was
//          korrigiert wurde, steht als Hinweis über dem Ergebnis.
// Stufe C: Etsy-Block → 3 Pins als Galerie (zwei Spalten) → Mockup → Exporte;
//          alles einzeln kopierbar, Bearbeiten kostet KEINE Einheit und löst
//          keinen KI-Aufruf aus (reine Anzeige-Änderung im Browser).
// Nachbesserung (2026-12-02): das letzte gespeicherte Paket wird beim Öffnen
//          der Seite aus der Datenbank geladen und wieder angezeigt — ohne
//          KI-Aufruf, ohne Einheit (`paket-speicher.ts`).
// ─────────────────────────────────────────────────────────────────────────────

import { seoHead } from '~/lib/seo';
import { createFileRoute } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ProtectedRoute } from '~/components/ProtectedRoute';
import { BildFortschritt } from '~/components/BildFortschritt';
import { useTranslation } from '~/i18n';
import { formatDateTime } from '~/lib/date';
import { PAKET_LIMITS, PAKET_PIN_GROESSE, paketEinheiten, tagIstGueltig } from '~/lib/kampagne/paket';
import {
  PAKET_HINTERGRUND_STILE,
  hintergrundStilLabel,
  type PaketHintergrundId,
} from '~/lib/kampagne/paket-hintergrund';
import { runPaketServer, type PaketErgebnis } from '~/lib/kampagne/paket-server';
import {
  listPaketeServer,
  loadPaketServer,
  type PaketListeEintrag,
} from '~/lib/kampagne/paket-speicher';
import { downscalePhoto } from '~/lib/kampagne/pin-client';
import { buildZip, dataUrlToBytes, downloadBytes, pinFileName } from '~/lib/kampagne/pin-export';
import {
  buildPinterestCsv,
  paketZipDateiname,
  pinterestCsvDateiname,
} from '~/lib/kampagne/paket-export';
import { sanitizeEtsyTags } from '~/lib/etsy-tags';
import { FOTO_PIN_TOKEN_STORAGE } from '~/lib/foto-pin/grenzen';
import { loadFotoPinVorschlag } from '~/lib/foto-pin/vorschlag';

// Modul 4 (2026-12-01): Das Trend-Widget schickt die Produktidee als
// `?idee=…` mit („Jetzt Kampagne dazu erstellen"). Der Parameter füllt NUR das
// Feld vor — gestartet wird wie immer per Klick, und ein Lauf kostet wie immer
// Einheiten. Ohne Parameter bleibt die Seite unverändert.
export interface PaketSearch {
  idee?: string;
  /**
   * Foto-zu-Pin (Owner-Auftrag 2026-12-03): Token aus dem CTA unter dem
   * Gratis-Pin auf der Startseite. Füllt Foto + Produktname vor — gestartet
   * wird wie immer per Klick, ein Lauf kostet wie immer Einheiten.
   */
  fotopin?: string;
}

export const Route = createFileRoute('/app/paket')({
  head: () => seoHead({ titleKey: 'meta_app_paket_title' }),
  validateSearch: (search: Record<string, unknown>): PaketSearch => ({
    idee: typeof search.idee === 'string' ? search.idee : undefined,
    fotopin: typeof search.fotopin === 'string' ? search.fotopin : undefined,
  }),
  component: PaketPage,
});

const FIELD_CLASS =
  'w-full min-h-11 rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 ' +
  'placeholder:text-gray-500 [color-scheme:light] focus:border-blue-500 focus:outline-none ' +
  'focus:ring-1 focus:ring-blue-500 sm:text-sm';

function PaketPage() {
  return (
    <ProtectedRoute>
      <PaketInhalt />
    </ProtectedRoute>
  );
}

function PaketInhalt() {
  const { t, locale } = useTranslation();
  // Vorbelegung aus dem Trend-Widget (Modul 4) — nur die Produkt-Idee.
  const search = Route.useSearch();
  const [idee, setIdee] = useState(() =>
    (search.idee ?? '').slice(0, PAKET_LIMITS.produktIdeeMax),
  );
  const [foto, setFoto] = useState<string | null>(null);
  // KI-Hintergrund-Stil (Owner-Entscheid 27.12.2026): null = Originalfoto behalten.
  const [stil, setStil] = useState<PaketHintergrundId | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [startZeit, setStartZeit] = useState<number | null>(null);
  const [ergebnis, setErgebnis] = useState<PaketErgebnis | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [kopiert, setKopiert] = useState<string | null>(null);
  // Export (Modul 3): reines Rechnen im Browser — kein KI-Aufruf, keine Einheit.
  const [exportFehler, setExportFehler] = useState(false);
  // Zeitpunkt der Wiederherstellung aus der Datenbank (null = frischer Lauf).
  const [wiederhergestellt, setWiederhergestellt] = useState<string | null>(null);
  // „Meine Pakete" (Owner-Bonus 29.12.2026): frühere Läufe als Liste — nur lesend.
  const [pakete, setPakete] = useState<PaketListeEintrag[]>([]);
  const [oeffnetId, setOeffnetId] = useState<number | null>(null);
  // Ein Klick in der Liste gewinnt immer gegen das automatische Laden beim Öffnen.
  const manuellGewaehltRef = useRef(false);
  // Bearbeitung im Browser: kein Serveraufruf, keine Einheit, kein KI-Aufruf.
  const [titel, setTitel] = useState('');
  const [beschreibung, setBeschreibung] = useState('');
  const [tagText, setTagText] = useState('');
  const [pinTitel, setPinTitel] = useState<Record<number, string>>({});
  const [pinBeschreibung, setPinBeschreibung] = useState<Record<number, string>>({});
  const fotoRef = useRef<HTMLInputElement>(null);
  // Damit ein laufender Lauf nicht von einem späten Lade-Ergebnis überschrieben wird.
  const ergebnisRef = useRef<PaketErgebnis | null>(null);

  const tags = useMemo(() => sanitizeEtsyTags(tagText.split(/[\n,]/), []), [tagText]);
  const tagFehler = useMemo(
    () => tagText.split(/[\n,]/).map((tag) => tag.trim()).filter((tag) => tag.length > 0 && !tagIstGueltig(tag)),
    [tagText],
  );

  const onFoto = useCallback(async (file: File | null) => {
    if (!file) return;
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('read_failed'));
      reader.readAsDataURL(file);
    });
    setFoto(await downscalePhoto(dataUrl));
  }, []);

  const kopieren = useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setKopiert(key);
      setTimeout(() => setKopiert((aktuell) => (aktuell === key ? null : aktuell)), 2000);
    } catch {
      setKopiert(null);
    }
  }, []);

  /**
   * Ein Ergebnis in die Anzeige übernehmen — gleich, ob es gerade entstanden
   * oder aus der Datenbank geladen wurde. Setzt alle Bearbeitungsfelder auf die
   * gelieferten Texte zurück.
   */
  const uebernehmen = useCallback((res: PaketErgebnis) => {
    ergebnisRef.current = res;
    setErgebnis(res);
    setTitel(res.etsy.titel);
    setBeschreibung(res.etsy.beschreibung);
    setTagText(res.etsy.tags.join('\n'));
    const titelMap: Record<number, string> = {};
    const textMap: Record<number, string> = {};
    for (const pin of res.pins) {
      titelMap[pin.index] = pin.titel;
      textMap[pin.index] = pin.beschreibung;
    }
    setPinTitel(titelMap);
    setPinBeschreibung(textMap);
  }, []);

  // „Meine Pakete": frühere Läufe dieses Nutzers als Liste (neueste zuerst).
  // Reines Lesen — kein KI-Aufruf, keine Einheit.
  const paketeLaden = useCallback(async () => {
    try {
      setPakete(await listPaketeServer());
    } catch (err) {
      console.warn('[paket] Frühere Pakete nicht ladbar:', (err as Error).message);
    }
  }, []);

  useEffect(() => {
    void paketeLaden();
  }, [paketeLaden]);

  // Beim Öffnen: das letzte gespeicherte Paket dieses Nutzers laden. Reines
  // Lesen — kein KI-Aufruf, keine Einheit. Fehlt eines oder ist es nicht
  // lesbar, bleibt die Seite im Eingabe-Zustand (kein Fehler, nichts erfunden).
  useEffect(() => {
    let aktiv = true;
    void (async () => {
      try {
        const record = await loadPaketServer({ data: { id: null } });
        if (!aktiv || !record) return;
        // Ein bereits laufender/frischer Lauf gewinnt immer.
        if (ergebnisRef.current || laeuft) return;
        // Ein Klick in „Meine Pakete" gewinnt gegen das automatische Laden.
        if (manuellGewaehltRef.current) return;
        uebernehmen(record.paket);
        setWiederhergestellt(record.gespeichertAm || '');
      } catch (err) {
        console.warn('[paket] Gespeichertes Paket nicht ladbar:', (err as Error).message);
      }
    })();
    return () => {
      aktiv = false;
    };
    // Nur beim ersten Rendern laden.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uebernehmen]);

  /**
   * Ein früheres Paket aus „Meine Pakete" öffnen: lädt genau diese Zeile des
   * angemeldeten Nutzers (Server prüft die Clerk-ID aus der Sitzung) — reines
   * Lesen, kein KI-Aufruf, keine Einheit.
   */
  const paketOeffnen = useCallback(
    async (id: number) => {
      if (laeuft) return;
      manuellGewaehltRef.current = true;
      setOeffnetId(id);
      setFehler(null);
      try {
        const record = await loadPaketServer({ data: { id } });
        if (!record) {
          setFehler(t.paket_meine_nicht_gefunden);
          return;
        }
        uebernehmen(record.paket);
        setWiederhergestellt(record.gespeichertAm || '');
        setExportFehler(false);
      } catch (err) {
        setFehler((err as Error)?.message || t.paket_meine_fehler);
      } finally {
        setOeffnetId(null);
      }
    },
    [laeuft, t.paket_meine_fehler, t.paket_meine_nicht_gefunden, uebernehmen],
  );

  // Foto-zu-Pin (Owner-Auftrag 2026-12-03): Kommt der Besucher über den CTA unter
  // seinem Gratis-Pin, liegen Foto und Produktname als Token bereit (24 h gültig).
  // Übernommen werden NUR die Felder — gestartet wird wie immer per Klick, und
  // es wird nichts gebucht. Der Token steht im Link und zusätzlich im Browser,
  // weil die Registrierung nicht immer auf dieselbe Adresse zurückführt.
  useEffect(() => {
    let token = search.fotopin ?? '';
    if (!token) {
      try {
        token = localStorage.getItem(FOTO_PIN_TOKEN_STORAGE) ?? '';
      } catch {
        token = '';
      }
    }
    if (!token) return;
    let aktiv = true;
    void (async () => {
      try {
        const vorschlag = await loadFotoPinVorschlag({ data: { token } });
        if (!aktiv || !vorschlag) return;
        setIdee((bisher) => bisher || vorschlag.produktName.slice(0, PAKET_LIMITS.produktIdeeMax));
        setFoto((bisher) => bisher ?? vorschlag.fotoDataUrl);
      } catch {
        // Ohne Vorschlag bleibt die Seite im Eingabe-Zustand — kein Fehler.
      } finally {
        try {
          localStorage.removeItem(FOTO_PIN_TOKEN_STORAGE);
        } catch {
          /* ohne localStorage bleibt der Link */
        }
      }
    })();
    return () => {
      aktiv = false;
    };
    // Nur beim ersten Rendern einlösen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const starten = useCallback(async () => {
    if (laeuft) return;
    setFehler(null);
    setLaeuft(true);
    setStartZeit(Date.now());
    try {
      const res = await runPaketServer({
        data: { produktIdee: idee.trim(), photoDataUrl: foto, hintergrundStil: stil },
      });
      uebernehmen(res);
      setWiederhergestellt(null);
      // Der neue Lauf steht jetzt auch in „Meine Pakete" (Liste neu lesen).
      void paketeLaden();
    } catch (err) {
      const message = (err as Error)?.message ?? '';
      setFehler(message || t.paket_fehler_allgemein);
      setErgebnis(null);
      ergebnisRef.current = null;
    } finally {
      setLaeuft(false);
      setStartZeit(null);
    }
  }, [foto, idee, laeuft, paketeLaden, stil, t.paket_fehler_allgemein, uebernehmen]);

  // Der Preis VOR dem Klick kommt aus derselben Funktion wie die Buchung im
  // Server (`paketEinheiten`) — 3 ohne Foto, 2 mit Foto, 3 mit Foto + KI-Hintergrund.
  const kosten = paketEinheiten(Boolean(foto), Boolean(foto && stil));

  const downloadPin = (index: number, dataUrl: string) => {
    downloadBytes(dataUrlToBytes(dataUrl), pinFileName(index - 1, `paket-${index}`), 'image/png');
  };

  // Was wirklich fertig ist: das Mockup (nur mit Foto) und jeder gelungene Pin.
  const grafiken = useMemo(() => {
    const liste: { name: string; dataUrl: string }[] = [];
    if (ergebnis?.mockup) liste.push({ name: 'mockup.png', dataUrl: ergebnis.mockup.dataUrl });
    for (const pin of ergebnis?.pins ?? []) {
      if (pin.dataUrl) liste.push({ name: pinFileName(pin.index - 1, pin.design), dataUrl: pin.dataUrl });
    }
    return liste;
  }, [ergebnis]);

  /** Alle fertigen Grafiken in einem Archiv — dieselben Bytes wie im Bild. */
  const zipLaden = useCallback(() => {
    if (grafiken.length === 0) return;
    setExportFehler(false);
    try {
      const entries = grafiken.map((grafik) => ({
        name: grafik.name,
        bytes: dataUrlToBytes(grafik.dataUrl),
      }));
      downloadBytes(buildZip(entries), paketZipDateiname(titel || idee), 'application/zip');
    } catch {
      setExportFehler(true);
    }
  }, [grafiken, idee, titel]);

  /**
   * Pinterests Bulk-Upload-Datei: die acht Spalten in Pinterests Reihenfolge,
   * Media URL bleibt LEER (Growimo hostet keine Bilder) — der Hinweis dazu steht
   * sichtbar neben dem Knopf. Titel/Beschreibung sind der bearbeitete Stand.
   */
  const csvLaden = useCallback(() => {
    if (!ergebnis) return;
    setExportFehler(false);
    try {
      const zeilen = ergebnis.pins.map((pin) => ({
        titel: pinTitel[pin.index] ?? pin.titel,
        beschreibung: pinBeschreibung[pin.index] ?? pin.beschreibung,
        keywords: pin.keywords,
      }));
      const csv = buildPinterestCsv(zeilen);
      downloadBytes(
        new TextEncoder().encode(csv),
        pinterestCsvDateiname(titel || idee),
        'text/csv;charset=utf-8',
      );
    } catch {
      setExportFehler(true);
    }
  }, [ergebnis, idee, pinTitel, pinBeschreibung, titel]);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <h1 className="text-xl font-bold text-gray-900 sm:text-2xl">{t.paket_title}</h1>
      <p className="mt-1 text-sm text-gray-600">{t.paket_intro}</p>

      {/* ── Stufe A: Eingabe ───────────────────────────────────────────────── */}
      <section className="mt-5 rounded-xl border border-gray-200 bg-white p-4">
        <label className="mb-1 block text-xs font-semibold text-gray-700" htmlFor="paket-idee">
          {t.paket_feld_idee}
        </label>
        <textarea
          id="paket-idee"
          data-testid="paket-idee"
          className={`${FIELD_CLASS} min-h-24`}
          placeholder={t.paket_feld_idee_placeholder}
          maxLength={PAKET_LIMITS.produktIdeeMax}
          value={idee}
          onChange={(event) => setIdee(event.target.value)}
        />

        <div className="mt-3">
          <span className="mb-1 block text-xs font-semibold text-gray-700">{t.paket_feld_foto}</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="paket-foto-waehlen"
              className="min-h-11 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800"
              onClick={() => fotoRef.current?.click()}
            >
              {foto ? t.paket_foto_wechseln : t.paket_foto_waehlen}
            </button>
            {foto && (
              <button
                type="button"
                className="min-h-11 rounded-lg px-3 py-2 text-sm font-semibold text-gray-600 underline"
                onClick={() => {
                  setFoto(null);
                  setStil(null);
                }}
              >
                {t.paket_foto_entfernen}
              </button>
            )}
            <input
              ref={fotoRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              data-testid="paket-foto-input"
              onChange={(event) => void onFoto(event.target.files?.[0] ?? null)}
            />
          </div>
          <p className="mt-1 text-xs text-gray-500">{t.paket_foto_optional}</p>
          {foto && (
            <img src={foto} alt="" className="mt-2 h-24 w-auto rounded-lg border border-gray-200 object-cover" />
          )}
        </div>

        {/* KI-Hintergrund-Stil (Owner-Entscheid 27.12.2026): nur MIT Foto. */}
        {foto && (
          <div className="mt-3" data-testid="paket-hintergrund">
            <span className="mb-1 block text-xs font-semibold text-gray-700">
              {t.paket_hintergrund_titel}
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="paket-hintergrund-original"
                aria-pressed={stil === null}
                onClick={() => setStil(null)}
                className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold ${
                  stil === null
                    ? 'border-purple-600 bg-purple-600 text-white'
                    : 'border-gray-300 bg-white text-gray-800'
                }`}
              >
                {t.paket_hintergrund_original}
              </button>
              {PAKET_HINTERGRUND_STILE.map((option) => {
                const aktiv = stil === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    data-testid={`paket-hintergrund-${option.id}`}
                    aria-pressed={aktiv}
                    onClick={() => setStil(option.id)}
                    className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold ${
                      aktiv
                        ? 'border-purple-600 bg-purple-600 text-white'
                        : 'border-gray-300 bg-white text-gray-800'
                    }`}
                  >
                    {option.label[locale]}
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-xs text-gray-500">{t.paket_hintergrund_hinweis}</p>
          </div>
        )}

        {/* Kostenpflichtiges ist VOR dem Klick sichtbar: Einheiten und Dauer. */}
        <p data-testid="paket-kosten" className="mt-3 text-sm font-semibold text-gray-900">
          {t.paket_kosten.replace('%d', String(kosten))}
        </p>
        {/* Warum die Zahl sich mit dem Foto ändert — ehrlich benannt. */}
        <p data-testid="paket-kosten-grund" className="text-xs text-gray-600">
          {(foto && stil
            ? t.paket_kosten_grund_mit_stil
            : foto
              ? t.paket_kosten_grund_mit_foto
              : t.paket_kosten_grund_ohne_foto
          ).replace('%d', String(kosten))}
        </p>
        {/* Ohne Foto kommt ein KI-Bildaufruf dazu — die Dauer steht ehrlich da. */}
        <p className="text-xs text-gray-600">
          {foto ? (stil ? t.paket_dauer_mit_stil : t.paket_dauer) : t.paket_dauer_ohne_foto}
        </p>

        <button
          type="button"
          data-testid="paket-starten"
          disabled={laeuft || (!idee.trim() && !foto)}
          className="mt-3 w-full min-h-11 rounded-lg bg-purple-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
          onClick={() => void starten()}
        >
          {laeuft ? t.paket_laeuft : t.paket_knopf}
        </button>

        {laeuft && (
          <div className="mt-3">
            <BildFortschritt
              startZeit={startZeit}
              schritte={[t.paket_phase_laeuft]}
              aktivIndex={0}
              testId="paket-fortschritt"
              erwartung={t.bild_fortschritt_erwartung_paket}
            />
          </div>
        )}

        {fehler && (
          <p data-testid="paket-fehler" className="mt-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
            {fehler}
          </p>
        )}
      </section>

      {/* ── „Meine Pakete" (Owner-Bonus 29.12.2026) ────────────────────────── */}
      {/* Frühere Läufe dieses Nutzers: Datum, Idee, Pin-Anzahl, Vorschaubild.
          Ein Klick lädt genau dieses Paket — nur lesend, ohne neue Einheit. */}
      {pakete.length > 0 && (
        <section data-testid="paket-meine" className="mt-4 rounded-xl border border-gray-200 bg-white p-4">
          <h2 className="text-base font-bold text-gray-900">{t.paket_meine_titel}</h2>
          <p className="mt-1 text-xs text-gray-600">{t.paket_meine_hinweis}</p>
          <ul className="mt-3 space-y-2">
            {pakete.map((eintrag) => (
              <li key={eintrag.id}>
                <button
                  type="button"
                  data-testid={`paket-mein-${eintrag.id}`}
                  disabled={laeuft || oeffnetId !== null}
                  onClick={() => void paketOeffnen(eintrag.id)}
                  className="flex w-full items-center gap-3 rounded-lg border border-gray-200 bg-white p-2 text-left hover:border-purple-400 disabled:opacity-50"
                >
                  {eintrag.vorschau ? (
                    <img
                      src={eintrag.vorschau}
                      alt=""
                      className="h-16 w-12 shrink-0 rounded border border-gray-200 object-cover"
                    />
                  ) : (
                    <span className="h-16 w-12 shrink-0 rounded border border-gray-200 bg-gray-100" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-gray-900">
                      {eintrag.produktIdee || t.paket_meine_ohne_idee}
                    </span>
                    <span className="mt-0.5 block text-xs text-gray-600">
                      {eintrag.gespeichertAm ? formatDateTime(eintrag.gespeichertAm, locale) : '—'}
                      {' · '}
                      {t.paket_meine_pins.replace('%d', String(eintrag.pinAnzahl))}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-semibold text-purple-700">
                    {oeffnetId === eintrag.id ? t.paket_meine_laedt : t.paket_meine_oeffnen}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {ergebnis && (
        <>
          {/* Aus der Datenbank wiederhergestellt: gesagt, nicht verschwiegen. */}
          {wiederhergestellt !== null && (
            <p
              data-testid="paket-wiederhergestellt"
              className="mt-4 rounded-xl border border-blue-300 bg-blue-50 px-3 py-2 text-sm text-blue-900"
            >
              {wiederhergestellt
                ? t.paket_wiederhergestellt.replace('%s', formatDateTime(wiederhergestellt, locale))
                : t.paket_wiederhergestellt_ohne_datum}
            </p>
          )}

          {/* Welcher KI-Hintergrund-Stil gewählt war — auch nach dem Neuladen. */}
          {ergebnis.hintergrundStil && hintergrundStilLabel(ergebnis.hintergrundStil, locale) && (
            <p
              data-testid="paket-hintergrund-chip"
              className="mt-4 inline-flex rounded-full border border-purple-300 bg-purple-50 px-3 py-1 text-xs font-semibold text-purple-800"
            >
              {t.paket_hintergrund_chip.replace(
                '%s',
                hintergrundStilLabel(ergebnis.hintergrundStil, locale) as string,
              )}
            </p>
          )}

          {/* Was korrigiert wurde, wird nicht verschwiegen. */}
          {ergebnis.hinweise.length > 0 && (
            <section data-testid="paket-hinweise" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              <p className="font-semibold">{t.paket_hinweise_titel}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {ergebnis.hinweise.map((hinweis, i) => (
                  <li key={`${hinweis.feld}-${hinweis.code}-${hinweis.pin ?? 0}-${i}`}>
                    {hinweisText(t, hinweis)}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* ── Stufe C: Etsy-Block ──────────────────────────────────────────── */}
          <section data-testid="paket-etsy" className="mt-4 rounded-xl border border-gray-200 bg-white p-4">
            <h2 className="text-base font-bold text-gray-900">{t.paket_etsy_block}</h2>

            <label className="mt-3 block text-xs font-semibold text-gray-700" htmlFor="paket-titel">
              {t.paket_titel} · {titel.length}/{PAKET_LIMITS.titel}
            </label>
            <input
              id="paket-titel"
              data-testid="paket-etsy-titel"
              className={FIELD_CLASS}
              maxLength={PAKET_LIMITS.titel}
              value={titel}
              onChange={(event) => setTitel(event.target.value)}
            />
            <button
              type="button"
              data-testid="paket-kopieren-titel"
              className="mt-1 min-h-11 rounded-lg border border-purple-300 bg-purple-50 px-3 py-2 text-xs font-semibold text-purple-800"
              onClick={() => void kopieren('titel', titel)}
            >
              {kopiert === 'titel' ? t.paket_kopiert : t.paket_kopieren}
            </button>

            <label className="mt-3 block text-xs font-semibold text-gray-700" htmlFor="paket-beschreibung">
              {t.paket_beschreibung} · {beschreibung.length}/{PAKET_LIMITS.beschreibung}
            </label>
            <textarea
              id="paket-beschreibung"
              data-testid="paket-etsy-beschreibung"
              className={`${FIELD_CLASS} min-h-40`}
              maxLength={PAKET_LIMITS.beschreibung}
              value={beschreibung}
              onChange={(event) => setBeschreibung(event.target.value)}
            />
            <button
              type="button"
              data-testid="paket-kopieren-beschreibung"
              className="mt-1 min-h-11 rounded-lg border border-purple-300 bg-purple-50 px-3 py-2 text-xs font-semibold text-purple-800"
              onClick={() => void kopieren('beschreibung', beschreibung)}
            >
              {kopiert === 'beschreibung' ? t.paket_kopiert : t.paket_kopieren}
            </button>

            <label className="mt-3 block text-xs font-semibold text-gray-700" htmlFor="paket-tags">
              {t.paket_tags
                .replace('%d', String(tags.length))
                .replace('%s', String(PAKET_LIMITS.tags))}
            </label>
            <textarea
              id="paket-tags"
              data-testid="paket-etsy-tags"
              className={`${FIELD_CLASS} min-h-24`}
              value={tagText}
              onChange={(event) => setTagText(event.target.value)}
            />
            {tagFehler.length > 0 && (
              <p className="mt-1 text-xs text-red-700">
                {t.paket_tags_zu_lang.replace('%s', tagFehler.join(', '))}
              </p>
            )}
            <button
              type="button"
              data-testid="paket-kopieren-tags"
              className="mt-1 min-h-11 rounded-lg border border-purple-300 bg-purple-50 px-3 py-2 text-xs font-semibold text-purple-800"
              onClick={() => void kopieren('tags', tags.join(', '))}
            >
              {kopiert === 'tags' ? t.paket_kopiert : t.paket_kopieren}
            </button>
          </section>

          {/* ── Stufe C: 3 Pins als Galerie (zwei Spalten) ───────────────────── */}
          <section data-testid="paket-pins" className="mt-4">
            <h2 className="text-base font-bold text-gray-900">{t.paket_pins_block}</h2>
            {/* Ohne Foto: das Pin-Bild kommt von der KI — gesagt, nicht verschwiegen. */}
            {ergebnis.kiBild && (
              <p
                data-testid="paket-ki-bild-hinweis"
                className="mt-2 rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-xs text-blue-900"
              >
                {t.paket_ki_bild_hinweis}
              </p>
            )}
            <div className="mt-2 grid grid-cols-2 gap-3">
              {ergebnis.pins.map((pin) => (
                <div
                  key={pin.index}
                  data-testid={`paket-pin-${pin.index}`}
                  className="rounded-xl border border-gray-200 bg-white p-2"
                >
                  <p className="text-xs font-semibold text-gray-500">
                    {t.paket_pin.replace('%d', String(pin.index))} · {pin.designName}
                  </p>
                  {pin.dataUrl ? (
                    <img
                      src={pin.dataUrl}
                      alt=""
                      className="mt-1 w-full rounded-lg border border-gray-200"
                      width={PAKET_PIN_GROESSE.breite}
                      height={PAKET_PIN_GROESSE.hoehe}
                    />
                  ) : (
                    <p className="mt-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
                      {pin.fehler === 'kein_foto'
                        ? t.paket_pin_kein_foto
                        : t.paket_pin_fehler.replace('%d', String(pin.index))}
                    </p>
                  )}

                  <input
                    className={`${FIELD_CLASS} mt-2 text-xs`}
                    maxLength={PAKET_LIMITS.pinTitel}
                    value={pinTitel[pin.index] ?? ''}
                    onChange={(event) =>
                      setPinTitel((alt) => ({ ...alt, [pin.index]: event.target.value }))
                    }
                  />
                  <textarea
                    className={`${FIELD_CLASS} mt-1 min-h-20 text-xs`}
                    maxLength={PAKET_LIMITS.pinBeschreibung}
                    value={pinBeschreibung[pin.index] ?? ''}
                    onChange={(event) =>
                      setPinBeschreibung((alt) => ({ ...alt, [pin.index]: event.target.value }))
                    }
                  />
                  {pin.keywords.length > 0 && (
                    <p className="mt-1 text-[11px] text-gray-500">
                      {t.paket_keywords}: {pin.keywords.join(', ')}
                    </p>
                  )}
                  <div className="mt-1 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="text-xs font-semibold text-purple-700 underline"
                      onClick={() =>
                        void kopieren(
                          `pin-${pin.index}`,
                          `${pinTitel[pin.index] ?? ''}\n\n${pinBeschreibung[pin.index] ?? ''}`,
                        )
                      }
                    >
                      {kopiert === `pin-${pin.index}` ? t.paket_kopiert : t.paket_kopieren}
                    </button>
                    {pin.dataUrl && (
                      <button
                        type="button"
                        className="text-xs font-semibold text-purple-700 underline"
                        onClick={() => downloadPin(pin.index, pin.dataUrl as string)}
                      >
                        {t.paket_download_png}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* ── Stufe C: Mockup (nur mit Foto) ───────────────────────────────── */}
          <section data-testid="paket-mockup" className="mt-4 rounded-xl border border-gray-200 bg-white p-4">
            <h2 className="text-base font-bold text-gray-900">{t.paket_mockup_block}</h2>
            {ergebnis.mockup ? (
              <>
                <img src={ergebnis.mockup.dataUrl} alt="" className="mt-2 w-full max-w-sm rounded-lg border border-gray-200" />
                <button
                  type="button"
                  className="mt-2 text-xs font-semibold text-purple-700 underline"
                  onClick={() =>
                    downloadBytes(
                      dataUrlToBytes(ergebnis.mockup!.dataUrl),
                      pinFileName(0, 'mockup'),
                      'image/png',
                    )
                  }
                >
                  {t.paket_download_png}
                </button>
              </>
            ) : (
              <p data-testid="paket-mockup-hinweis" className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {ergebnis.mockupHinweis === 'mockup_fehler'
                  ? t.paket_mockup_fehler
                  : ergebnis.mockupHinweis === 'keine_vorlage'
                    ? t.paket_mockup_keine_vorlage
                    : t.paket_mockup_ohne_foto}
              </p>
            )}
          </section>

          {/* ── Modul 3: Export — ZIP und Pinterest-Planungsdatei ────────────── */}
          <section data-testid="paket-export" className="mt-4 rounded-xl border border-gray-200 bg-white p-4">
            <h2 className="text-base font-bold text-gray-900">{t.paket_export_block}</h2>

            <button
              type="button"
              data-testid="paket-zip"
              disabled={grafiken.length === 0}
              className="mt-3 w-full min-h-11 rounded-lg bg-purple-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
              onClick={zipLaden}
            >
              {t.paket_export_zip}
            </button>
            <p data-testid="paket-zip-anzahl" className="mt-1 text-xs text-gray-600">
              {grafiken.length > 0
                ? t.paket_export_zip_anzahl.replace('%d', String(grafiken.length))
                : t.paket_export_zip_keine}
            </p>

            <button
              type="button"
              data-testid="paket-csv"
              className="mt-3 w-full min-h-11 rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-800"
              onClick={csvLaden}
            >
              {t.paket_export_csv}
            </button>
            {/* Ehrlich statt erfunden: die Media URL ist leer, weil Growimo keine Bilder hostet. */}
            <p
              data-testid="paket-csv-hinweis"
              className="mt-1 rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-xs text-blue-900"
            >
              {t.paket_export_csv_hinweis}
            </p>

            {exportFehler && (
              <p
                data-testid="paket-export-fehler"
                className="mt-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900"
              >
                {t.paket_export_fehler}
              </p>
            )}
          </section>

          {typeof ergebnis.einheiten?.verbleibend === 'number' && (
            <p data-testid="paket-einheiten" className="mt-4 text-xs text-gray-600">
              {t.paket_verbleibend.replace('%d', String(ergebnis.einheiten.verbleibend))}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Hinweis-Text (Feld + Grund) — übersetzt, nie roh aus dem Server. */
function hinweisText(
  t: ReturnType<typeof useTranslation>['t'],
  hinweis: { feld: string; code: string; pin: number | null; anzahl: number | null },
): string {
  const feld =
    hinweis.feld === 'etsy.titel'
      ? t.paket_feldname_etsy_titel
      : hinweis.feld === 'etsy.beschreibung'
        ? t.paket_feldname_etsy_beschreibung
        : hinweis.feld === 'etsy.tags'
          ? t.paket_feldname_etsy_tags
          : hinweis.feld === 'pin.titel'
            ? t.paket_feldname_pin_titel
            : hinweis.feld === 'pin.beschreibung'
              ? t.paket_feldname_pin_beschreibung
              : hinweis.feld === 'pin.keywords'
                ? t.paket_feldname_pin_keywords
                : t.paket_feldname_pin_overlay;
  const wo = hinweis.pin ? ` (${t.paket_pin.replace('%d', String(hinweis.pin))})` : '';
  if (hinweis.code === 'gekuerzt') return t.paket_hinweis_gekuerzt.replace('%s', feld).replace('%s', wo);
  if (hinweis.code === 'ergaenzt') return t.paket_hinweis_ergaenzt.replace('%s', feld).replace('%s', wo);
  if (hinweis.code === 'ersetzt') return t.paket_hinweis_ersetzt.replace('%s', feld).replace('%s', wo);
  return t.paket_hinweis_unvollstaendig
    .replace('%s', feld)
    .replace('%s', wo)
    .replace('%d', String(hinweis.anzahl ?? 0));
}
