// ─────────────────────────────────────────────────────────────────────────────
// Foto-zu-Pin — die Anfrage selbst: prüfen, moderieren, limitieren, bauen
// ─────────────────────────────────────────────────────────────────────────────
// Reihenfolge ist Absicht und folgt dem Auftrag:
//   Name → Größe/Format → Moderation → Missbrauchsschutz → Tageslimit → Bild.
// Nichts wird verarbeitet, was nicht durch die Moderation kam, und niemand
// bekommt einen zweiten Pin: die Sperre wird VOR dem Bauen geprüft und nach dem
// Schreiben noch einmal (Wettlauf zweier gleichzeitiger Klicks). Einzige
// Ausnahme (Owner-Freigabe 2026-12-12): für die angemeldete Owner-Session
// entfällt die 7-Tage-Sperre — das Tageslimit gilt weiter für alle.
// ─────────────────────────────────────────────────────────────────────────────

import {
  FOTO_PIN_MAX_BYTES,
  FOTO_PIN_MAX_PIXEL,
  FOTO_PIN_MIN_KANTE,
  FOTO_PIN_TAGESLIMIT_DEFAULT,
  FOTO_PIN_TAGESLIMIT_ENV,
  FOTO_PIN_TTL_MS,
  FOTO_PIN_WASSERZEICHEN,
  type FotoPinFehlerCode,
} from './grenzen';
import {
  FotoPinModerationAbgelehnt,
  baueCookieWert,
  cookieAusAnfrage,
  cookieHash,
  cookieKopf,
  fotoPinVerfuegbar,
  gestaltePin,
  ipAusAnfrage,
  ipHash,
  neuesToken,
  pinProduktName,
} from './kern';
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

/** Globales Tageslimit: Env-Variable (ohne Deploy änderbar), Default 100. */
export function tagesLimit(): number {
  const roh = process.env[FOTO_PIN_TAGESLIMIT_ENV] ?? process.env.FOTO_PIN_DAILY_LIMIT;
  const zahl = Number.parseInt(String(roh ?? ''), 10);
  if (!Number.isFinite(zahl) || zahl <= 0) return FOTO_PIN_TAGESLIMIT_DEFAULT;
  return zahl;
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

/** Verkleinertes Foto für die Übergabe ins Paket (JPEG, ohne EXIF). */
async function fotoFuerSpeicherung(bytes: Uint8Array): Promise<Buffer> {
  const { default: sharp } = await import('sharp');
  return sharp(bytes)
    .rotate()
    .resize({ width: 1000, height: 1500, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
}

/**
 * Ein kompletter Gratis-Pin. Gibt bei Erfolg das JSON mit Bildadresse und
 * Token zurück; bei jedem Hindernis einen Code, den die Oberfläche in einen
 * freundlichen Satz übersetzt (nie einen Stacktrace).
 */
export async function verarbeiteFotoPin(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const name = pinProduktName(url.searchParams.get('name') ?? '');
  // Einwort-Namen sind erlaubt (z. B. „Bienenwachskerze") — leer ist keiner.
  if (name.length < 2) return fehler(400, 'name');

  if (!fotoPinVerfuegbar()) return fehler(503, 'nicht_verfuegbar');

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

  // 1) Moderation — VOR jeder Verarbeitung. Scheitert sie, gibt es keinen Pin.
  try {
    const { moderiereBild } = await import('./kern');
    await moderiereBild(bytes, geprueft.mime);
  } catch (err) {
    if (err instanceof FotoPinModerationAbgelehnt) return fehler(422, 'moderation');
    console.warn('[foto-pin] Moderation nicht möglich:', (err as Error)?.message ?? err);
    return fehler(503, 'nicht_verfuegbar');
  }

  // 2) Missbrauchsschutz + Tageslimit
  const sql = await holeSql();
  if (!sql) return fehler(503, 'server');

  const ipH = ipHash(ipAusAnfrage(request.headers));
  const vorhandenesCookie = cookieAusAnfrage(request.headers.get('cookie'));
  const cookieWert = vorhandenesCookie ?? baueCookieWert();
  const cookieH = cookieHash(cookieWert);
  const neuesCookie = vorhandenesCookie ? undefined : cookieKopf(cookieWert);

  // Owner-Ausnahme (Freigabe 2026-12-12): nur für die eine Owner-Clerk-ID und
  // nur mit gültiger Session. Ohne Session ist `ownerAusnahme` false und alles
  // läuft exakt wie vorher.
  const ownerAusnahme = istOwnerAusnahme(await leseSitzungNutzerId(request));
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

    // 3) Bild bauen (Komposition, kein KI-Bild)
    let bild: Awaited<ReturnType<typeof gestaltePin>>;
    try {
      bild = await gestaltePin(bytes, name);
    } catch (err) {
      console.warn('[foto-pin] Komposition fehlgeschlagen:', (err as Error)?.message ?? err);
      // Passt das FOTO nicht (Zuschnitt-Regel), sagt der Code das konkret —
      // sonst bliebe für den Besucher nur „Das hat gerade nicht geklappt".
      return fehler(422, kompositionsFehlerCode(err));
    }

    const foto = await fotoFuerSpeicherung(bytes);
    const token = neuesToken();
    const geschrieben = await schreibePin(sql, {
      token,
      ipHash: ipH,
      cookieHash: cookieH,
      produktName: name,
      text: bild,
      fotoMime: 'image/jpeg',
      fotoData: foto.toString('base64'),
      pinData: bild.png.toString('base64'),
      ttlMs: FOTO_PIN_TTL_MS,
    });
    if (!geschrieben) return fehler(503, 'server');

    // Wettlauf: zwei gleichzeitige Klicks können beide am Vorab-Check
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
        // Dieselbe Route, nur per GET (siehe `lieferePinBild`): eine eigene
        // Adresse /api/foto-pin/bild gibt es im Routenbaum nicht — sie lief
        // ins 404 und der Pin erschien als kaputtes Bild.
        bild: `/api/foto-pin?t=${token}`,
        headline: bild.headline,
        unterzeile: bild.unterzeile,
        design: bild.design,
        designName: bild.designName,
        breite: bild.breite,
        hoehe: bild.hoehe,
        wasserzeichen: FOTO_PIN_WASSERZEICHEN,
        textRueckfall: bild.textRueckfall,
      },
      neuesCookie,
    );
  } catch (err) {
    console.warn('[foto-pin] Anfrage fehlgeschlagen:', (err as Error)?.message ?? err);
    return fehler(503, 'server');
  }
}

/** Das fertige Pin-PNG zu einem Token (öffentlich, aber nur mit Token). */
export async function lieferePinBild(request: Request): Promise<Response> {
  const token = new URL(request.url).searchParams.get('t') ?? '';
  if (!/^[a-f0-9]{16,64}$/i.test(token)) return new Response('Not found', { status: 404 });
  const sql = await holeSql();
  if (!sql) return new Response('Not available', { status: 503 });
  try {
    const png = await liesPinBild(sql, token);
    if (!png) return new Response('Not found', { status: 404 });
    return new Response(new Uint8Array(png), {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Content-Disposition': 'inline; filename="pinterest-pin.png"',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
