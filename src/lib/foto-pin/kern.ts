// ─────────────────────────────────────────────────────────────────────────────
// Foto-zu-Pin — Server-Kern: Cookie, IP-Hash, Moderation, Text, Komposition
// ─────────────────────────────────────────────────────────────────────────────
// NUR serverseitig. Kein KI-Bild: der Pin wird aus dem hochgeladenen Foto
// KOMPONIERT (`renderPinPng`, dieselbe Logik wie in der Kampagne) — deshalb
// kostet der Lauf praktisch nichts. Der einzige bezahlte Aufruf ist die
// Moderation (Pflicht) und ein kurzer Textaufruf für die Überschrift; fällt der
// Textaufruf aus, entsteht der Pin trotzdem (Überschrift = Produktname).
// ─────────────────────────────────────────────────────────────────────────────

import { createHmac, createHash, randomUUID } from 'node:crypto';

import {
  FOTO_PIN_COOKIE,
  FOTO_PIN_HEADLINE_MAX,
  FOTO_PIN_MAX_EMPTY_SHARE,
  FOTO_PIN_NAME_MAX,
  FOTO_PIN_SPERRE_MS,
  FOTO_PIN_UNTENZEILE_MAX,
  FOTO_PIN_WASSERZEICHEN,
  kuerzeAufWort,
  normalisiereProduktName,
  produktNameWoerter,
} from './grenzen';

// ── Geheimnis für das signierte Cookie ───────────────────────────────────────

/**
 * Das Cookie wird mit HMAC-SHA256 signiert, damit ein Besucher es nicht fälschen
 * und sich damit einen zweiten Gratis-Pin holen kann. Das Geheimnis kommt aus
 * `FOTO_PIN_SECRET`; fehlt es, wird es AUS einem bereits vorhandenen
 * Server-Geheimnis abgeleitet (nie im Client, nie geloggt). Gibt es gar keins,
 * ist der Verwandler nicht verfügbar (fail-closed) — lieber kein Pin als ein
 * Schutz, den man umgehen kann.
 */
function cookieGeheimnis(): string | null {
  const eigen = process.env.FOTO_PIN_SECRET;
  if (eigen && eigen.length >= 16) return eigen;
  for (const name of ['CLERK_SECRET_KEY', 'OPENAI_API_KEY', 'STRIPE_SECRET_KEY']) {
    const wert = process.env[name];
    if (wert && wert.length >= 16) {
      return createHash('sha256').update(`foto-pin:${name}:${wert}`).digest('hex');
    }
  }
  return null;
}

/** Ist der Verwandler überhaupt konfiguriert? (Moderation braucht OpenAI.) */
export function fotoPinVerfuegbar(): boolean {
  return Boolean(process.env.OPENAI_API_KEY) && cookieGeheimnis() !== null;
}

function signiere(wert: string): string {
  const secret = cookieGeheimnis();
  if (!secret) throw new Error('foto_pin_secret_missing');
  return createHmac('sha256', secret).update(wert).digest('base64url');
}

/**
 * Signierter Cookie-Wert `v1.<ausgestellt>.<signatur>`. Der Zeitstempel wird
 * mitgeschickt und mitgeprüft — so bleibt das Cookie ohne Server-Zustand
 * prüfbar, und ein manipulierter Wert fällt auf.
 */
export function baueCookieWert(jetzt = Date.now()): string {
  const basis = `v1.${String(jetzt)}`;
  return `${basis}.${signiere(basis)}`;
}

/** Prüft die Signatur; gibt den Cookie-Wert zurück, wenn er unverfälscht ist. */
export function pruefeCookieWert(wert: string | null | undefined): string | null {
  if (!wert) return null;
  const teile = wert.split('.');
  if (teile.length !== 3 || teile[0] !== 'v1') return null;
  const basis = `${teile[0]}.${teile[1]}`;
  let erwartet: string;
  try {
    erwartet = signiere(basis);
  } catch {
    return null;
  }
  if (erwartet.length !== teile[2].length) return null;
  // Zeitkonstanter Vergleich genügt hier: gleiche Länge, XOR-Verknüpfung.
  let diff = 0;
  for (let i = 0; i < erwartet.length; i++) diff |= erwartet.charCodeAt(i) ^ teile[2].charCodeAt(i);
  if (diff !== 0) return null;
  const ausgestellt = Number(teile[1]);
  if (!Number.isFinite(ausgestellt) || ausgestellt <= 0) return null;
  return wert;
}

/** Cookie-Kopfzeile für die Antwort (HttpOnly, 1 Jahr — die Sperre zählt 7 Tage). */
export function cookieKopf(wert: string): string {
  const maxAge = Math.floor((365 * 24 * 60 * 60));
  return `${FOTO_PIN_COOKIE}=${wert}; Path=/; Max-Age=${String(maxAge)}; HttpOnly; Secure; SameSite=Lax`;
}

/** Der Cookie-Wert aus der Anfrage (unverfälscht) oder null. */
export function cookieAusAnfrage(cookieKopfzeile: string | null): string | null {
  if (!cookieKopfzeile) return null;
  for (const teil of cookieKopfzeile.split(';')) {
    const [name, ...rest] = teil.trim().split('=');
    if (name === FOTO_PIN_COOKIE) return pruefeCookieWert(rest.join('='));
  }
  return null;
}

// ── IP und Hashes (nie im Klartext gespeichert) ──────────────────────────────

/**
 * Absender-Adresse aus den Proxy-Kopfzeilen. WICHTIG: `x-forwarded-for` ist eine
 * Liste, an die JEDER Absender vorne etwas anhängen kann — der ERSTE Eintrag ist
 * damit fälschbar (und würde die 7-Tage-Sperre aushebeln). Genommen wird deshalb
 * zuerst `x-real-ip` (setzt der Proxy selbst) und sonst der LETZTE Eintrag der
 * Kette, also die Adresse, die der nächste Proxy gesehen hat.
 */
export function ipAusAnfrage(headers: Headers): string {
  const real = headers.get('x-real-ip') ?? headers.get('cf-connecting-ip');
  if (real && real.trim()) return real.trim();
  const xff = headers.get('x-forwarded-for');
  if (xff) {
    const teile = xff.split(',').map((t) => t.trim()).filter(Boolean);
    const letzte = teile[teile.length - 1];
    if (letzte) return letzte;
  }
  return 'unbekannt';
}

function salz(): string {
  const secret = cookieGeheimnis() ?? 'ohne-geheimnis';
  return createHash('sha256').update(`foto-pin-salz:${secret}`).digest('hex');
}

/** SHA-256 über IP + Salt — die IP verlässt den Server nie im Klartext. */
export function ipHash(ip: string): string {
  return createHash('sha256').update(`${salz()}:ip:${ip}`).digest('hex');
}

/** SHA-256 über den Cookie-Wert — auch das Cookie steht nur gehasht in der DB. */
export function cookieHash(cookieWert: string): string {
  return createHash('sha256').update(`${salz()}:cookie:${cookieWert}`).digest('hex');
}

/** Zufälliges, nicht erratbares Token für Bild-Abruf und Paket-Übergabe. */
export function neuesToken(): string {
  return randomUUID().replace(/-/g, '');
}

// ── Moderation (OpenAI omni-moderation) ──────────────────────────────────────

export class FotoPinModerationAbgelehnt extends Error {
  constructor() {
    super('moderation_abgelehnt');
    this.name = 'FotoPinModerationAbgelehnt';
  }
}

export class FotoPinModerationFehler extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FotoPinModerationFehler';
  }
}

/** Höchstens dieses Bild geht an die Moderation (sie ist kein Renderer). */
const MODERATION_MAX_KANTE = 1024;

/**
 * Jedes Upload-Bild läuft VOR der Verarbeitung durch `omni-moderation`.
 * Abgelehnt wird still (der Aufrufer zeigt einen freundlichen Satz, keinen
 * Grund). Scheitert der Aufruf selbst, gibt es ebenfalls keinen Pin — der
 * Schutz darf nicht „ausfallen und durchlassen".
 */
export async function moderiereBild(bytes: Uint8Array, mime: string): Promise<void> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new FotoPinModerationFehler('kein_api_key');

  // Verkleinert mitschicken: die Moderation urteilt über den Bildinhalt, nicht
  // über die Auflösung — und ein 8-MB-Body muss nicht durch die API.
  let klein = Buffer.from(bytes);
  let kleinMime = mime;
  try {
    const { default: sharp } = await import('sharp');
    klein = await sharp(bytes)
      .rotate()
      .resize({ width: MODERATION_MAX_KANTE, height: MODERATION_MAX_KANTE, fit: 'inside' })
      .jpeg({ quality: 82 })
      .toBuffer();
    kleinMime = 'image/jpeg';
  } catch {
    // Nicht skalierbar ⇒ Original prüfen (nichts wird ungeprüft durchgelassen).
  }

  const antwort = await fetch('https://api.openai.com/v1/moderations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: 'omni-moderation-latest',
      input: [
        {
          type: 'image_url',
          image_url: { url: `data:${kleinMime};base64,${klein.toString('base64')}` },
        },
      ],
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!antwort.ok) {
    throw new FotoPinModerationFehler(`moderation_http_${String(antwort.status)}`);
  }
  const daten = (await antwort.json()) as { results?: { flagged?: boolean }[] };
  const ergebnis = daten.results?.[0];
  if (!ergebnis || typeof ergebnis.flagged !== 'boolean') {
    throw new FotoPinModerationFehler('moderation_unlesbar');
  }
  if (ergebnis.flagged) throw new FotoPinModerationAbgelehnt();
}

// ── Text-Overlay (günstigstes Textmodell, Fallback = Produktname) ────────────

export interface FotoPinText {
  headline: string;
  unterzeile: string | null;
  /** true = der Textaufruf ist ausgefallen, die Überschrift ist der Produktname. */
  rueckfall: boolean;
}

/** Günstigstes verfügbares Textmodell; per Env tauschbar, ohne Deploy-Zwang. */
export const FOTO_PIN_TEXT_MODELL = process.env.FOTO_PIN_TEXT_MODELL ?? 'gpt-4o-mini';

const TEXT_SYSTEM = `Du schreibst die Textfläche eines Pinterest-Pins (Format 1000 x 1500 px) für ein kleines Handarbeits- oder Handwerksprodukt. Der Pin soll im Feed auffallen und zum Klick verleiten.
Antworte AUSSCHLIESSLICH mit JSON in dieser Form: {"headline": "...", "unterzeile": "..."}
Regeln:
- Sprache: Deutsch, mit korrekten Umlauten und ß.
- headline: 3 bis 5 Wörter, höchstens 48 Zeichen, klickstark und emotional — sie weckt im Feed ein Gefühl oder eine Erwartung und macht neugierig auf den Klick. Keine Anführungszeichen, kein Punkt am Ende, keine Frage, kein Ausrufezeichen.
- Die headline wiederholt den Produktnamen NICHT und enthält ihn auch nicht wörtlich. Formuliere stattdessen Nutzen, Gefühl oder Anlass (z. B. „Für stimmungsvolle Abende", „Das Geschenk mit Gefühl").
- unterzeile: 2 bis 5 Wörter, höchstens 48 Zeichen, ruhig und konkret, kein Ausrufezeichen. Wenn dir nichts Substanzielles einfällt: leerer String.
- Erfinde NICHTS über Material, Herstellung, Herkunft, Maße, Preise oder Zahlen. Nur Wörter, die aus dem genannten Produktnamen ableitbar sind.
- Keine Emojis, keine Hashtags, keine Markennamen.`;

function saeubereTextzeile(raw: unknown, max: number): string {
  const text = typeof raw === 'string' ? raw : '';
  return kuerzeAufWort(
    text
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/[\\"'„“”‚‘’*#]/g, ' ')
      .replace(/[!?]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/[.,;:\-–—]+$/g, '')
      .trim(),
    max,
  );
}

/**
 * Warum der Textaufruf ausgefallen ist — in die Serverlogs, damit ein stiller
 * Rückfall auf den Produktnamen nie wieder unerklärt bleibt. Ohne Geheimnisse:
 * nur Grund, Status und ein gekürzter Ausschnitt der Fehlerantwort.
 */
function meldeTextAusfall(grund: string, detail?: unknown): void {
  const zusatz =
    typeof detail === 'string'
      ? detail.replace(/\s+/g, ' ').slice(0, 240)
      : detail === undefined
        ? ''
        : String(detail);
  console.warn(`[foto-pin] Textaufruf fehlgeschlagen (${grund}) — Rückfall auf Produktname`, zusatz);
}

/**
 * Überschrift + Unterzeile erzeugen. Jeder Ausfall (kein Schlüssel, Netzfehler,
 * Timeout, unlesbares JSON, leerer Text) führt zum Rückfall auf den
 * Produktnamen — der Besucher sieht NIE eine leere Fläche. Jeder dieser Wege
 * wird geloggt (`meldeTextAusfall`), damit der Grund nachvollziehbar ist.
 */
export async function erzeugePinText(produktName: string): Promise<FotoPinText> {
  const rueckfall: FotoPinText = {
    headline: kuerzeAufWort(produktName, FOTO_PIN_HEADLINE_MAX),
    unterzeile: null,
    rueckfall: true,
  };
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    meldeTextAusfall('kein_api_key');
    return rueckfall;
  }
  if (!produktName) {
    meldeTextAusfall('kein_produktname');
    return rueckfall;
  }

  try {
    const antwort = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: FOTO_PIN_TEXT_MODELL,
        temperature: 0.4,
        max_tokens: 120,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: TEXT_SYSTEM },
          { role: 'user', content: `Produktname: ${produktName}` },
        ],
      }),
      // Kurz halten: der Besucher soll in Sekunden ein Bild sehen, nicht warten.
      signal: AbortSignal.timeout(6_000),
    });
    if (!antwort.ok) {
      let koerper = '';
      try {
        koerper = await antwort.text();
      } catch {
        /* Körper nicht lesbar — der Status genügt */
      }
      meldeTextAusfall(`http_${String(antwort.status)}`, koerper);
      return rueckfall;
    }
    const daten = (await antwort.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const roh = daten.choices?.[0]?.message?.content;
    if (typeof roh !== 'string' || !roh.trim()) {
      meldeTextAusfall('leere_antwort');
      return rueckfall;
    }
    let geparst: { headline?: unknown; unterzeile?: unknown };
    try {
      geparst = JSON.parse(roh) as { headline?: unknown; unterzeile?: unknown };
    } catch {
      meldeTextAusfall('json_unlesbar', roh);
      return rueckfall;
    }
    const headline = saeubereTextzeile(geparst.headline, FOTO_PIN_HEADLINE_MAX);
    if (!headline) {
      meldeTextAusfall('headline_leer', roh);
      return rueckfall;
    }
    const unterzeile = saeubereTextzeile(geparst.unterzeile, FOTO_PIN_UNTENZEILE_MAX);
    return { headline, unterzeile: unterzeile || null, rueckfall: false };
  } catch (err) {
    const fehler = err as { name?: string; message?: string };
    meldeTextAusfall(
      fehler?.name === 'TimeoutError' ? 'timeout' : 'aufruf',
      fehler?.message ?? err,
    );
    return rueckfall;
  }
}

// ── Komposition: Foto + Design + Text + Wasserzeichen ────────────────────────

export interface FotoPinBild {
  png: Buffer;
  headline: string;
  unterzeile: string | null;
  design: string;
  designName: string;
  breite: number;
  hoehe: number;
  textRueckfall: boolean;
}

/**
 * Design wählen: aus dem Produktnamen abgeleitet, damit dasselbe Produkt immer
 * gleich aussieht (kein Zufall, der zwei Läufe unvergleichbar macht).
 */
export function waehleDesign(name: string, designs: string[]): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return designs[h % designs.length];
}

/** Textfehler des Renderers, bei denen ein zweiter Versuch mit dem Namen sinnvoll ist. */
const TEXT_FEHLER = new Set(['text_overflow', 'text_truncated', 'text_escaped', 'text_too_long']);

/**
 * Setzt das dezente Wasserzeichen an den unteren Rand. Klein, halbtransparent,
 * mit einer weichen dunklen Fläche darunter, damit es auch auf hellen Fotos
 * lesbar bleibt — ohne das Bild zu dominieren.
 */
async function mitWasserzeichen(png: Buffer, breite: number, hoehe: number): Promise<Buffer> {
  const { default: sharp } = await import('sharp');
  const { PIN_FONT_FAMILY } = await import('~/lib/kampagne/pin-font');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1500" viewBox="0 0 1000 1500">
  <rect x="392" y="1416" width="216" height="46" rx="23" fill="#000000" fill-opacity="0.26"/>
  <text x="500" y="1447" text-anchor="middle" font-family="${PIN_FONT_FAMILY}" font-size="23" letter-spacing="1.4" fill="#ffffff" fill-opacity="0.78">${FOTO_PIN_WASSERZEICHEN}</text>
</svg>`;
  return sharp(png)
    .resize(breite, hoehe, { fit: 'fill' })
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * Zuschnitt-Vorgaben der Gratis-Box. `maxEmptyShare` ist immer 45 % (Owner-
 * Freigabe 2026-12-12); `emptyIgnoresProduct` gilt nur, wenn der Rand-Beschnitt
 * in `server.ts` tatsächlich gegriffen hat — sonst misst Regel 2 wie bisher das
 * ganze Bild (fail-closed: ein leeres Foto fällt weiter durch).
 */
export interface GestaltePinOptionen {
  maxEmptyShare?: number;
  emptyIgnoresProduct?: boolean;
}

/**
 * Baut den fertigen Pin: Foto (EXIF entfernt) + eines der fünf Designs + Text +
 * Wasserzeichen. Ist der Text zu lang für die Fläche, wird EINMAL mit dem
 * Produktnamen als Überschrift nachgerendert; erst danach gibt es keinen Pin.
 */
export async function gestaltePin(
  foto: Uint8Array,
  produktName: string,
  optionen: GestaltePinOptionen = {},
): Promise<FotoPinBild> {
  const [{ ensurePinFonts }, pinRender] = await Promise.all([
    import('~/lib/kampagne/pin-font'),
    import('~/lib/kampagne/pin-render'),
  ]);
  // Schrift bereitstellen, BEVOR librsvg das erste Zeichen zeichnet.
  await ensurePinFonts();

  const { default: sharp } = await import('sharp');
  // EXIF entfernen (Standort!): neu kodieren ohne `withMetadata()` verwirft
  // sämtliche Metadaten — Orientierung wird vorher angewendet.
  const fotoOhneExif = await sharp(foto).rotate().jpeg({ quality: 92 }).toBuffer();

  const design = waehleDesign(produktName, pinRender.PIN_DESIGN_IDS);
  const layout = design as (typeof pinRender.PIN_DESIGN_IDS)[number];
  const vorgaben = pinRender.designDefaults(layout);
  // Lesbarkeit im Smartphone-Feed: die Unterzeile wird in ALLEN Designs rund
  // ein Drittel größer gesetzt (Owner-Entscheid 2026-12-03 nach echtem Test —
  // der Testpin war Design „Galerie", also ein heller Kasten; gemeint war die
  // Lesbarkeit des Kastens insgesamt, nicht nur der dunklen Varianten).
  const subtitleScale = 1.35;
  const text = await erzeugePinText(produktName);

  const versuche: { headline: string; unterzeile: string | null }[] = [
    { headline: text.headline, unterzeile: text.unterzeile },
  ];
  const rueckfallHeadline = kuerzeAufWort(produktName, FOTO_PIN_HEADLINE_MAX);
  if (text.headline !== rueckfallHeadline || text.unterzeile) {
    versuche.push({ headline: rueckfallHeadline, unterzeile: null });
  }

  let letzterFehler: unknown = null;
  for (const versuch of versuche) {
    try {
      const ergebnis = await pinRender.renderPinPng({
        photo: fotoOhneExif,
        layout,
        overlay: {
          textColor: vorgaben.textColor,
          panelColor: vorgaben.panelColor,
          accentColor: vorgaben.accentColor,
          align: vorgaben.align,
        },
        title: versuch.headline,
        subtitle: versuch.unterzeile,
        subtitleScale,
        // Nur die Gratis-Box: 45 % statt 30 % leere Fläche (Owner-Freigabe
        // 2026-12-12). Paket-Pins rufen den Renderer ohne diesen Wert auf.
        maxEmptyShare: optionen.maxEmptyShare ?? FOTO_PIN_MAX_EMPTY_SHARE,
        emptyIgnoresProduct: optionen.emptyIgnoresProduct === true,
      });
      const png = await mitWasserzeichen(ergebnis.png, ergebnis.width, ergebnis.height);
      return {
        png,
        headline: versuch.headline,
        unterzeile: versuch.unterzeile,
        design,
        designName: pinRender.PIN_DESIGN_NAMES[design] ?? design,
        breite: ergebnis.width,
        hoehe: ergebnis.height,
        // Nur ein ECHTER Ausfall des Textaufrufs zählt als Rückfall. Dass die
        // Überschrift (zufällig) dem Produktnamen gleicht, ist keiner.
        textRueckfall: text.rueckfall,
      };
    } catch (err) {
      letzterFehler = err;
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
      if (!TEXT_FEHLER.has(code)) break;
    }
  }
  throw letzterFehler instanceof Error
    ? letzterFehler
    : new Error('pin_komposition_fehlgeschlagen');
}

/** Geprüfter Produktname für den Pin (nie leer). */
export function pinProduktName(raw: unknown): string {
  const name = produktNameWoerter(normalisiereProduktName(raw));
  return kuerzeAufWort(name, FOTO_PIN_NAME_MAX);
}

export { FOTO_PIN_SPERRE_MS };
