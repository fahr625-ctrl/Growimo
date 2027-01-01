// ─────────────────────────────────────────────────────────────────────────────
// Foto-zu-Pin — die Anfrage selbst: prüfen, moderieren, limitieren, KI-Bild
// ─────────────────────────────────────────────────────────────────────────────
// Owner-Auftrag 2027-01-01: Die Startseiten-Vorschau ist ein ECHTER KI-Studio-
// Hintergrund. Nach Foto-Upload (+ Produktname) erzeugt die KI EIN veredeltes
// Studio-Bild mit dem Foto als Referenz (Stil aus den drei vorhandenen Stilen,
// Standard „Warmes Zuhause"), Szenen-Baustein + Produkttreue-Sperre wie im
// Paket (`hintergrundSzenePrompt`), Referenzfoto vorher auf JPEG ≤ 300 KB.
//
// Owner-Wunsch 2027-01-01: Auf dem KI-Bild sitzt das Pin-Text-Overlay mit der
// eingegebenen Produkt-Idee/Name (Renderer aus `kampagne/pin-render.ts`, kein
// zweiter KI-Aufruf) — im gespeicherten Original, also auch in der Vorschau
// (samt Wasserzeichen) und in der Freigabe.
//
// Reihenfolge ist Absicht und folgt dem Auftrag:
//   Name → Größe/Format → Moderation → Missbrauchsschutz → Tageslimit → KI-Bild.
// Nichts wird verarbeitet, was nicht durch die Moderation kam, und niemand
// bekommt eine zweite Vorschau: die Sperre wird VOR dem Bildaufruf geprüft und
// nach dem Schreiben noch einmal (Wettlauf zweier gleichzeitiger Klicks).
// Einzige Ausnahme (Owner-Freigabe 2026-12-12): für die angemeldete Owner-
// Session entfällt die 7-Tage-Sperre — das Tageslimit gilt weiter für alle.
//
// Kein Download vor der Anmeldung: die öffentliche Route liefert nur die
// reduzierte Wasserzeichen-Vorschau (≤ 720 px, „VORSCHAU · GROWIMO.APP"); das
// Originalbild bleibt in der DB und geht ausschließlich über die Freigabe
// (Clerk-Sitzung + Token) hinaus. Es wird keine Einheit gebucht.
// ─────────────────────────────────────────────────────────────────────────────

import {
  FOTO_PIN_KI_ASPECT,
  FOTO_PIN_KI_VORSCHAU_BREITE,
  FOTO_PIN_KI_WASSERZEICHEN,
  FOTO_PIN_MAX_BYTES,
  FOTO_PIN_MAX_PIXEL,
  FOTO_PIN_MIN_KANTE,
  FOTO_PIN_RAND_TRIM_MARGE,
  FOTO_PIN_RAND_TRIM_MIN_ANTEIL,
  FOTO_PIN_RAND_TRIM_MIN_KANTE,
  FOTO_PIN_RAND_TRIM_SCHWELLE,
  FOTO_PIN_TTL_MS,
  type FotoPinFehlerCode,
} from './grenzen';
import {
  FotoPinModerationAbgelehnt,
  baueCookieWert,
  cookieAusAnfrage,
  cookieHash,
  cookieKopf,
  fotoPinVerfuegbar,
  ipAusAnfrage,
  ipHash,
  neuesToken,
  pinProduktName,
} from './kern';
import {
  kiStilAusWert,
  kiTagesLimit,
  kiVorschauPrompt,
  originalAlsJpeg,
  pinOverlayAufKiBild,
  wasserzeichenVorschau,
} from './ki-vorschau';
import {
  istOwnerAusnahme,
  liesPinBild,
  loeschePin,
  raeumeAbgelaufeneAuf,
  schreibePin,
  zaehleHeute,
  zaehleSperre,
  type FotoPinSqlTag,
} from './speicher';

/**
 * Clerk-ID der angemeldeten Sitzung — oder `null` (kein Cookie, ungültig, oder
 * die Prüfung ist nicht möglich). Geprüft wird mit derselben JWKS-Verifikation
 * wie in `usage-guard`/`api/tracking`; hier liegt die Anfrage als `Request`
 * direkt vor, deshalb wird kein h3-Kontext gebraucht. Jeder Fehler heißt
 * „keine Session" — dann gelten die normalen Sperren.
 */
async function leseSitzungNutzerId(request: Request): Promise<string | null> {
  try {
    const cookie = request.headers.get('cookie') ?? '';
    if (!cookie.includes('__session=')) return null;
    const { verifySessionSubject } = await import('../../api/tracking');
    return await verifySessionSubject(request);
  } catch {
    return null;
  }
}

/** Globaler Tages-Kill-Switch (Env `FOTO_PIN_KI_TAGESLIMIT`, Default 100). */
export function tagesLimit(): number {
  return kiTagesLimit();
}

/**
 * Austauschbare Abhängigkeiten für Prüfungen (Unit-Tests): kein echter
 * KI-Bildaufruf, keine Moderation, keine DB. Im Betrieb bleibt alles beim
 * Standard — der API-Handler ruft `verarbeiteFotoPin(request)` ohne `deps`.
 */
export interface FotoPinDeps {
  holeSql?: () => Promise<FotoPinSqlTag | null>;
  moderieren?: (bytes: Uint8Array, mime: string) => Promise<void>;
  bildErzeugen?: (prompt: string, ratio: string, referenz: string) => Promise<{ url: string }>;
  sitzungNutzerId?: (request: Request) => Promise<string | null>;
}

function jsonAntwort(
  status: number,
  inhalt: Record<string, unknown>,
  setCookie?: string,
): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  };
  if (setCookie) headers['Set-Cookie'] = setCookie;
  return new Response(JSON.stringify(inhalt), { status, headers });
}

/** Fehlerantwort: nur ein Code — den Satz wählt die Oberfläche in ihrer Sprache. */
function fehler(status: number, code: FotoPinFehlerCode): Response {
  return jsonAntwort(status, { ok: false, fehler: code });
}

/**
 * Warum die Komposition abgebrochen ist, in einen Code der API übersetzt.
 *
 * `crop_rejected` kommt aus dem Zuschnitt (`chooseProductCrop`, Regel 1/2):
 * Das FOTO passt nicht — zu viel leerer Hintergrund. Das ist kein Serverfehler,
 * sondern eine Aussage über die Aufnahme, deshalb ein eigener Code. Alles
 * andere bleibt der generische Fall.
 */
export function kompositionsFehlerCode(err: unknown): FotoPinFehlerCode {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
  return code === 'crop_rejected' ? 'foto_passt_nicht' : 'server';
}

async function holeSql(): Promise<FotoPinSqlTag | null> {
  try {
    const { initDb, dbSchemaReady } = await import('~/db/init');
    await initDb();
    if (!dbSchemaReady()) return null;
    const { getDb } = await import('~/db/index');
    return getDb() as unknown as FotoPinSqlTag;
  } catch {
    return null;
  }
}

/** Format und Maße am INHALT prüfen (nicht am Dateinamen des Browsers). */
async function pruefeBild(
  bytes: Uint8Array,
): Promise<{ mime: string } | FotoPinFehlerCode> {
  const { default: sharp } = await import('sharp');
  let meta: { format?: string; width?: number; height?: number };
  try {
    meta = await sharp(bytes).metadata();
  } catch {
    return 'datei';
  }
  const format = meta.format ?? '';
  if (!['jpeg', 'png', 'webp'].includes(format)) return 'datei';
  const breite = meta.width ?? 0;
  const hoehe = meta.height ?? 0;
  if (breite <= 0 || hoehe <= 0) return 'datei';
  if (breite < FOTO_PIN_MIN_KANTE || hoehe < FOTO_PIN_MIN_KANTE) return 'datei';
  if (breite * hoehe > FOTO_PIN_MAX_PIXEL) return 'zu_gross';
  return { mime: format === 'jpeg' ? 'image/jpeg' : `image/${format}` };
}

/**
 * Rand-Beschnitt VOR dem Zuschnitt (Owner-Freigabe 2026-12-12).
 *
 * Typische Etsy-Fotos sind freigestellt und tragen viel einfarbigen Rand. Der
 * Zuschnitt (`chooseProductCrop`) sieht das ganze Bild und lehnt solche Fotos
 * ab, obwohl das Motiv in Ordnung ist. Deshalb wird der einfarbige Rand hier
 * mit `sharp.trim` entfernt — mit einer Sicherheitsmarge, damit das Motiv nicht
 * am Bildrand klebt.
 *
 * Fail-closed in zwei Stufen:
 *   • Bleibt weniger als `FOTO_PIN_RAND_TRIM_MIN_KANTE` je Seite oder weniger
 *     als `FOTO_PIN_RAND_TRIM_MIN_ANTEIL` der Originalfläche übrig, ist der
 *     Beschnitt unbrauchbar (z. B. ein einzelner Fleck im Weiß) → Original.
 *   • Jeder Fehler (kaputtes Bild, sharp-Problem) → Original.
 * Das Original ist immer der Rückfall; es wird nichts erfunden und nichts
 * abgeschnitten, was nicht eindeutig Rand ist.
 *
 * `zugeschnitten` sagt dem Aufrufer, ob der Beschnitt wirklich gegriffen hat —
 * nur dann darf Regel 2 das Produkt selbst als „nicht leer" behandeln.
 */
export async function schneideRandAb(
  bytes: Uint8Array,
): Promise<{ foto: Uint8Array; zugeschnitten: boolean }> {
  const unveraendert = { foto: bytes, zugeschnitten: false };
  try {
    const { default: sharp } = await import('sharp');
    const meta = await sharp(bytes).metadata();
    // EXIF-Orientierung 5…8 dreht das Bild — dann sind Breite/Höhe vertauscht.
    const gedreht = (meta.orientation ?? 1) >= 5;
    const breite = (gedreht ? meta.height : meta.width) ?? 0;
    const hoehe = (gedreht ? meta.width : meta.height) ?? 0;
    if (breite <= 0 || hoehe <= 0) return unveraendert;

    const getrimmt = await sharp(bytes)
      .rotate()
      .trim({ threshold: FOTO_PIN_RAND_TRIM_SCHWELLE })
      .toBuffer({ resolveWithObject: true });
    const tw = getrimmt.info.width ?? 0;
    const th = getrimmt.info.height ?? 0;
    if (tw <= 0 || th <= 0) return unveraendert;
    // Nichts weggeschnitten (oder trim hat nicht gegriffen) → Original.
    if (tw >= breite && th >= hoehe) return unveraendert;

    // Lage des Motivs im gedrehten Original (sharp meldet negative Offsets).
    const links = Math.max(0, -(getrimmt.info.trimOffsetLeft ?? 0));
    const oben = Math.max(0, -(getrimmt.info.trimOffsetTop ?? 0));

    const marge = Math.max(12, Math.round(Math.max(tw, th) * FOTO_PIN_RAND_TRIM_MARGE));
    const x0 = Math.max(0, links - marge);
    const y0 = Math.max(0, oben - marge);
    const x1 = Math.min(breite, links + tw + marge);
    const y1 = Math.min(hoehe, oben + th + marge);
    const bw = x1 - x0;
    const bh = y1 - y0;

    if (bw < FOTO_PIN_RAND_TRIM_MIN_KANTE || bh < FOTO_PIN_RAND_TRIM_MIN_KANTE) return unveraendert;
    if ((bw * bh) / (breite * hoehe) < FOTO_PIN_RAND_TRIM_MIN_ANTEIL) return unveraendert;

    // Auf das Pin-Verhältnis (1000 × 1500) auffüllen — mit der Farbe des
    // Rands, der gerade entfernt wurde. Sonst schneidet der `cover`-Zuschnitt
    // des Renderers ein enger beschnittenes Foto wieder an den Seiten ab, und
    // „Produkt vollständig sichtbar" wäre nur noch auf dem Papier erfüllt.
    const ecke = await sharp(bytes)
      .rotate()
      .extract({ left: 0, top: 0, width: Math.min(4, breite), height: Math.min(4, hoehe) })
      .resize(1, 1)
      .raw()
      .toBuffer();
    const hintergrund = { r: ecke[0], g: ecke[1], b: ecke[2] };

    const ziel = 1000 / 1500;
    let padOben = 0;
    let padUnten = 0;
    let padLinks = 0;
    let padRechts = 0;
    if (bw / bh > ziel) {
      const zielHoehe = Math.round(bw / ziel);
      const extra = Math.max(0, zielHoehe - bh);
      padOben = Math.floor(extra / 2);
      padUnten = extra - padOben;
    } else {
      const zielBreite = Math.round(bh * ziel);
      const extra = Math.max(0, zielBreite - bw);
      padLinks = Math.floor(extra / 2);
      padRechts = extra - padLinks;
    }

    let bild = sharp(bytes).rotate().extract({ left: x0, top: y0, width: bw, height: bh });
    if (padOben || padUnten || padLinks || padRechts) {
      bild = bild.extend({
        top: padOben,
        bottom: padUnten,
        left: padLinks,
        right: padRechts,
        background: hintergrund,
      });
    }
    const zugeschnitten = await bild.png().toBuffer();
    console.info(
      `[foto-pin] Rand entfernt: ${breite}×${hoehe} → ${bw}×${bh} px ` +
        `(${Math.round((1 - (bw * bh) / (breite * hoehe)) * 100)} % Fläche), ` +
        `aufgefühlt auf ${bw + padLinks + padRechts}×${bh + padOben + padUnten} px`,
    );
    return { foto: new Uint8Array(zugeschnitten), zugeschnitten: true };
  } catch (err) {
    console.warn('[foto-pin] Rand-Beschnitt nicht möglich, Original wird benutzt:', (err as Error)?.message ?? err);
    return unveraendert;
  }
}

/**
 * Eine komplette KI-Studio-Vorschau. Gibt bei Erfolg das JSON mit der
 * Vorschau-Adresse (Wasserzeichen, ≤ 720 px) und Token zurück; bei jedem
 * Hindernis einen Code, den die Oberfläche in einen freundlichen Satz übersetzt
 * (nie einen Stacktrace).
 */
export async function verarbeiteFotoPin(
  request: Request,
  deps: FotoPinDeps = {},
): Promise<Response> {
  const url = new URL(request.url);
  const name = pinProduktName(url.searchParams.get('name') ?? '');
  // Einwort-Namen sind erlaubt (z. B. „Bienenwachskerze") — leer ist keiner.
  if (name.length < 2) return fehler(400, 'name');

  if (!fotoPinVerfuegbar()) return fehler(503, 'nicht_verfuegbar');

  // Stil: einer der drei vorhandenen Stile, sonst der Standard („Warmes Zuhause").
  const stil = kiStilAusWert(url.searchParams.get('stil'));

  const angekuendigt = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(angekuendigt) && angekuendigt > FOTO_PIN_MAX_BYTES) {
    return fehler(413, 'zu_gross');
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await request.arrayBuffer());
  } catch {
    return fehler(400, 'datei');
  }
  if (bytes.byteLength === 0) return fehler(400, 'datei');
  if (bytes.byteLength > FOTO_PIN_MAX_BYTES) return fehler(413, 'zu_gross');

  const geprueft = await pruefeBild(bytes);
  if (typeof geprueft === 'string') return fehler(geprueft === 'zu_gross' ? 413 : 422, geprueft);

  // 1) Moderation — VOR jeder Verarbeitung. Scheitert sie, gibt es kein Bild.
  const moderieren =
    deps.moderieren ??
    (async (b: Uint8Array, m: string) => {
      const { moderiereBild } = await import('./kern');
      await moderiereBild(b, m);
    });
  try {
    await moderieren(bytes, geprueft.mime);
  } catch (err) {
    if (err instanceof FotoPinModerationAbgelehnt) return fehler(422, 'moderation');
    console.warn('[foto-pin] Moderation nicht möglich:', (err as Error)?.message ?? err);
    return fehler(503, 'nicht_verfuegbar');
  }

  // 2) Missbrauchsschutz + Tageslimit
  const sql = await (deps.holeSql ?? holeSql)();
  if (!sql) return fehler(503, 'server');

  const ipH = ipHash(ipAusAnfrage(request.headers));
  const vorhandenesCookie = cookieAusAnfrage(request.headers.get('cookie'));
  const cookieWert = vorhandenesCookie ?? baueCookieWert();
  const cookieH = cookieHash(cookieWert);
  const neuesCookie = vorhandenesCookie ? undefined : cookieKopf(cookieWert);

  // Owner-Ausnahme (Freigabe 2026-12-12): nur für die eine Owner-Clerk-ID und
  // nur mit gültiger Session. Ohne Session ist `ownerAusnahme` false und alles
  // läuft exakt wie vorher.
  const ownerAusnahme = istOwnerAusnahme(await (deps.sitzungNutzerId ?? leseSitzungNutzerId)(request));
  if (ownerAusnahme) {
    console.info(
      '[foto-pin] Owner-Sitzung erkannt — 7-Tage-Sperre übersprungen (Tageslimit bleibt aktiv)',
    );
  }

  try {
    await raeumeAbgelaufeneAuf(sql);
    if (!ownerAusnahme && (await zaehleSperre(sql, ipH, cookieH)) >= 1) {
      return jsonAntwort(429, { ok: false, fehler: 'limit' }, neuesCookie);
    }
    const limit = tagesLimit();
    if ((await zaehleHeute(sql)) >= limit) {
      return jsonAntwort(429, { ok: false, fehler: 'tageslimit' }, neuesCookie);
    }

    // 3) EIN KI-Bildaufruf mit dem Foto als Referenz. Die Referenz geht vorher
    //    auf JPEG ≤ 300 KB (PAKET_REFERENZ_MAX_BYTES) — dasselbe Maß wie im
    //    Paket, ein zu großes Bild riss dort die Verbindung ab.
    const { komprimiereProduktbild, PAKET_REFERENZ_MAX_BYTES } = await import(
      '~/lib/kampagne/paket-server'
    );
    let referenz: string;
    try {
      referenz = await komprimiereProduktbild(bytes, PAKET_REFERENZ_MAX_BYTES);
    } catch (err) {
      console.warn('[foto-pin] Referenzbild nicht komprimierbar:', (err as Error)?.message ?? err);
      return fehler(422, 'datei');
    }

    const bildErzeugen =
      deps.bildErzeugen ??
      (async (prompt: string, ratio: string, ref: string) => {
        const { generateImage } = await import('~/ai/image-providers/generate');
        return generateImage(prompt, ratio, ref);
      });
    let kiUrl: string;
    try {
      kiUrl = (await bildErzeugen(kiVorschauPrompt(stil), FOTO_PIN_KI_ASPECT, referenz)).url;
    } catch (err) {
      console.warn('[foto-pin] KI-Vorschau fehlgeschlagen:', (err as Error)?.message ?? err);
      return fehler(503, 'server');
    }
    const { parseImageDataUrl } = await import('~/ai/image-providers/reference');
    const kiBild = parseImageDataUrl(kiUrl);
    if (!kiBild) {
      console.warn('[foto-pin] KI-Antwort war kein gültiges Bild');
      return fehler(503, 'server');
    }

    // ORIGINAL: volle Auflösung, KEIN Wasserzeichen — bleibt in der DB.
    // Owner-Wunsch 2027-01-01: Auf dem KI-Bild sitzt das Pin-Text-Overlay mit
    // der eingegebenen Produkt-Idee/Name (Renderer der Gratis-Box, kein
    // zweiter KI-Aufruf). Weil es im gespeicherten Original steckt, trägt es
    // auch die Wasserzeichen-Vorschau und die Freigabe. Scheitert der Renderer,
    // bleibt das KI-Bild ohne Text (fail-open).
    const mitOverlay = await pinOverlayAufKiBild(kiBild.bytes, name);
    const original = await originalAlsJpeg(mitOverlay ?? kiBild.bytes);

    // Owner-Befund 01.01.: Vor der Anmeldung entsteht NUR das eine Studio-Bild.
    // Überschrift/Unterzeile, Etsy-Tags und -Beschreibung kosten vor dem Login
    // unnötig 4–5 Minuten und kommen erst bei der Freigabe (Clerk-Sitzung +
    // Token, ohne Einheit) — dort werden sie erzeugt und in die Zeile
    // geschrieben (`loadFotoPinFreigabe` → `schreibePinTexte`).
    const token = neuesToken();
    const referenzTeile = parseImageDataUrl(referenz);
    const geschrieben = await schreibePin(sql, {
      token,
      ipHash: ipH,
      cookieHash: cookieH,
      produktName: name,
      text: { headline: '', unterzeile: null, design: 'ki-studio' },
      fotoMime: 'image/jpeg',
      // Verkleinertes Produktfoto (Referenz) — Übergabe ins Paket-Tool.
      fotoData: referenzTeile ? referenzTeile.base64 : '',
      // Originalbild ohne Wasserzeichen (volle Auflösung) — nur über die Freigabe.
      pinData: original.toString('base64'),
      etsyTags: [],
      etsyBeschreibung: '',
      ttlMs: FOTO_PIN_TTL_MS,
    });
    if (!geschrieben) return fehler(503, 'server');

    // Wettlauf: zwei gleichzeitige Klicks können beide am Vor-Check
    // vorbeikommen. Nach dem Schreiben zählt die Wahrheit — und wer zu viel
    // hat, verliert seine Zeile (also auch das Bild).
    if (!ownerAusnahme && (await zaehleSperre(sql, ipH, cookieH)) > 1) {
      await loeschePin(sql, token);
      return jsonAntwort(429, { ok: false, fehler: 'limit' }, neuesCookie);
    }
    if ((await zaehleHeute(sql)) > limit) {
      await loeschePin(sql, token);
      return jsonAntwort(429, { ok: false, fehler: 'tageslimit' }, neuesCookie);
    }

    return jsonAntwort(
      200,
      {
        ok: true,
        token,
        // Dieselbe Route, nur per GET (siehe `lieferePinBild`): die reduzierte
        // Wasserzeichen-Vorschau. Das Original gibt es nur über die Freigabe.
        bild: `/api/foto-pin?t=${token}`,
        stil,
        // Vor der Anmeldung keine Texte: Überschrift, Unterzeile, alle 13 Tags
        // und die Beschreibung kommen erst über `loadFotoPinFreigabe` (Token +
        // Clerk-Sitzung, ohne Einheit).
        headline: '',
        unterzeile: null,
        breite: FOTO_PIN_KI_VORSCHAU_BREITE,
        hoehe: Math.round((FOTO_PIN_KI_VORSCHAU_BREITE * 3) / 2),
        wasserzeichen: FOTO_PIN_KI_WASSERZEICHEN,
        tags: [],
        tagsGesamt: 0,
      },
      neuesCookie,
    );
  } catch (err) {
    console.warn('[foto-pin] Anfrage fehlgeschlagen:', (err as Error)?.message ?? err);
    return fehler(503, 'server');
  }
}

/**
 * Die öffentliche Vorschau zu einem Token: reduzierte Auflösung (≤ 720 px) mit
 * diagonalem Wasserzeichen „VORSCHAU · GROWIMO.APP", serverseitig mit sharp
 * gerechnet. Das ORIGINAL ohne Wasserzeichen wird hier NIE ausgeliefert — das
 * geht ausschließlich über die Freigabe (Clerk-Sitzung + Token).
 */
export async function lieferePinBild(
  request: Request,
  deps: Pick<FotoPinDeps, 'holeSql'> = {},
): Promise<Response> {
  const token = new URL(request.url).searchParams.get('t') ?? '';
  if (!/^[a-f0-9]{16,64}$/i.test(token)) return new Response('Not found', { status: 404 });
  const sql = await (deps.holeSql ?? holeSql)();
  if (!sql) return new Response('Not available', { status: 503 });
  try {
    const original = await liesPinBild(sql, token);
    if (!original) return new Response('Not found', { status: 404 });
    const { jpeg } = await wasserzeichenVorschau(original);
    return new Response(new Uint8Array(jpeg), {
      status: 200,
      headers: {
        'Content-Type': 'image/jpeg',
        'Content-Disposition': 'inline; filename="vorschau.jpg"',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
