// ─────────────────────────────────────────────────────────────────────────────
// Modul 2, Nachbesserung (2026-12-02) — Paket dauerhaft speichern und laden
// ─────────────────────────────────────────────────────────────────────────────
// Warum: das Ergebnis von `/app/paket` lag nur im Browser-State. Ein bezahltes
// Paket (2 Einheiten mit Foto, 3 ohne) war nach einem Neuladen weg. Hier liegt es jetzt je Lauf
// in `paket_runs` (Tabelle in `src/db/schema-paket.ts`).
//
// Regeln:
//   · Schreiben passiert NUR nach einem erfolgreichen Lauf und VOR der Buchung
//     (`paket-server.ts`, Schritt 7) — ein Abbruch schreibt nichts, ein
//     Speicherfehler bucht nichts.
//   · Gelesen wird ausschließlich die jüngste Zeile des ANGEMELDETEN Nutzers.
//     Die Clerk-ID kommt aus der Sitzung, nie aus dem Client — fremde Pakete
//     sind damit nicht adressierbar.
//   · Kein Löschen: jeder Lauf legt eine eigene Zeile an.
//   · Kein KI-Aufruf und keine Einheit beim Laden — es wird nur gelesen.
//
// ── Speicherform ab 2026-12-02 (Auftrag „≤ 1 MB je Zeile") ───────────────────
// Vorher lagen die drei Pin-PNGs UND das Mockup als Data-URL im `paket`-JSON:
// gemessen 11 334 640 B und 10 546 446 B je Zeile (Prod-DB, 02.12.). Die PNGs
// sind aber ABGELEITETE Artefakte — `renderPinPng` komponiert sie
// deterministisch aus Produktbild + Design + Overlay/Unterzeile.
//
// Gespeichert wird deshalb nur, was man nicht neu berechnen kann (Form `v: 2`):
//   · das Produktbild EINMAL, serverseitig verkleinert und als JPEG komprimiert
//     (`komprimiereProduktbild`, ≤ 400 KB Binär),
//   · je Pin die Render-Parameter (`design`, `overlay`, `unterzeile`, `titel`,
//     `beschreibung`, `keywords`) — wenige KB,
//   · die Marken-Render-Parameter, mit denen gerendert wurde (`brand`,
//     `brandLine`, `logo`) — sonst sähen geladene Pins anders aus als das
//     Original, sobald das Brand Kit sich ändert,
//   · Etsy-Daten, Mockup-Parameter (`vorlage`), `kiBild`, `mockupHinweis`,
//     `hinweise`, `brandAngewendet`, `dauerSekunden`.
// Die `dataUrl`-Felder der Pins stehen NICHT mehr in der Zeile.
//
// Beim Laden rendert `readLetztesPaket` die Pins neu (reine `sharp`-Arbeit,
// 0 €, keine Einheit) und liefert sie wie heute als `dataUrl` zurück — UI und
// ZIP-Export bleiben unverändert.
//
// Rückwärtsverträglichkeit: die zwei Alt-Zeilen (id 1, id 2) enthalten die
// Bilder noch inline. Sie werden NICHT migriert und NICHT gelöscht — der
// Legacy-Pfad erkennt `dataUrl` und gibt das Paket unverändert zurück.
//
// Rückfall: liegt beim Schreiben kein komprimierbares Produktbild vor, wird die
// ALTE volle Form geschrieben (Bilder inline). Dann ist die Zeile groß, aber
// nichts ist verloren — Bilder einfach weglassen ist ausdrücklich verboten.
//
// Diese Datei wird auch vom Client importiert (nur die ServerFn-Hülle). Server-
// Module (`~/db/index`, `pin-font` mit `node:fs`, `compose` mit `sharp`) werden
// deshalb ausschließlich INNERHALB der Hülle dynamisch geladen und per `deps`
// hereingereicht — sonst landet `node:fs` im Client-Bundle.
// ─────────────────────────────────────────────────────────────────────────────

import { createServerFn } from '@tanstack/react-start';
import { parseImageDataUrl } from './campaign';
import { PAKET_DESIGNS, paketToPinDrafts, type PaketEtsy, type PaketHinweis, type PaketPin } from './paket';
import { sanitizePinDrafts } from './pin-drafts';
import { isPinLayoutId, PIN_DESIGN_NAMES, renderPinPng, type PinBrand } from './pin-render';
import type { PaketErgebnis, PaketMockup, PaketMockupHinweis, PaketPinErgebnis } from './paket-server';
import { PAKET_MOCKUP_VORLAGE_FALLBACK, PAKET_MOCKUP_VORLAGEN_3D_ALT } from './paket-mockup-vorlage';
import { istHintergrundStil } from './paket-hintergrund';

/** SQL-Executor (Neon-Tag). Injizierbar, damit Tests ohne DB laufen können. */
export type PaketSqlTag = (
  strings: TemplateStringsArray,
  ...params: unknown[]
) => Promise<Record<string, unknown>[]>;

/**
 * Kennung der kompakten Speicherform (fehlt = Alt-Zeile mit Bildern inline).
 * `v: 3` (27.12.2026) = zusätzlich `szeneBild` + `hintergrundStil` (KI-Hintergrund).
 * Zeilen mit `v: 2` bleiben gültig und laden wie bisher (kein Szenen-Bild).
 */
export const PAKET_SPEICHER_VERSION = 3;

/** Obergrenze einer Zeile, gemessen als `length(paket::text)`. */
export const PAKET_ZEILE_MAX_BYTES = 1_000_000;

/** Obergrenze des gespeicherten Logos (Data-URL) — es wird sonst ausgelassen. */
export const LOGO_MAX_BYTES = 300 * 1024;

export interface PaketRecord {
  /** Das geladene Ergebnis-JSON (ohne `einheiten` — die entstehen erst bei der Buchung). */
  paket: PaketErgebnis;
  /** `created_at` der Zeile (ISO) — nicht die Client-Uhrzeit. */
  gespeichertAm: string;
}

export interface PaketSchreibErgebnis {
  gespeichertAm: string;
  /** Größe der geschriebenen JSON-Spalte in Bytes. */
  groesseBytes: number;
  /** true = kompakte Form, false = Alt-Form mit Bildern inline (Rückfall). */
  kompakt: boolean;
}

/**
 * Was sich NICHT neu berechnen lässt: das Produktbild und die Marken-Parameter,
 * mit denen die Pins gerendert wurden.
 */
export interface PaketQuelle {
  /** Komprimiertes Produktbild (Data-URL, JPEG) oder null (dann Rückfall). */
  bild: string | null;
  /**
   * Komprimiertes Szenen-Bild (nur mit KI-Hintergrund-Stil, 27.12.2026) — die
   * Pins werden beim Laden DARAUS gerendert, das Mockup weiter aus `bild`.
   */
  szeneBild?: string | null;
  /** Gewählter KI-Hintergrund-Stil oder null (nur mit `szeneBild` gespeichert). */
  hintergrundStil?: string | null;
  brand: PinBrand | null;
  brandLine: string | null;
  /** Logo-Data-URL, mit der gerendert wurde (oder null). */
  logo: string | null;
}

/** Server-Module, die beim Neurendern gebraucht werden (im Handler geladen). */
export interface PaketLadeDeps {
  /** Stellt die eingebettete Schrift bereit (`pin-font.ts`, `node:fs`). */
  schriftenBereitstellen: () => Promise<void>;
  /** Baut das Mockup neu (`compose.ts`, `sharp`) — 0 €, kein KI-Aufruf. */
  mockupKomponieren: (foto: Uint8Array, vorlage: string) => Promise<PaketMockup | null>;
}

export class PaketSpeicherError extends Error {
  code: 'db' | 'zu_gross';
  constructor(message: string, code: PaketSpeicherError['code'] = 'db') {
    super(message);
    this.name = 'PaketSpeicherError';
    this.code = code;
  }
}

/** Zeitstempel aus der DB robust nach ISO bringen (Treiber liefert Date ODER Text). */
function isoOf(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.length > 0) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return '';
}

/** Data-URL → Bytes (nur serverseitig aufgerufen). */
function dataUrlBytes(value: unknown): Uint8Array | null {
  const parsed = parseImageDataUrl(typeof value === 'string' ? value : null);
  if (!parsed) return null;
  try {
    return new Uint8Array(Buffer.from(parsed.base64, 'base64'));
  } catch {
    return null;
  }
}

/**
 * `paket` kommt je nach Treiber als fertiges Objekt oder als Text zurück. Beides
 * wird akzeptiert; alles, was nicht nach einem Paket aussieht, wird verworfen
 * (fail-closed: lieber kein Ergebnis als ein halbes).
 */
function parsePaket(value: unknown): Record<string, unknown> | null {
  let data: unknown = value;
  if (typeof value === 'string') {
    try {
      data = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (!d.etsy || typeof d.etsy !== 'object') return null;
  if (!Array.isArray(d.pins)) return null;
  return d;
}

// ── Speicherform bauen ───────────────────────────────────────────────────────

/** Pin ohne Bild, aber mit allem, was zum Neurendern nötig ist. */
function pinOhneBild(pin: PaketPinErgebnis): Record<string, unknown> {
  return {
    index: pin.index,
    design: pin.design,
    designName: pin.designName,
    overlay: pin.overlay ?? '',
    unterzeile: pin.unterzeile ?? '',
    titel: pin.titel,
    beschreibung: pin.beschreibung,
    keywords: pin.keywords,
    fehler: pin.fehler ?? null,
  };
}

/**
 * Kompakte Zeile: Produktbild einmal + Render-Parameter. Gibt `null` zurück,
 * wenn kein Produktbild vorliegt — dann schreibt `writePaket` die Alt-Form.
 */
function baueKompakt(paket: PaketErgebnis, quelle: PaketQuelle): Record<string, unknown> | null {
  if (!quelle.bild || !parseImageDataUrl(quelle.bild)) return null;
  const logo =
    typeof quelle.logo === 'string' && quelle.logo.length > 0 && quelle.logo.length <= LOGO_MAX_BYTES
      ? quelle.logo
      : null;
  // Szenen-Bild + Stil nur, wenn BEIDES da ist: ohne Szenen-Bild entstehen die
  // Pins beim Laden aus dem Originalfoto — dann darf auch kein Stil dranstehen.
  const szeneBild =
    typeof quelle.szeneBild === 'string' && parseImageDataUrl(quelle.szeneBild) ? quelle.szeneBild : null;
  const hintergrundStil = szeneBild && istHintergrundStil(quelle.hintergrundStil) ? quelle.hintergrundStil : null;
  return {
    v: PAKET_SPEICHER_VERSION,
    etsy: paket.etsy,
    pins: paket.pins.map(pinOhneBild),
    // Vom Mockup bleiben nur die Parameter — das PNG ist eine Komposition.
    mockup: paket.mockup ? { vorlage: paket.mockup.vorlage ?? null } : null,
    mockupHinweis: paket.mockupHinweis,
    kiBild: paket.kiBild,
    ...(hintergrundStil ? { hintergrundStil, szeneBild } : {}),
    hinweise: paket.hinweise,
    dauerSekunden: paket.dauerSekunden,
    brandAngewendet: paket.brandAngewendet,
    bild: quelle.bild,
    render: { brand: quelle.brand ?? null, brandLine: quelle.brandLine ?? null, logo },
  };
}

/** Ein Lauf speichern; gibt Zeitpunkt und Größe der Zeile zurück (oder null). */
export async function writePaket(
  sql: PaketSqlTag,
  clerkId: string,
  paket: PaketErgebnis,
  produktIdee: string,
  quelle: PaketQuelle,
): Promise<PaketSchreibErgebnis | null> {
  let kompakt = true;
  let inhalt = baueKompakt(paket, quelle);
  if (!inhalt) {
    // Rückfall: kein Produktbild zum Neurendern ⇒ Bilder inline speichern.
    // Die Zeile wird dann groß, aber die Bilder sind beim Neuladen da.
    kompakt = false;
    inhalt = paket as unknown as Record<string, unknown>;
  }
  let json = JSON.stringify(inhalt);

  // Notbremse für die Zeilengröße: erst das Logo auslassen (es ist das einzige
  // Feld, das ohne Qualitätsverlust verzichtbar ist), dann aufgeben.
  if (kompakt && json.length > PAKET_ZEILE_MAX_BYTES) {
    const ohneLogo = { ...inhalt, render: { ...(inhalt.render as object), logo: null } };
    const ohneLogoJson = JSON.stringify(ohneLogo);
    if (ohneLogoJson.length < json.length) {
      inhalt = ohneLogo;
      json = ohneLogoJson;
    }
  }
  if (kompakt && json.length > PAKET_ZEILE_MAX_BYTES) {
    throw new PaketSpeicherError(
      `Die Paket-Zeile wäre ${json.length} B groß (Grenze ${PAKET_ZEILE_MAX_BYTES} B).`,
      'zu_gross',
    );
  }

  const rows = await sql`
    INSERT INTO paket_runs (clerk_id, produkt_idee, paket)
    VALUES (${clerkId}, ${produktIdee ?? ''}, ${json}::jsonb)
    RETURNING created_at
  `;
  if (rows.length === 0) return null;
  return { gespeichertAm: isoOf(rows[0].created_at), groesseBytes: json.length, kompakt };
}

// ── Laden: Alt-Zeile unverändert, neue Zeile neu rendern ─────────────────────

function istAltForm(zeile: Record<string, unknown>): boolean {
  if (zeile.v === PAKET_SPEICHER_VERSION) return false;
  return Array.isArray(zeile.pins) && zeile.pins.some((p) => typeof (p as PaketPinErgebnis)?.dataUrl === 'string');
}

/** Gespeicherte Pin-Parameter zurück in Paket-Pins (ohne KI, ohne Netz). */
function gespeichertePins(zeile: Record<string, unknown>): PaketPin[] {
  const roh = Array.isArray(zeile.pins) ? zeile.pins : [];
  return roh.slice(0, PAKET_DESIGNS.length).map((item, i) => {
    const p = item as Partial<PaketPinErgebnis>;
    return {
      index: typeof p.index === 'number' ? p.index : i + 1,
      design: isPinLayoutId(p.design) ? p.design : PAKET_DESIGNS[i],
      overlay: typeof p.overlay === 'string' ? p.overlay : '',
      unterzeile: typeof p.unterzeile === 'string' ? p.unterzeile : '',
      titel: typeof p.titel === 'string' ? p.titel : '',
      beschreibung: typeof p.beschreibung === 'string' ? p.beschreibung : '',
      keywords: Array.isArray(p.keywords) ? p.keywords.filter((k): k is string => typeof k === 'string') : [],
    };
  });
}

/**
 * Pins aus Produktbild + Parametern NEU rendern (reine `sharp`-Arbeit: kein
 * KI-Aufruf, 0 €, keine Einheit) und das Paket in der gewohnten Form
 * zurückgeben — die Oberfläche und der ZIP-Export merken keinen Unterschied.
 */
async function renderePaket(
  zeile: Record<string, unknown>,
  deps: PaketLadeDeps,
): Promise<PaketErgebnis> {
  const bildBytes = dataUrlBytes(zeile.bild);
  // KI-Hintergrund (27.12.2026): die Pins entstehen aus dem gespeicherten
  // SZENEN-Bild, das Mockup weiter aus dem ORIGINALFOTO (`bildBytes`).
  // Zeilen ohne Szenen-Bild (v:2, kein Stil) rendern wie bisher aus `bild`.
  const szeneBytes = dataUrlBytes(zeile.szeneBild);
  const pinBildBytes = szeneBytes ?? bildBytes;
  const pinsText = gespeichertePins(zeile);
  const render = (zeile.render ?? {}) as { brand?: PinBrand | null; brandLine?: string | null; logo?: string | null };
  const brand = render.brand ?? null;
  const brandLine = typeof render.brandLine === 'string' ? render.brandLine : null;
  const logoBytes = dataUrlBytes(render.logo);

  const rohPins = (Array.isArray(zeile.pins) ? zeile.pins : []) as Partial<PaketPinErgebnis>[];
  const pins: PaketPinErgebnis[] = pinsText.map((pin, i) => ({
    index: pin.index,
    design: pin.design,
    designName:
      typeof rohPins[i]?.designName === 'string' && rohPins[i]?.designName
        ? String(rohPins[i]?.designName)
        : (PIN_DESIGN_NAMES[pin.design] ?? pin.design),
    overlay: pin.overlay,
    unterzeile: pin.unterzeile,
    titel: pin.titel,
    beschreibung: pin.beschreibung,
    keywords: pin.keywords,
    dataUrl: null,
    fehler: null,
  }));

  if (pinBildBytes) {
    // Dieselbe Ableitung wie im Lauf (`paket-server.ts`): Paket-Pins →
    // Pin-Entwürfe. Damit entstehen exakt dieselben Layouts, Farben und Texte.
    const drafts = sanitizePinDrafts(
      paketToPinDrafts({
        etsy: zeile.etsy as PaketEtsy,
        pins: pinsText,
        hinweise: (zeile.hinweise ?? []) as PaketHinweis[],
      }),
    );
    try {
      await deps.schriftenBereitstellen();
    } catch (err) {
      console.error('[paket] Schriften für das Neurendern fehlten:', (err as Error).message);
    }
    for (let i = 0; i < drafts.length && i < pins.length; i++) {
      const draft = drafts[i];
      try {
        const result = await renderPinPng({
          photo: pinBildBytes,
          layout: draft.layout,
          crop: draft.crop ?? null,
          overlay: {
            textColor: draft.textColor,
            align: draft.align,
            offsetY: draft.offsetY,
            fontId: draft.fontId ?? null,
            panelColor: draft.panelColor ?? null,
            accentColor: draft.accentColor ?? null,
          },
          brandLine,
          brand,
          logo: logoBytes,
          title: draft.headline,
          subtitle: draft.subline || null,
          panelLimit: { maxShare: 0.25, forbidProductCover: true },
        });
        pins[i].dataUrl = `data:image/png;base64,${result.png.toString('base64')}`;
      } catch (err) {
        pins[i].fehler = (err as Error).message;
      }
    }
  }

  // Mockup: gespeichert sind nur die Parameter — die Komposition entsteht neu.
  // Seit 2026-12-28 gilt die Owner-Regel „Mockup nur für flache 2D-Designs":
  // Zeilen mit einer früheren 3D-Vorlage (`tasse-griff-rechts/-links`) rendern
  // KEIN Mockup mehr, sondern werden wie `keine_vorlage` behandelt — die
  // gespeicherte Zeile bleibt dabei unangetastet (ausblenden, nicht löschen).
  // Poster-Zeilen (`poster-schwarz-passepartout`) und Alt-Zeilen mit Mockup,
  // aber ohne gespeicherte Vorlage, laden wie bisher
  // (`PAKET_MOCKUP_VORLAGE_FALLBACK`).
  let mockup: PaketMockup | null = null;
  const mockupRoh = zeile.mockup as { vorlage?: unknown } | null | undefined;
  const gespeicherteVorlage = typeof mockupRoh?.vorlage === 'string' ? mockupRoh.vorlage : null;
  const vorlageRoh = gespeicherteVorlage ?? (mockupRoh ? PAKET_MOCKUP_VORLAGE_FALLBACK : null);
  const alte3dVorlage = vorlageRoh !== null && PAKET_MOCKUP_VORLAGEN_3D_ALT.includes(vorlageRoh);
  const vorlage = alte3dVorlage ? null : vorlageRoh;
  if (vorlage && bildBytes) {
    mockup = await deps.mockupKomponieren(bildBytes, vorlage);
  }

  return {
    etsy: zeile.etsy as PaketEtsy,
    pins,
    mockup,
    // Scheitert das Neurendern TROTZ gespeicherter Vorlage und Bild, ist das
    // nicht „kein Foto" — dann steht der ehrliche Fehler-Hinweis da. Eine
    // ausgeblendete 3D-Vorlage trägt `keine_vorlage` (wie eine Zeile, die von
    // Anfang an keine Vorlage hatte). Sonst bleibt der gespeicherte Hinweis der
    // Zeile gültig (Alt-Zeilen: 'kein_foto').
    mockupHinweis: mockup
      ? null
      : vorlage && bildBytes
        ? 'mockup_fehler'
        : alte3dVorlage
          ? 'keine_vorlage'
          : ((zeile.mockupHinweis ?? null) as PaketMockupHinweis | null),
    kiBild: zeile.kiBild === true,
    // Der gewählte KI-Hintergrund-Stil steht nur dann in der Anzeige, wenn das
    // Szenen-Bild wirklich geladen wurde — sonst zeigen die Pins das Original.
    hintergrundStil: szeneBytes && istHintergrundStil(zeile.hintergrundStil) ? zeile.hintergrundStil : null,
    hinweise: (zeile.hinweise ?? []) as PaketHinweis[],
    dauerSekunden: typeof zeile.dauerSekunden === 'number' ? zeile.dauerSekunden : 0,
    brandAngewendet: zeile.brandAngewendet === true,
  };
}

/** Jüngstes Paket DIESES Nutzers lesen (`null` = noch keins gespeichert). */
export async function readLetztesPaket(
  sql: PaketSqlTag,
  clerkId: string,
  deps: PaketLadeDeps,
): Promise<PaketRecord | null> {
  const rows = await sql`
    SELECT paket, created_at
    FROM paket_runs
    WHERE clerk_id = ${clerkId}
    ORDER BY created_at DESC, id DESC
    LIMIT 1
  `;
  if (rows.length === 0) return null;
  const zeile = parsePaket(rows[0].paket);
  if (!zeile) return null;
  const gespeichertAm = isoOf(rows[0].created_at);
  // Alt-Zeile (Bilder inline): unverändert zurückgeben, nichts neu rendern.
  if (istAltForm(zeile)) {
    return { paket: zeile as unknown as PaketErgebnis, gespeichertAm };
  }
  return { paket: await renderePaket(zeile, deps), gespeichertAm };
}

// ── ServerFn-Hülle (Sitzung → Clerk-ID) ──────────────────────────────────────

/** Letztes Paket des angemeldeten Nutzers laden — nur lesend, ohne Einheit. */
export const loadPaketServer = createServerFn({ method: 'GET' }).handler(
  async (): Promise<PaketRecord | null> => {
    const { requireUserIdFromServerFn } = await import('~/lib/usage-guard');
    const clerkId = await requireUserIdFromServerFn();
    const { getDb } = await import('~/db/index');
    const sql = getDb() as unknown as PaketSqlTag;

    // Server-only Module erst hier: `pin-font` (`node:fs`) und `compose`
    // (`sharp`) dürfen nie in den Client-Graphen geraten.
    const { ensurePinFonts } = await import('./pin-font');
    const { composeMockup } = await import('~/lib/mockup/compose');
    const { findeVorlage } = await import('~/lib/mockup/vorlagen');
    const { eingebetteteVorlage, mockupVorlagenVerzeichnis } = await import('~/lib/mockup/vorlagen-einbettung');
    return readLetztesPaket(sql, clerkId, {
      schriftenBereitstellen: ensurePinFonts,
      mockupKomponieren: async (foto, vorlage) => {
        try {
          // Wie `/api/mockup`: eingebettete Vorlage + ihr Verzeichnis. Ohne sie
          // sucht `composeMockup` im Funktionsordner nach `public/` — im
          // Vercel-Artefakt liegt dort nichts („Vorlage fehlt: …", 25.12.2026).
          const katalog = findeVorlage(vorlage);
          if (!katalog) throw new Error(`Unbekannte Vorlage „${vorlage}".`);
          const vorlageDef = eingebetteteVorlage(katalog);
          if (!vorlageDef) throw new Error(`Vorlage „${katalog.name}" ist im Build nicht eingebettet.`);
          const ergebnis = await composeMockup({
            vorlage: katalog.id,
            vorlageDef,
            vorlagenVerzeichnis: mockupVorlagenVerzeichnis(),
            design: foto,
          });
          return {
            dataUrl: `data:image/png;base64,${ergebnis.png.toString('base64')}`,
            breite: ergebnis.breite,
            hoehe: ergebnis.hoehe,
            vorlage,
          };
        } catch (err) {
          console.error('[paket] Mockup beim Laden nicht neu baubar:', (err as Error).message);
          return null;
        }
      },
    });
  },
);
