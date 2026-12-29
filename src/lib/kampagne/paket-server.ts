// ─────────────────────────────────────────────────────────────────────────────
// Modul 2 (2026-12-01) — 1-Klick-Kampagnen-Paket: der Serverlauf
// ─────────────────────────────────────────────────────────────────────────────
// Ein Klick, EIN Vorgang, EINE Sperre:
//   1. Identität aus der Sitzung (fail-closed)
//   2. Eingabe prüfen (Produkt-Idee oder Foto)
//   3. Kontingent VORHER prüfen — 3 Einheiten ohne Foto, 2 mit (ohne zu buchen)
//   4. EIN Textaufruf (GPT-4o) → JSON
//   5. Grenzen im Backend durchsetzen (`normalizePaket`, Stufe B)
//   6. 3 Pins rendern (deterministisch, 0 €) + Mockup als Komposition (0 €)
//   7. ERST NACH ERFOLG genau diese Zahl buchen (`paketEinheiten`)
// Fehlschlag in 4–6 ⇒ keine Buchung. Ein einzelner Pin, der am Renderer
// scheitert, wird benannt und bricht die anderen nicht ab.
//
// Ohne Foto (Owner-Test 2026-12-03): der Renderer braucht ein Bild, deshalb
// erzeugt `generateImage` (gpt-image-2, `medium`) EIN Produktbild zur
// Produkt-Idee und die drei Pins entstehen daraus. Das Etsy-Mockup bleibt in
// diesem Fall AUS — eine Komposition braucht das echte Produktfoto, ein
// KI-Bild wäre kein originalgetreues Mockup. Der Hinweis darauf bleibt sichtbar
// (`mockupHinweis`), und `kiBild` sagt, woher das Pin-Bild kommt.
// Mit Foto bleibt alles wie bisher: Komposition aus dem Foto, kein KI-Bild.
// Der Preis hängt am Foto: 3 Einheiten ohne, 2 mit (Owner 01.12.) — dieselbe
// Funktion `paketEinheiten` speist Anzeige und Buchung.
// KI-Hintergrund-Stil (Owner-Entscheid 27.12.2026): mit Foto + Stil entsteht
// EIN Szenen-Bild (KI-Aufruf MIT dem Foto als Referenz); die Pins kommen aus
// der Szene, das Mockup weiter aus dem Originalfoto. Preis dann 3 Einheiten.
// ─────────────────────────────────────────────────────────────────────────────

import { createServerFn } from '@tanstack/react-start';
import { CAMPAIGN_LIMITS, parseImageDataUrl } from './campaign';
import { prepareCampaignPhoto } from './campaign-server';
import { PAKET_DESIGNS, PAKET_LIMITS, PAKET_PRODUKTBILD_MAX_BYTES, paketEinheiten, normalizePaket, paketToPinDrafts, type PaketHinweis, type PaketText } from './paket';
import {
  hintergrundSzenePrompt,
  istHintergrundStil,
  type PaketHintergrundId,
} from './paket-hintergrund';
import { generatePaketText, paketChatOpenAI, type PaketChat } from './paket-text';
import { buildPinImagePrompt } from './pin-image-prompt';
import { PAKET_ZEILE_MAX_BYTES } from './paket-speicher';
import { pinDesignPrompt } from './pin-design-prompt';
import { pinDesignAlsPng, pruefePinDesignText, type PinDesignTextPruefung } from './pin-design-check';
import { PIN_DESIGN_NAMES, renderPinPng, type PinBrand } from './pin-render';
import type { PinBrandInput } from './pin-server';
import { sanitizePinDrafts } from './pin-drafts';
import { fontStyleToFontId, isHexColor, type BrandProfile } from '~/store/brand';
import type { MockupVorlage, MockupVorlageId } from '~/lib/mockup/vorlagen';
import {
  PAKET_MOCKUP_VORLAGE_FALLBACK,
  waehleMockupVorlage,
} from './paket-mockup-vorlage';

export interface PaketRunInput {
  produktIdee: string;
  /** Optionales Produktfoto (Data-URL). Ohne Foto: kein Mockup. */
  photoDataUrl?: string | null;
  /**
   * KI-Hintergrund-Stil (Owner-Entscheid 27.12.2026): eine der drei IDs aus
   * `paket-hintergrund.ts` oder null/fehlend = Originalfoto behalten.
   * Nur mit Foto wirksam — ohne Foto gibt es keine Stil-Knöpfe.
   */
  hintergrundStil?: string | null;
}

/**
 * Vorlage der Paket-Mockup-Komposition — EINE Quelle für den Lauf und für das
 * Neuladen: gespeichert wird nur diese Kennung, das PNG entsteht neu.
 *
 * Seit 2026-12-28 gilt die Owner-Regel „Mockup nur für flache 2D-Designs":
 * der Lauf wählt die Vorlage nach Produktart (`waehleMockupVorlage`) — Poster,
 * Kunstdruck, Karte, Spruch-Grafik bekommen den Wandrahmen, physische
 * 3D-Objekte (Tasse, Becher, Kerze, Schmuck, …) und alles Unklare gar kein
 * Mockup (`keine_vorlage`).
 */
export const PAKET_MOCKUP_VORLAGE = PAKET_MOCKUP_VORLAGE_FALLBACK;

export interface PaketPinErgebnis {
  index: number;
  design: string;
  designName: string;
  /**
   * Render-Parameter (2026-12-02): Overlay-Haupttext und Unterzeile des Pins.
   * Sie stehen in der Zeile, weil die Pins beim Laden daraus NEU gerendert
   * werden (`paket-speicher.ts`) — ohne sie wäre das Bild nicht reproduzierbar.
   * In Alt-Zeilen (Bilder inline) fehlen sie; dann wird nicht neu gerendert.
   */
  overlay?: string;
  unterzeile?: string;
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
  /**
   * Vorlagen-Kennung der Komposition. Gespeichert wird nur SIE — das PNG ist
   * eine Komposition aus Produktfoto + Vorlage und wird beim Laden neu gebaut.
   */
  vorlage?: string | null;
}

/**
 * Ehrlicher Hinweis, wenn das Mockup fehlt (statt eines erfundenen Bildes):
 *   'kein_foto'      = es wurde kein Produktfoto hochgeladen (Alt-Zeilen bleiben gültig),
 *   'mockup_fehler'  = ein Foto war da, die Komposition ist aber gescheitert
 *                      (z. B. Design füllt die Fläche nicht, Vorlage fehlt),
 *   'keine_vorlage'  = für dieses Produkt gibt es kein Mockup: Mockups gibt es
 *                      nur für flache 2D-Designs (Poster, Kunstdruck, Karte),
 *                      physische 3D-Objekte (Tasse, Becher, Kerze, Schmuck, …)
 *                      bekommen nur die Pins — statt das Produkt in einen
 *                      falschen Rahmen zu hängen (Owner-Regel 28.12.2026).
 */
export type PaketMockupHinweis = 'kein_foto' | 'mockup_fehler' | 'keine_vorlage';

export interface PaketErgebnis {
  etsy: PaketText['etsy'];
  pins: PaketPinErgebnis[];
  mockup: PaketMockup | null;
  mockupHinweis: PaketMockupHinweis | null;
  /**
   * true = die Pins zeigen ein KI-erzeugtes Produktbild zur Produkt-Idee
   * (kein Foto hochgeladen). Wird angezeigt, nicht verschwiegen.
   */
  kiBild: boolean;
  /**
   * Gewählter KI-Hintergrund-Stil (Owner-Entscheid 27.12.2026) oder null/fehlend
   * = Originalfoto behalten. Die Pins zeigen dann das Szenen-Bild, das Mockup
   * bleibt die Komposition aus dem Originalfoto.
   */
  hintergrundStil?: PaketHintergrundId | null;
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
    | 'bild_failed'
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
  // KI-Hintergrund-Stil: nur die drei freigegebenen IDs oder null (fail-closed).
  const stil = input?.hintergrundStil ?? null;
  if (stil !== null && !istHintergrundStil(stil)) fehler.push('hintergrund_stil_invalid');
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

/**
 * Bildprompt für das KI-Produktbild OHNE Foto (2026-12-03).
 *
 * Genutzt wird `buildPinImagePrompt` — derselbe Baustein wie beim „Pin-Bild aus
 * Text": 2:3-Hochformat, untere Bildhälfte ruhig (dort sitzt später die
 * Textfläche des Renderers), KEIN Text und KEIN Logo im Bild. Das Motiv besteht
 * ausschließlich aus der Produkt-Idee; Markenfarben fließen als Farbstimmung ein.
 * `null` = nichts zu beschreiben, dann gibt es kein Bild (fail-closed).
 */
function kiBildPromptFor(
  produktIdee: string,
  profile: BrandProfile | null,
  pinTitel: string,
  pinBeschreibung: string,
): string | null {
  const aktiv = profile && profile.enabled !== false ? profile : null;
  return buildPinImagePrompt({
    productIdea: produktIdee,
    title: pinTitel,
    description: pinBeschreibung,
    brand: aktiv
      ? {
          primaryColor: isHexColor(aktiv.primaryColor) ? aktiv.primaryColor : null,
          secondaryColor: isHexColor(aktiv.secondaryColor) ? aktiv.secondaryColor : null,
          tonality: aktiv.tonality ?? null,
        }
      : null,
  });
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
  vorlageDef: MockupVorlage | null,
  vorlagenVerzeichnis: string,
  vorlageId: MockupVorlageId,
): Promise<PaketMockup | null> {
  // Dieselbe Übergabe wie `/api/mockup`: die eingebettete Vorlage und ihr
  // Verzeichnis. Ohne sie sucht `composeMockup` im Funktionsordner nach
  // `public/mockup-vorlagen/` — dort liegt im Vercel-Artefakt nichts
  // („Vorlage fehlt: vorlage-1-poster-schwarz-passepartout.png", 25.12.2026).
  if (!vorlageDef) {
    console.error('[paket] Mockup-Vorlage nicht eingebettet:', vorlageId);
    return null;
  }
  try {
    const ergebnis = await composeMockup({
      vorlage: vorlageId,
      vorlageDef,
      vorlagenVerzeichnis,
      design: photoBytes,
    });
    return {
      dataUrl: `data:image/png;base64,${ergebnis.png.toString('base64')}`,
      breite: ergebnis.breite,
      hoehe: ergebnis.hoehe,
      vorlage: vorlageId,
    };
  } catch (err) {
    console.error('[paket] Mockup fehlgeschlagen:', (err as Error).message);
    return null;
  }
}

/**
 * Produktbild für die Speicherung (2026-12-02): längste Kante ≤ 1600 px, als
 * JPEG, Ziel ≤ 400 KB Binär. Es ist die EINZIGE Bildquelle in der Zeile — die
 * Pins und das Mockup werden beim Laden daraus neu gebaut.
 *
 * Reine `sharp`-Arbeit: kein KI-Aufruf, 0 €, keine Einheit. Stufenweise
 * kleiner, bis es passt (1600/q88 → 1400/q78 → 1200/q70). Wirft, wenn selbst
 * die kleinste Stufe zu groß bleibt — dann schreibt `writePaket` die Alt-Form
 * (Bilder inline), damit nichts verloren geht.
 */
export async function komprimiereProduktbild(
  bytes: Uint8Array,
  maxBytes: number = PAKET_PRODUKTBILD_MAX_BYTES,
): Promise<string> {
  const { loadSharp } = await import('./sharp-loader');
  const sharp = await loadSharp();
  const stufen = [
    { kante: 1600, quality: 88 },
    { kante: 1400, quality: 78 },
    { kante: 1200, quality: 70 },
    // Kleinere Zielgrößen (Szenen-Bild, 27.12.2026): damit ZWEI Bilder in
    // dieselbe Zeile passen, muss das Szenen-Bild deutlich kleiner sein.
    { kante: 1024, quality: 62 },
    { kante: 800, quality: 55 },
  ];
  for (const stufe of stufen) {
    const buf = await sharp(Buffer.from(bytes))
      .rotate()
      .resize({ width: stufe.kante, height: stufe.kante, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: stufe.quality })
      .toBuffer();
    if (buf.length <= maxBytes) {
      return `data:image/jpeg;base64,${buf.toString('base64')}`;
    }
  }
  throw new Error('Produktbild ließ sich nicht auf die Zielgröße bringen.');
}

/**
 * Obergrenze des Szenen-Bilds (Binärbytes) — es liegt ZUSÄTZLICH zum Originalfoto
 * in derselben Zeile. 250 KB Binär ⇒ ~333 KB Base64; mit dem Originalfoto
 * (~533 KB Base64) bleibt die Zeile unter der 1-MB-Grenze (`PAKET_ZEILE_MAX_BYTES`).
 */
export const PAKET_SZENENBILD_MAX_BYTES = 250 * 1024;

/**
 * Obergrenze des Referenzbilds für `images.edit` (Binärbytes, 29.12.2026):
 * ein 2,8-MB-PNG als Referenz riss die Verbindung ab (`terminated`); ein
 * 262-KB-JPEG lief durch. Die drei erfolgreichen Becher-Läufe (27.12.) lagen
 * bei ~265 KB.
 */
export const PAKET_REFERENZ_MAX_BYTES = 300 * 1024;

/**
 * Ist der Fehler ein Verbindungs-/Netzwerkabbruch (dann lohnt EIN
 * Wiederholungsaufruf) — und kein Inhaltsfehler der API? Geprüft wird die
 * Meldung, weil die OpenAI-SDK den Abbruch je nach Laufzeit anders benennt
 * (`terminated`, `fetch failed`, `socket hang up`).
 */
export function istNetzwerkFehler(err: unknown): boolean {
  const e = err as { name?: string; code?: string; message?: string } | null;
  if (!e) return false;
  if (e.name === 'APIConnectionError' || e.name === 'APIConnectionTimeoutError' || e.name === 'AbortError') {
    return true;
  }
  if (e.code && ['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ECONNREFUSED', 'UND_ERR_SOCKET'].includes(e.code)) {
    return true;
  }
  const msg = String(e.message ?? '');
  return /terminated|fetch failed|socket hang up|ECONNRESET|ETIMEDOUT|EPIPE|network|aborted/i.test(msg);
}

/**
 * KI-Pin-Design (29.12.2026): Zielgröße je Design-Bild (Binärbytes) in der
 * Zeile — drei Bilder à ≤ 100 KB Binär (≈ 133 KB Base64) passen zusammen mit
 * dem Produktbild unter die 1-MB-Grenze (`PAKET_ZEILE_MAX_BYTES`). Reicht der
 * Platz nicht, wird die Zielgröße im Handler aus dem Restsplatz berechnet.
 */
export const PAKET_PIN_DESIGN_MAX_BYTES = 100 * 1024;

/** Produktbild-Grenze, wenn zusätzlich drei KI-Designs in der Zeile liegen. */
export const PAKET_BILD_MIT_DESIGN_MAX_BYTES = 300 * 1024;

/** Reserve für Text/Parameter in der Zeile (Etsy-Text, Pins, Render-Parameter). */
export const PAKET_DESIGN_TEXT_RESERVE = 60_000;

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
     * Speichert das fertige Paket und bucht danach die Kosten (`paketEinheiten`); gibt den
     * neuen Stand zurück. Der Aufruf kommt ERST, wenn Text, Pins und Mockup
     * fertig sind — ein Abbruch ruft ihn nie auf (kein Schreiben, keine Buchung).
     *
     * `quelle` ist alles, was sich NICHT neu berechnen lässt: das Produktbild,
     * aus dem die Pins gerendert wurden, und die Marken-Parameter des Laufs
     * (Speicherform ab 2026-12-02, `paket-speicher.ts`).
     */
    buchen: (
      paket: PaketErgebnis,
      quelle: {
        /** Originalfoto (oder das KI-Produktbild ohne Foto) — Quelle fürs Mockup. */
        produktbild: Uint8Array | null;
        /**
         * Szenen-Bild (nur mit KI-Hintergrund-Stil, nur beim Rückfall):
         * daraus entstehen die Pins, wenn das KI-Design nicht durchkam.
         */
        szeneBild?: Uint8Array | null;
        /** Gewählter Stil (für die Speicherform) oder null. */
        hintergrundStil?: PaketHintergrundId | null;
        /**
         * KI-Pin-Designs (29.12.2026): je Pin die Bild-Bytes des vollständigen
         * KI-Designs oder null (Rückfall auf den Renderer). Werden komprimiert
         * in der Zeile abgelegt und beim Neuladen direkt gezeigt.
         */
        pinDesignBilder?: (Uint8Array | null)[];
        brand: PinBrand | null;
        brandLine: string | null;
        logo: string | null;
      },
    ) => Promise<{
      verbraucht: number;
      verbleibend: number;
      limit: number;
    }>;
    /** Prüft VORHER, ob die Kosten (3 ohne Foto / 2 mit) verfügbar sind. */
    vorpruefen: () => Promise<void>;
    /** Stellt die eingebettete Schrift bereit (`pin-font.ts`, `node:fs`). */
    schriftenBereitstellen: () => Promise<void>;
    /**
     * Baut das Mockup (`compose.ts`, `sharp`) mit der nach Produktart
     * gewählten Vorlage — im Handler geladen.
     */
    mockupKomponieren: (foto: Uint8Array, vorlage: MockupVorlageId) => Promise<PaketMockup | null>;
    /**
     * EIN KI-Bild pro Aufruf (gpt-image-2, `medium`, 2:3): mit `referenz`
     * (= vorbereitetes Originalfoto) läuft der Aufruf über `images.edit`.
     * Im Handler geladen (`generate.ts` zieht `openai`).
     */
    bildErzeugen: (prompt: string, referenz?: string) => Promise<{ url: string }>;
    /**
     * Referenzbild VOR `images.edit` komprimieren (JPEG, ≤ 300 KB). Grund: ein
     * 2,8-MB-PNG als Referenz hat am 29.12.2026 den Aufruf mit `terminated`
     * abgerissen. Fehlt die Funktion (Tests), bleibt das Foto unverändert.
     */
    referenzVorbereiten?: (dataUrl: string) => Promise<string>;
    /**
     * Textprüfung (Vision, A.4): transkribiert die Überschrift im Bild und
     * vergleicht sie normalisiert. Fehlt sie, gilt jedes Design als ungeprüft
     * (fail-closed) ⇒ Rückfall auf den Renderer, kein KI-Design.
     */
    bildTextPruefen?: (bild: Uint8Array, erwartet: string) => Promise<PinDesignTextPruefung>;
  },
): Promise<PaketErgebnis> {
  const start = Date.now();
  const fehler = validatePaketInput(input);
  if (fehler.length > 0) throw new PaketError('invalid_input', 'Eingabe unvollständig.', fehler);

  await deps.vorpruefen();

  const produktIdee = (input.produktIdee ?? '').trim();
  const photoDataUrl = input.photoDataUrl ?? null;
  // KI-Hintergrund-Stil nur MIT Foto: ohne Foto gibt es keine Stil-Knöpfe, ein
  // mitgeschickter Stil wird dann ignoriert (die Kosten sind dort ohnehin 3).
  const hintergrundStil: PaketHintergrundId | null =
    photoDataUrl && istHintergrundStil(input.hintergrundStil) ? input.hintergrundStil : null;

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

  // Referenzbild für die KI-Aufrufe: VOR `images.edit` komprimieren (JPEG,
  // ≤ 300 KB). Ein 2,8-MB-PNG als Referenz hat am 29.12.2026 den Aufruf mit
  // `terminated` abgerissen; mit einem 262-KB-JPEG lief derselbe Lauf durch.
  // Scheitert die Kompression, bleibt das vorbereitete Foto unverändert.
  let referenzDataUrl: string | null = photoDataUrl;
  if (photoDataUrl && deps.referenzVorbereiten) {
    try {
      referenzDataUrl = await deps.referenzVorbereiten(photoDataUrl);
    } catch (err) {
      console.warn('[paket] Referenzbild nicht komprimierbar:', (err as Error).message);
      referenzDataUrl = photoDataUrl;
    }
  }

  const pins: PaketPinErgebnis[] = paket.pins.map((pin) => ({
    index: pin.index,
    design: pin.design,
    designName: PIN_DESIGN_NAMES[pin.design] ?? pin.design,
    // Render-Parameter für das Neuladen (Speicherform ab 2026-12-02).
    overlay: pin.overlay,
    unterzeile: pin.unterzeile,
    titel: pin.titel,
    beschreibung: pin.beschreibung,
    keywords: pin.keywords,
    dataUrl: null,
    fehler: null,
  }));

  // ── KI-Pin-Design (Owner-Auftrag 29.12.2026) ───────────────────────────────
  // Die Bild-KI gestaltet JEDEN Pin als vollständiges Design (Szene, Licht,
  // Bokeh, Rahmen, integrierte Typografie): 3 Aufrufe, `2:3`, mit Foto MIT dem
  // ORIGINALFOTO als Referenz (ohne Foto ohne Referenz). Jedes Bild läuft durch
  // die Textprüfung (A.4): stimmt die Überschrift nicht, genau EIN
  // Wiederholungsaufruf; stimmt sie dann noch nicht, Rückfall auf den heutigen
  // Weg (Basisbild + `renderPinPng` mit Textbalken) für DIESEN Pin. Ein Bild
  // mit falschem Text geht nie hinaus. Scheitert ein Bildaufruf selbst, bricht
  // der Lauf VOR Speichern und Buchung ab (`bild_failed`, fail-closed).
  const kiBild = !photoBytes;
  const designPruefen = deps.bildTextPruefen ?? (async () => ({ ok: false, transkript: '' }));
  const markenfarben =
    deps.brandProfile && deps.brandProfile.enabled !== false
      ? {
          primaryColor: isHexColor(deps.brandProfile.primaryColor) ? deps.brandProfile.primaryColor : null,
          secondaryColor: isHexColor(deps.brandProfile.secondaryColor) ? deps.brandProfile.secondaryColor : null,
        }
      : null;
  const designBilder: (Uint8Array | null)[] = pins.map(() => null);

  const gestaltePinDesign = async (i: number): Promise<void> => {
    const pin = pins[i];
    if (!pin) return;
    // Die Überschrift je Pin ist der Overlay-Haupttext des Pakets (der kurze
    // Pin-Titel, der sonst im Textbalken steht), nie der lange SEO-Titel.
    const headline = (pin.overlay || pin.titel || '').trim();
    if (!headline) return;
    const prompt = pinDesignPrompt({
      headline,
      unterzeile: pin.unterzeile ?? null,
      produktIdee,
      stil: hintergrundStil,
      markenfarben,
      mitFoto: Boolean(photoBytes),
    });
    if (!prompt) return;
    for (let versuch = 0; versuch < 2; versuch++) {
      // Netzwerkfehler je Pin EINMAL wiederholen (29.12.2026): ein abgerissenes
      // Verbindung (`terminated`) brach sonst den ganzen Lauf ab.
      let bildUrl: string | null = null;
      let letzterFehler: unknown = null;
      for (let netzVersuch = 0; netzVersuch < 2 && bildUrl === null; netzVersuch++) {
        try {
          bildUrl = (await deps.bildErzeugen(prompt, photoBytes ? (referenzDataUrl ?? undefined) : undefined)).url;
        } catch (err) {
          letzterFehler = err;
          if (netzVersuch === 0 && istNetzwerkFehler(err)) {
            console.warn(
              '[paket] KI-Pin-Design Netzwerkfehler — ein Wiederholungsaufruf:',
              (err as Error).message,
            );
            continue;
          }
          break;
        }
      }
      if (bildUrl === null) {
        console.error('[paket] KI-Pin-Design fehlgeschlagen:', (letzterFehler as Error)?.message);
        throw new PaketError(
          'bild_failed',
          'Das Pin-Design konnte nicht erzeugt werden. Es wurde nichts gebucht.',
        );
      }
      const parsed = parseImageDataUrl(bildUrl);
      if (!parsed) {
        console.error('[paket] KI-Pin-Design war kein lesbares Bild.');
        throw new PaketError(
          'bild_failed',
          'Das Pin-Design konnte nicht erzeugt werden. Es wurde nichts gebucht.',
        );
      }
      const bytes = new Uint8Array(Buffer.from(parsed.base64, 'base64'));
      const pruefung = await designPruefen(bytes, headline);
      if (pruefung.ok) {
        designBilder[i] = bytes;
        return;
      }
      console.warn(
        `[paket] KI-Pin-Design Textprüfung fehlgeschlagen (Versuch ${versuch + 1}, Pin ${pin.index}):`,
        (pruefung.transkript || '—').slice(0, 80),
      );
    }
  };

  await Promise.all(pins.map((_, i) => gestaltePinDesign(i)));

  // ── Basisbild für den Rückfall (heutiger Weg) ──────────────────────────────
  // Originalfoto ohne Stil, sonst Szenen-Bild (mit Stil) bzw. KI-Produktbild
  // (ohne Foto) — erst bei Bedarf erzeugt, damit ein erfolgreicher Design-Lauf
  // keinen Zusatzaufruf kostet.
  let rueckfallBasis: Uint8Array | null = photoBytes && !hintergrundStil ? photoBytes : null;
  let szeneBildBytes: Uint8Array | null = null;
  let kiProduktbildBytes: Uint8Array | null = null;

  const basisBildFuerRueckfall = async (): Promise<Uint8Array | null> => {
    if (rueckfallBasis) return rueckfallBasis;
    if (photoBytes && hintergrundStil && photoDataUrl) {
      try {
        const url = (await deps.bildErzeugen(hintergrundSzenePrompt(hintergrundStil), referenzDataUrl ?? undefined)).url;
        const parsed = parseImageDataUrl(url);
        if (!parsed) return null;
        szeneBildBytes = new Uint8Array(Buffer.from(parsed.base64, 'base64'));
        rueckfallBasis = szeneBildBytes;
        return rueckfallBasis;
      } catch (err) {
        console.error('[paket] Szenen-Bild für den Rückfall fehlgeschlagen:', (err as Error).message);
        return null;
      }
    }
    if (!photoBytes) {
      const prompt = kiBildPromptFor(
        produktIdee,
        deps.brandProfile,
        paket.pins[0]?.titel ?? '',
        paket.pins[0]?.beschreibung ?? '',
      );
      if (!prompt) return null;
      try {
        const url = (await deps.bildErzeugen(prompt)).url;
        const parsed = parseImageDataUrl(url);
        if (!parsed) return null;
        kiProduktbildBytes = new Uint8Array(Buffer.from(parsed.base64, 'base64'));
        rueckfallBasis = kiProduktbildBytes;
        return rueckfallBasis;
      } catch (err) {
        console.error('[paket] KI-Produktbild für den Rückfall fehlgeschlagen:', (err as Error).message);
        return null;
      }
    }
    return null;
  };

  // Drei Pins; ein gescheiterter Pin wird benannt und bricht die anderen nicht ab.
  await deps.schriftenBereitstellen();
  for (let i = 0; i < drafts.length && i < pins.length; i++) {
    const draft = drafts[i];
    // A.3: Das KI-Bild IST der Pin (1000 × 1500) — kein Textbalken darüber.
    if (designBilder[i]) {
      try {
        const png = await pinDesignAlsPng(designBilder[i] as Uint8Array);
        pins[i].dataUrl = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
        continue;
      } catch (err) {
        console.error('[paket] KI-Pin-Design nicht als Pin ausgebbar:', (err as Error).message);
        designBilder[i] = null;
      }
    }
    // Rückfall: Basisbild + Renderer mit Textbalken (der heutige Weg).
    const basis = await basisBildFuerRueckfall();
    if (!basis) {
      pins[i].fehler = 'kein_basisbild';
      continue;
    }
    try {
      const result = await renderPinPng({
        photo: basis,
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

  // Mockup NUR mit echtem Foto — Komposition, kein KI-Bild. Die Vorlage kommt
  // aus der Produktart (Owner-Regel 2026-12-28: Mockup nur für flache
  // 2D-Designs): Poster/Kunstdruck/Karte/Spruch-Grafik → Wandrahmen, physische
  // 3D-Objekte (Tasse, Becher, Kerze, Schmuck, …) und alles Unklare → KEIN
  // Mockup (`keine_vorlage`), statt das Produkt falsch zu rahmen. Ein
  // KI-Lifestyle-Bild gibt es nicht (bezahlter Aufruf pro Lauf, eigene
  // Owner-Freigabe nötig).
  // Ohne Foto bleibt es aus (`kein_foto`); scheitert die Komposition TROTZ Foto
  // und Vorlage, ist das ein eigener Hinweis (`mockup_fehler`).
  const mockupVorlage = waehleMockupVorlage(produktIdee, paket.etsy.titel ?? null);
  const mockup =
    photoBytes && mockupVorlage ? await deps.mockupKomponieren(photoBytes, mockupVorlage) : null;

  // 7) ERST speichern (in der Hülle), DANN buchen — und nur, wenn alles fertig ist.
  const inhalt: PaketErgebnis = {
    etsy: paket.etsy,
    pins,
    mockup,
    mockupHinweis: mockup
      ? null
      : !photoBytes
        ? 'kein_foto'
        : !mockupVorlage
          ? 'keine_vorlage'
          : 'mockup_fehler',
    kiBild,
    hintergrundStil,
    hinweise: paket.hinweise,
    dauerSekunden: Math.max(0, Math.round((Date.now() - start) / 1000)),
    brandAngewendet: brandInput.applied === true,
  };
  const einheiten = await deps.buchen(inhalt, {
    // Originalfoto (oder KI-Produktbild ohne Foto) — Quelle fürs Mockup.
    produktbild: photoBytes ?? kiProduktbildBytes,
    // Szenen-Bild nur mit Stil und nur beim Rückfall — Quelle für die Pins.
    szeneBild: szeneBildBytes,
    hintergrundStil,
    // KI-Pin-Designs je Pin (null = dieser Pin fiel auf den Renderer zurück).
    pinDesignBilder: designBilder,
    brand,
    brandLine,
    logo: brandInput.applied === true ? (brandInput.logo ?? null) : null,
  });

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

    // Eine Quelle für Anzeige und Buchung: Foto + KI-Hintergrund-Stil.
    // Ohne Foto 3, mit Foto 2, mit Foto + Stil 3 (Owner-Entscheid 27.12.2026).
    const hatFoto = Boolean(data.photoDataUrl);
    const kosten = paketEinheiten(hatFoto, hatFoto && istHintergrundStil(data.hintergrundStil));

    const info = await guard.getUsageInfo(clerkId);
    const istOwner = guard.isAdminOverride(clerkId);
    // Bildpaket (Owner-Entscheid 2026-12-02): verfügbar ist Kontingent PLUS
    // gekauftes Guthaben — verrechnet wird trotzdem zuerst das Kontingent.
    // Ohne Guthaben ist der Wert identisch zu vorher (`info.remaining`).
    const verfuegbar = info.remaining + info.creditRemaining;
    if (!istOwner && verfuegbar < kosten) {
      throw new PaketError(
        'usage_limit',
        `Ein komplettes Paket kostet ${kosten} Einheiten — verfügbar sind ${verfuegbar}.`,
        ['einheiten'],
        verfuegbar,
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
    const { findeVorlage } = await import('~/lib/mockup/vorlagen');
    const { eingebetteteVorlage, mockupVorlagenVerzeichnis } = await import('~/lib/mockup/vorlagen-einbettung');
    // gpt-image-2 (medium ist der Code-Standard, `resolveImageQuality`).
    const { generateImage } = await import('~/ai/image-providers/generate');

    return runPaket(
      { produktIdee: data.produktIdee, photoDataUrl, hintergrundStil: data.hintergrundStil ?? null },
      {
        clerkId,
        brandProfile: profile,
        chat: paketChatOpenAI,
        schriftenBereitstellen: ensurePinFonts,
        // Wie `/api/mockup`: Katalog-Eintrag → eingebettete Vorlage + Verzeichnis.
        // Beides wird erst hier (im Handler) geladen, nie im Client-Bundle.
        mockupKomponieren: (foto, vorlage) => {
          const katalog = findeVorlage(vorlage);
          if (!katalog) {
            console.error('[paket] Mockup-Vorlage unbekannt:', vorlage);
            return Promise.resolve(null);
          }
          return composePaketMockup(
            foto,
            composeMockup,
            eingebetteteVorlage(katalog),
            mockupVorlagenVerzeichnis(),
            vorlage,
          );
        },
        // 2:3 = 1024 × 1536, dasselbe Hochformat wie die Pins. Mit `referenz`
        // läuft der Aufruf über `images.edit` (Produkttreue, 27.12.).
        bildErzeugen: (prompt, referenz) => generateImage(prompt, '2:3', referenz),
        // Textprüfung (A.4): Vision-Transkription der Überschrift, Textaufruf.
        bildTextPruefen: pruefePinDesignText,
        // Referenzbild VOR images.edit auf JPEG ≤ 300 KB bringen (29.12.2026).
        referenzVorbereiten: async (dataUrl) => {
          const parsed = parseImageDataUrl(dataUrl);
          if (!parsed) return dataUrl;
          return komprimiereProduktbild(
            new Uint8Array(Buffer.from(parsed.base64, 'base64')),
            PAKET_REFERENZ_MAX_BYTES,
          );
        },
        vorpruefen: async () => {
          if (istOwner) return;
          const jetzt = await guard.getUsageInfo(clerkId);
          // Kontingent + Bildpaket-Guthaben (Owner-Entscheid 2026-12-02).
          const jetztVerfuegbar = jetzt.remaining + jetzt.creditRemaining;
          if (jetztVerfuegbar < kosten) {
            throw new PaketError(
              'usage_limit',
              `Ein komplettes Paket kostet ${kosten} Einheiten — verfügbar sind ${jetztVerfuegbar}.`,
              ['einheiten'],
              jetztVerfuegbar,
            );
          }
        },
        buchen: async (paketErgebnis, quelle) => {
          // ERST speichern, DANN buchen (Grundsatz). Ein Speicherfehler wirft
          // und verhindert die Buchung: kein bezahltes Paket ohne DB-Zeile.
          try {
            const { writePaket } = await import('./paket-speicher');
            // Speicherform ab 2026-12-02: nur das (komprimierte) Produktbild und
            // die Render-Parameter — die Pin-PNGs entstehen beim Laden neu.
            // Scheitert die Kompression, bleibt `bild` null und `writePaket`
            // schreibt die Alt-Form mit Bildern inline (nichts geht verloren).
            const designRoh = quelle.pinDesignBilder ?? [];
            const hatDesign = designRoh.some(Boolean);
            const designDecktAlle = hatDesign && designRoh.length > 0 && designRoh.every(Boolean);
            let bild: string | null = null;
            if (quelle.produktbild) {
              try {
                // Mit KI-Pin-Designs zusätzlich in der Zeile: das Foto etwas
                // kleiner halten, damit drei Designs + Foto unter 1 MB bleiben.
                bild = await komprimiereProduktbild(
                  quelle.produktbild,
                  hatDesign ? PAKET_BILD_MIT_DESIGN_MAX_BYTES : PAKET_PRODUKTBILD_MAX_BYTES,
                );
              } catch (err) {
                console.warn('[paket] Produktbild nicht komprimierbar:', (err as Error).message);
              }
            }
            // Szenen-Bild nur, wenn ein Pin auf den Renderer zurückfiel und den
            // Stil braucht. Decken die KI-Designs alle drei Pins ab, wird es
            // nicht gebraucht und bleibt draußen (Zeilengröße).
            let szeneBild: string | null = null;
            if (quelle.szeneBild && !designDecktAlle) {
              try {
                szeneBild = await komprimiereProduktbild(quelle.szeneBild, PAKET_SZENENBILD_MAX_BYTES);
              } catch (err) {
                console.warn('[paket] Szenen-Bild nicht komprimierbar:', (err as Error).message);
              }
            }
            // KI-Pin-Designs (A.5): je Bild komprimiert (JPEG) in die Zeile.
            // Zielgröße aus dem Restsplatz: Foto + Szenen-Bild + Textreserve
            // zuerst, der Rest wird auf die drei Designs verteilt.
            let pinDesign: { art: 'ki' | 'renderer'; geprueft: boolean; bilder: (string | null)[] } | null =
              null;
            if (hatDesign) {
              const belegt = (bild?.length ?? 0) + (szeneBild?.length ?? 0) + PAKET_DESIGN_TEXT_RESERVE;
              const rest = Math.max(0, PAKET_ZEILE_MAX_BYTES - belegt);
              const zielBytes = Math.min(
                PAKET_PIN_DESIGN_MAX_BYTES,
                Math.max(40 * 1024, Math.floor((rest / designRoh.length) * 0.75)),
              );
              const bilder: (string | null)[] = [];
              for (const roh of designRoh) {
                if (!roh) {
                  bilder.push(null);
                  continue;
                }
                try {
                  bilder.push(await komprimiereProduktbild(roh, zielBytes));
                } catch (err) {
                  console.warn('[paket] KI-Pin-Design nicht komprimierbar:', (err as Error).message);
                  bilder.push(null);
                }
              }
              pinDesign = { art: bilder.some(Boolean) ? 'ki' : 'renderer', geprueft: true, bilder };
            }
            const zeile = await writePaket(
              sql as never,
              clerkId,
              paketErgebnis,
              (data.produktIdee ?? '').trim(),
              {
                bild,
                szeneBild,
                hintergrundStil:
                  szeneBild || pinDesign?.art === 'ki' ? (quelle.hintergrundStil ?? null) : null,
                pinDesign,
                brand: quelle.brand,
                brandLine: quelle.brandLine,
                logo: quelle.logo,
              },
            );
            if (!zeile) throw new Error('keine Zeile zurückgegeben');
            if (!zeile.kompakt) {
              console.warn('[paket] Paket in der Alt-Form gespeichert:', zeile.groesseBytes, 'B');
            }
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
          const {
            qIncrementUsageBy,
            qInsertUsageEvent,
            qReleaseUsage,
            qConsumeImageCredit,
            qReleaseImageCredit,
          } = await import('~/db/queries');
          // ── Verrechnung (Owner-Entscheid 2026-12-02) ───────────────────────
          // ERST das laufende Kontingent, DANN das gekaufte Bildpaket-Guthaben.
          // Ohne Guthaben ist der Weg identisch zu vorher (alles aus dem
          // Kontingent, sonst usage_limit).
          const ausKontingent = Math.max(0, Math.min(kosten, info.remaining));
          let gebuchtKontingent = 0;
          let neu: number | null = null;
          if (ausKontingent > 0) {
            neu = await qIncrementUsageBy(clerkId, info.period, info.limit, ausKontingent);
            if (neu != null) gebuchtKontingent = ausKontingent;
          }
          const ausGuthaben = kosten - gebuchtKontingent;
          const guthabenZeilen: number[] = [];
          if (ausGuthaben > 0) {
            for (let i = 0; i < ausGuthaben; i += 1) {
              const verbrauch = await qConsumeImageCredit(clerkId);
              if (!verbrauch) break;
              guthabenZeilen.push(verbrauch.id);
            }
            if (guthabenZeilen.length < ausGuthaben) {
              // Wettlauf: Guthaben reicht doch nicht → ALLES zurück, nichts
              // gebucht (keine halbe Abbuchung, keine Doppelabbuchung).
              for (const id of guthabenZeilen) await qReleaseImageCredit(id);
              for (let i = 0; i < gebuchtKontingent; i += 1) {
                await qReleaseUsage(clerkId, info.period);
              }
              throw new PaketError(
                'usage_limit',
                `Ein komplettes Paket kostet ${kosten} Einheiten — verfügbar sind zu wenige.`,
                ['einheiten'],
                0,
              );
            }
          }
          if (gebuchtKontingent > 0 && neu != null) {
            await qInsertUsageEvent(clerkId, {
              action: 'paket_run',
              detail: 'komplettes_paket',
              contentId: null,
              period: info.period,
              countAfter: neu,
              limit: info.limit,
            });
          }
          if (guthabenZeilen.length > 0) {
            // Als Guthaben-Verbrauch erkennbar (period 'credit'), damit im Ledger
            // nie der Eindruck entsteht, das Monatskontingent sei gezählt worden.
            await qInsertUsageEvent(clerkId, {
              action: 'paket_run',
              detail: 'komplettes_paket_guthaben',
              contentId: null,
              period: 'credit',
              countAfter: guthabenZeilen.length,
              limit: kosten,
            });
          }
          const restKontingent = Math.max(info.limit - (neu ?? info.used), 0);
          const restGuthaben = Math.max(0, info.creditRemaining - guthabenZeilen.length);
          return {
            verbraucht: kosten,
            verbleibend: restKontingent + restGuthaben,
            limit: info.limit,
          };
        },
      },
    );
  });

export const PAKET_DESIGN_ANZAHL = PAKET_DESIGNS.length;
