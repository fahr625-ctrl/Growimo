// ─────────────────────────────────────────────────────────────────────────────
// Modul 2 (2026-12-01) — 1-Klick-Kampagnen-Paket: der Serverlauf
// ─────────────────────────────────────────────────────────────────────────────
// Ein Klick, EIN Vorgang, EINE Sperre:
//   1. Identität aus der Sitzung (fail-closed)
//   2. Eingabe prüfen (Produkt-Idee oder Foto)
//   3. Kontingent VORHER prüfen — 2 Einheiten, ohne zu buchen
//   4. EIN Textaufruf (GPT-4o) → JSON
//   5. Grenzen im Backend durchsetzen (`normalizePaket`, Stufe B)
//   6. 3 Pins rendern (deterministisch, 0 €) + Mockup als Komposition (0 €)
//   7. ERST NACH ERFOLG 2 Einheiten buchen
// Fehlschlag in 4–6 ⇒ keine Buchung. Ein einzelner Pin, der am Renderer
// scheitert, wird benannt und bricht die anderen nicht ab.
//
// Kein KI-Bild: das Mockup ist `composeMockup` aus dem hochgeladenen Foto,
// die Pins sind `renderPinPng` aus demselben Foto. Keine neuen Fixkosten.
// ─────────────────────────────────────────────────────────────────────────────

import { createServerFn } from '@tanstack/react-start';
import { CAMPAIGN_LIMITS, parseImageDataUrl } from './campaign';
import { prepareCampaignPhoto } from './campaign-server';
import { PAKET_DESIGNS, PAKET_EINHEITEN, PAKET_LIMITS, normalizePaket, paketToPinDrafts, type PaketHinweis, type PaketText } from './paket';
import { generatePaketText, paketChatOpenAI, type PaketChat } from './paket-text';
import { PIN_DESIGN_NAMES, renderPinPng, type PinBrand } from './pin-render';
import type { PinBrandInput } from './pin-server';
import { sanitizePinDrafts } from './pin-drafts';
import { fontStyleToFontId, isHexColor, type BrandProfile } from '~/store/brand';

export interface PaketRunInput {
  produktIdee: string;
  /** Optionales Produktfoto (Data-URL). Ohne Foto: kein Mockup. */
  photoDataUrl?: string | null;
}

export interface PaketPinErgebnis {
  index: number;
  design: string;
  designName: string;
  titel: string;
  beschreibung: string;
  keywords: string[];
  /** PNG als Data-URL (1000 × 1500) oder null, wenn der Pin nicht entstand. */
  dataUrl: string | null;
  /** Klartext-Grund, wenn dieser Pin nicht entstand (Teilausfall wird benannt). */
  fehler: string | null;
}

export interface PaketMockup {
  dataUrl: string;
  breite: number;
  hoehe: number;
}

export interface PaketErgebnis {
  etsy: PaketText['etsy'];
  pins: PaketPinErgebnis[];
  mockup: PaketMockup | null;
  /** 'kein_foto' = ehrlicher Hinweis statt eines erfundenen Mockups. */
  mockupHinweis: 'kein_foto' | null;
  hinweise: PaketHinweis[];
  /**
   * Kontingent-Stand NACH dem Lauf. Fehlt im aus der Datenbank geladenen Paket:
   * gespeichert wird VOR der Buchung (Grundsatz „erst speichern, dann buchen").
   */
  einheiten?: { verbraucht: number; verbleibend: number; limit: number };
  dauerSekunden: number;
  brandAngewendet: boolean;
}

export class PaketError extends Error {
  code:
    | 'unauthorized'
    | 'invalid_input'
    | 'usage_limit'
    | 'rate_limit'
    | 'text_failed'
    | 'unvollstaendig'
    | 'render_failed'
    | 'speichern_fehler';
  fehler?: string[];
  verbleibend?: number;
  constructor(code: PaketError['code'], message: string, fehler?: string[], verbleibend?: number) {
    super(message);
    this.name = 'PaketError';
    this.code = code;
    this.fehler = fehler;
    this.verbleibend = verbleibend;
  }
}

/** Eingabe prüfen: Produkt-Idee ODER Foto. Fehler-Codes, keine Texte. */
export function validatePaketInput(input: Partial<PaketRunInput> | null | undefined): string[] {
  const fehler: string[] = [];
  const ideen = (input?.produktIdee ?? '').trim();
  const foto = input?.photoDataUrl ?? null;
  if (!ideen && !foto) fehler.push('produkt_idee_required');
  if (ideen.length > PAKET_LIMITS.produktIdeeMax) fehler.push('produkt_idee_too_long');
  if (ideen && ideen.length < PAKET_LIMITS.produktIdeeMin) fehler.push('produkt_idee_too_short');
  if (foto) {
    const parsed = parseImageDataUrl(foto);
    if (!parsed) fehler.push('photo_invalid');
    else if (parsed.bytes > CAMPAIGN_LIMITS.photoMaxBytes) fehler.push('photo_too_large');
  }
  return fehler;
}

/** Markenprofil aus der DB → Renderer-Eingabe (nichts wird geraten). */
export function brandInputFromProfile(profile: BrandProfile | null): PinBrandInput {
  if (!profile || profile.enabled === false) return { applied: false };
  const colors = [profile.primaryColor, profile.secondaryColor].filter(isHexColor).join(', ');
  return {
    applied: true,
    colors: colors || profile.brandColors || null,
    name: profile.brandName || null,
    logo: profile.logo || null,
    fontId: fontStyleToFontId(profile.fontStyle),
  };
}

/** Markenkontext für den Textaufruf (aus der DB-Zeile, nicht aus localStorage). */
function brandContextFor(profile: BrandProfile | null): string {
  if (!profile || profile.enabled === false) return '';
  const parts: string[] = [];
  if (profile.brandName) parts.push(`- Marke: ${profile.brandName}`);
  if (profile.tagline) parts.push(`- Slogan: ${profile.tagline}`);
  if (profile.offerings) parts.push(`- Angebot: ${profile.offerings}`);
  if (profile.targetAudience) parts.push(`- Zielgruppe: ${profile.targetAudience}`);
  if (profile.uniqueSellingPoint) parts.push(`- USP: ${profile.uniqueSellingPoint}`);
  if (profile.tone) parts.push(`- Tonalität: ${profile.tone}`);
  if (profile.brandVoice) parts.push(`- Markenstimme: ${profile.brandVoice}`);
  if (profile.avoidTopics) parts.push(`- Vermeiden: ${profile.avoidTopics}`);
  if (profile.neverClaim) parts.push(`- NIEMALS behaupten: ${profile.neverClaim}`);
  const colors = [profile.primaryColor, profile.secondaryColor].filter(isHexColor);
  if (colors.length) parts.push(`- Markenfarben: ${colors.join(', ')}`);
  if (!parts.length) return '';
  return [
    'MARKENKONTEXT (Stil- und Faktenrahmen — nur diese Fakten verwenden, nichts erfinden):',
    parts.join('\n'),
    profile.tonality === 'sie'
      ? 'ANREDE (verbindlich): durchgehend Sie-Form, professionell.'
      : 'ANREDE (verbindlich): durchgehend Du-Form, locker und nahbar.',
  ].join('\n');
}

/** Marke für den Renderer: Farben/Schrift/Logo aus dem Profil, sonst neutral. */
function pinBrandFor(input: PinBrandInput): { brand: PinBrand | null; brandLine: string | null } {
  if (input.applied !== true) return { brand: null, brandLine: null };
  const found = (input.colors ?? '').match(/#([0-9a-fA-F]{6})\b/g) ?? [];
  const primary = found[0] ? found[0].toLowerCase() : null;
  const accent = found[1] ? found[1].toLowerCase() : primary;
  const fontId = input.fontId;
  const fontFamily =
    fontId === 'serif' ? 'serif' : fontId === 'mono' ? 'monospace' : fontId === 'verspielt' ? 'sans-serif' : null;
  if (!primary && !fontFamily) return { brand: null, brandLine: (input.name ?? '').trim() || null };
  return {
    brand: { primary, accent, fontFamily },
    brandLine: (input.name ?? '').trim().slice(0, 40) || null,
  };
}

/**
 * Mockup: Komposition aus dem Produktfoto (0 €, kein KI-Aufruf).
 *
 * `composeMockup` wird HEREINGEREICHT statt hier geladen: `compose.ts` zieht
 * `sharp` (natives Modul). Ein dynamischer Import auf Modul-Ebene landet im
 * Client-Bundle und bricht `vite build` mit
 * `"spawnSync" is not exported by "__vite-browser-external"` ab. Nur der
 * Handler-Koerper von `runPaketServer` wird aus dem Client-Bundle entfernt —
 * dort steht der Import.
 */
async function composePaketMockup(
  photoBytes: Uint8Array,
  composeMockup: typeof import('~/lib/mockup/compose').composeMockup,
): Promise<PaketMockup | null> {
  try {
    const ergebnis = await composeMockup({
      vorlage: 'poster-schwarz-passepartout',
      design: photoBytes,
    });
    return {
      dataUrl: `data:image/png;base64,${ergebnis.png.toString('base64')}`,
      breite: ergebnis.breite,
      hoehe: ergebnis.hoehe,
    };
  } catch (err) {
    console.error('[paket] Mockup fehlgeschlagen:', (err as Error).message);
    return null;
  }
}

export interface PaketRunOptions {
  /** Nur für Tests: Textaufruf ersetzen (kein bezahlter Aufruf). */
  chat?: PaketChat;
}

/**
 * Der Lauf selbst — ohne ServerFn-Hülle, damit Tests ihn mit Attrappen fahren
 * können (kein Netz, keine Buchung).
 */
export async function runPaket(
  input: PaketRunInput,
  deps: {
    clerkId: string;
    brandProfile: BrandProfile | null;
    chat: PaketChat;
    /**
     * Speichert das fertige Paket und bucht danach `PAKET_EINHEITEN`; gibt den
     * neuen Stand zurück. Der Aufruf kommt ERST, wenn Text, Pins und Mockup
     * fertig sind — ein Abbruch ruft ihn nie auf (kein Schreiben, keine Buchung).
     */
    buchen: (paket: PaketErgebnis) => Promise<{
      verbraucht: number;
      verbleibend: number;
      limit: number;
    }>;
    /** Prüft VORHER, ob 2 Einheiten verfügbar sind (ohne Buchung). */
    vorpruefen: () => Promise<void>;
    /** Stellt die eingebettete Schrift bereit (`pin-font.ts`, `node:fs`). */
    schriftenBereitstellen: () => Promise<void>;
    /** Baut das Mockup (`compose.ts`, `sharp`) — im Handler geladen. */
    mockupKomponieren: (foto: Uint8Array) => Promise<PaketMockup | null>;
  },
): Promise<PaketErgebnis> {
  const start = Date.now();
  const fehler = validatePaketInput(input);
  if (fehler.length > 0) throw new PaketError('invalid_input', 'Eingabe unvollständig.', fehler);

  await deps.vorpruefen();

  const produktIdee = (input.produktIdee ?? '').trim();
  const photoDataUrl = input.photoDataUrl ?? null;

  // 4) EIN Textaufruf
  let roh: unknown;
  try {
    roh = await generatePaketText(
      { produktIdee, hatFoto: !!photoDataUrl, brandContext: brandContextFor(deps.brandProfile) },
      deps.chat,
    );
  } catch (err) {
    throw new PaketError('text_failed', (err as Error).message);
  }

  // 5) Grenzen durchsetzen
  const pruefung = normalizePaket(roh);
  if (!pruefung.ok) throw new PaketError('unvollstaendig', 'Das Paket war unvollständig.', pruefung.fehler);
  const paket = pruefung.paket;

  // 6) Pins rendern — ein gescheiterter Pin bricht die anderen nicht ab.
  const drafts = sanitizePinDrafts(paketToPinDrafts(paket));
  const brandInput = brandInputFromProfile(deps.brandProfile);
  const { brand, brandLine } = pinBrandFor(brandInput);
  let logoBytes: Uint8Array | null = null;
  if (brandInput.applied === true && brandInput.logo) {
    const parsedLogo = parseImageDataUrl(brandInput.logo);
    if (parsedLogo) logoBytes = new Uint8Array(Buffer.from(parsedLogo.base64, 'base64'));
  }

  const photoBytes = photoDataUrl
    ? new Uint8Array(Buffer.from(parseImageDataUrl(photoDataUrl)!.base64, 'base64'))
    : null;

  const pins: PaketPinErgebnis[] = paket.pins.map((pin) => ({
    index: pin.index,
    design: pin.design,
    designName: PIN_DESIGN_NAMES[pin.design] ?? pin.design,
    titel: pin.titel,
    beschreibung: pin.beschreibung,
    keywords: pin.keywords,
    dataUrl: null,
    fehler: null,
  }));

  // Ohne Foto gibt es keine Pins (der Renderer braucht ein Bild) — das wird
  // benannt, nicht verschluckt.
  if (photoBytes) {
    await deps.schriftenBereitstellen();
    for (let i = 0; i < drafts.length && i < pins.length; i++) {
      const draft = drafts[i];
      try {
        const result = await renderPinPng({
          photo: photoBytes,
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
          // Kampagnen-Grenze (2026-11-30 §4): Textfläche ≤ 25 %, Produkt frei.
          panelLimit: { maxShare: 0.25, forbidProductCover: true },
        });
        pins[i].dataUrl = `data:image/png;base64,${result.png.toString('base64')}`;
      } catch (err) {
        pins[i].fehler = (err as Error).message;
      }
    }
  } else {
    for (const pin of pins) pin.fehler = 'kein_foto';
  }

  // Mockup nur mit Foto — Komposition, kein KI-Bild.
  const mockup = photoBytes ? await deps.mockupKomponieren(photoBytes) : null;

  // 7) ERST speichern (in der Hülle), DANN buchen — und nur, wenn alles fertig ist.
  const inhalt: PaketErgebnis = {
    etsy: paket.etsy,
    pins,
    mockup,
    mockupHinweis: mockup ? null : 'kein_foto',
    hinweise: paket.hinweise,
    dauerSekunden: Math.max(0, Math.round((Date.now() - start) / 1000)),
    brandAngewendet: brandInput.applied === true,
  };
  const einheiten = await deps.buchen(inhalt);

  return { ...inhalt, einheiten };
}

// ── ServerFn-Hülle ───────────────────────────────────────────────────────────

export const runPaketServer = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input as PaketRunInput)
  .handler(async ({ data }): Promise<PaketErgebnis> => {
    const guard = await import('~/lib/usage-guard');
    const clerkId = await guard.requireUserIdFromServerFn();
    await guard.assertRateOk(clerkId);

    const db = await import('~/db/index');
    const sql = db.getDb();

    // Brand Kit aus der Datenbank (Modul 1) — kein localStorage im Serverpfad.
    let profile: BrandProfile | null = null;
    try {
      const { readBrandKit } = await import('~/lib/brand-kit-server');
      const record = await readBrandKit(sql as never, clerkId);
      profile = record?.profile ?? null;
    } catch (err) {
      console.warn('[paket] Brand Kit nicht lesbar:', (err as Error).message);
    }

    const info = await guard.getUsageInfo(clerkId);
    const istOwner = guard.isAdminOverride(clerkId);
    if (!istOwner && info.remaining < PAKET_EINHEITEN) {
      throw new PaketError(
        'usage_limit',
        `Ein komplettes Paket kostet ${PAKET_EINHEITEN} Einheiten — verfügbar sind ${info.remaining}.`,
        ['einheiten'],
        info.remaining,
      );
    }

    // Foto serverseitig auf Pin-Maß verkleinern (kein KI-Bild, 0 €).
    let photoDataUrl: string | null = data.photoDataUrl ?? null;
    if (photoDataUrl) {
      const prepared = await prepareCampaignPhoto(photoDataUrl);
      photoDataUrl = `data:${prepared.mime};base64,${prepared.base64}`;
    }

    // Server-only Module werden HIER geladen: nur der Handler-Koerper wird aus
    // dem Client-Bundle entfernt. `pin-font` (`node:fs`) und `compose`
    // (`sharp`) duerfen nie in den Client-Graphen geraten (2026-12-02).
    const { ensurePinFonts } = await import('./pin-font');
    const { composeMockup } = await import('~/lib/mockup/compose');

    return runPaket(
      { produktIdee: data.produktIdee, photoDataUrl },
      {
        clerkId,
        brandProfile: profile,
        chat: paketChatOpenAI,
        schriftenBereitstellen: ensurePinFonts,
        mockupKomponieren: (foto) => composePaketMockup(foto, composeMockup),
        vorpruefen: async () => {
          if (istOwner) return;
          const jetzt = await guard.getUsageInfo(clerkId);
          if (jetzt.remaining < PAKET_EINHEITEN) {
            throw new PaketError(
              'usage_limit',
              `Ein komplettes Paket kostet ${PAKET_EINHEITEN} Einheiten — verfügbar sind ${jetzt.remaining}.`,
              ['einheiten'],
              jetzt.remaining,
            );
          }
        },
        buchen: async (paketErgebnis) => {
          // ERST speichern, DANN buchen (Grundsatz). Ein Speicherfehler wirft
          // und verhindert die Buchung: kein bezahltes Paket ohne DB-Zeile.
          try {
            const { writePaket } = await import('./paket-speicher');
            const zeile = await writePaket(
              sql as never,
              clerkId,
              paketErgebnis,
              (data.produktIdee ?? '').trim(),
            );
            if (!zeile) throw new Error('keine Zeile zurückgegeben');
          } catch (err) {
            console.error('[paket] Speichern fehlgeschlagen:', (err as Error).message);
            throw new PaketError(
              'speichern_fehler',
              'Das Paket konnte nicht dauerhaft gespeichert werden. Es wurde nichts gebucht.',
            );
          }
          if (istOwner) {
            return { verbraucht: 0, verbleibend: Number.MAX_SAFE_INTEGER, limit: Number.MAX_SAFE_INTEGER };
          }
          const { qIncrementUsageBy, qInsertUsageEvent } = await import('~/db/queries');
          const neu = await qIncrementUsageBy(clerkId, info.period, info.limit, PAKET_EINHEITEN);
          if (neu == null) {
            throw new PaketError(
              'usage_limit',
              `Ein komplettes Paket kostet ${PAKET_EINHEITEN} Einheiten — verfügbar sind zu wenige.`,
              ['einheiten'],
              0,
            );
          }
          await qInsertUsageEvent(clerkId, {
            action: 'paket_run',
            detail: 'komplettes_paket',
            contentId: null,
            period: info.period,
            countAfter: neu,
            limit: info.limit,
          });
          return { verbraucht: PAKET_EINHEITEN, verbleibend: Math.max(info.limit - neu, 0), limit: info.limit };
        },
      },
    );
  });

export const PAKET_DESIGN_ANZAHL = PAKET_DESIGNS.length;
