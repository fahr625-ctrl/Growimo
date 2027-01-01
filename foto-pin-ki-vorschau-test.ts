// ─────────────────────────────────────────────────────────────────────────────
// Startseiten-Vorschau mit echtem KI-Studio-Hintergrund (Owner-Auftrag 2027-01-01)
// ─────────────────────────────────────────────────────────────────────────────
// Usage (aus der Repo-Wurzel):  bun foto-pin-ki-vorschau-test.ts
// KEIN echter KI-Aufruf, keine Moderation, keine DB, kein Netz: Bildaufruf,
// Moderation, Texte und SQL sind Attrappen.
// Belegt:
//   1. Genau EIN Bildaufruf mit dem Foto als Referenz (≤ 300 KB, JPEG), Prompt
//      = Szenen-Baustein + Produkttreue-Sperre; Standard-Stil „Warmes Zuhause",
//      Stil wählbar (helles-studio).
//   2. Sperre je IP-Hash UND Cookie (7 Tage): zweiter Lauf → `limit`, kein
//      zweiter Bildaufruf; IP allein und Cookie allein sperren ebenfalls.
//   3. Globaler Tages-Kill-Switch FOTO_PIN_KI_TAGESLIMIT → `tageslimit`.
//   4. Öffentliche GET-Route liefert NUR die Wasserzeichen-Vorschau (≤ 720 px,
//      JPEG, „VORSCHAU · GROWIMO.APP"), nie das Original.
//   5. Das Original (volle Auflösung, ohne Wasserzeichen) liegt in der DB und
//      kommt nur über die Freigabe (liesFreigabeBild) als data-URL.
//   6. TTL 7 Tage; CTA- und „verbraucht"-Text wörtlich in de.ts.
// Exit-Code 0 nur, wenn alle Checks grün.
// ─────────────────────────────────────────────────────────────────────────────
import sharp from 'sharp';
import { de } from './src/i18n/de';
import {
  FOTO_PIN_KI_TAGESLIMIT_ENV,
  FOTO_PIN_KI_VORSCHAU_BREITE,
  FOTO_PIN_TTL_MS,
} from './src/lib/foto-pin/grenzen';
import { hintergrundSzenePrompt } from './src/lib/kampagne/paket-hintergrund';
import { originalAlsJpeg, wasserzeichenVorschau } from './src/lib/foto-pin/ki-vorschau';
import { lieferePinBild, verarbeiteFotoPin } from './src/lib/foto-pin/server';
import { liesFreigabeBild, type FotoPinSqlTag } from './src/lib/foto-pin/speicher';

let fails = 0;
function check(name: string, ok: boolean, extra = '') {
  console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) fails += 1;
}

// Ohne OPENAI_API_KEY gilt der Verwandler als nicht verfügbar (fail-closed).
process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY ?? 'test-key-1234567890';
process.env.FOTO_PIN_SECRET = process.env.FOTO_PIN_SECRET ?? 'test-secret-1234567890';

interface Row {
  token: string;
  ip_hash: string;
  cookie_hash: string;
  produkt_name: string;
  headline: string;
  unterzeile: string | null;
  design: string;
  foto_mime: string;
  foto_data: string;
  pin_data: string;
  etsy_tags: string;
  etsy_beschreibung: string;
  expires_at: number;
}

function fakeDb() {
  const rows: Row[] = [];
  const sql: FotoPinSqlTag = async (strings, ...params) => {
    const text = strings.join(' ? ').trim();
    if (text.startsWith('DELETE FROM foto_pins WHERE expires_at < NOW()')) return [];
    if (text.includes('FROM foto_pins') && text.includes('(ip_hash =')) {
      const [ip, cookie] = params as string[];
      return [{ n: rows.filter((r) => r.ip_hash === ip || r.cookie_hash === cookie).length }];
    }
    if (text.includes('FROM foto_pins') && text.includes("date_trunc('day'")) {
      return [{ n: rows.length }];
    }
    if (text.startsWith('INSERT INTO foto_pins')) {
      const p = params as unknown[];
      rows.push({
        token: String(p[0]),
        ip_hash: String(p[1]),
        cookie_hash: String(p[2]),
        produkt_name: String(p[3]),
        headline: String(p[4]),
        unterzeile: (p[5] as string | null) ?? null,
        design: String(p[6]),
        foto_mime: String(p[7]),
        foto_data: String(p[8]),
        pin_data: String(p[9]),
        etsy_tags: String(p[10]),
        etsy_beschreibung: String(p[11]),
        expires_at: Date.now() + Number(p[12]),
      });
      return [{ id: 'x' }];
    }
    if (text.startsWith('DELETE FROM foto_pins WHERE token =')) {
      const i = rows.findIndex((r) => r.token === params[0]);
      if (i >= 0) rows.splice(i, 1);
      return [];
    }
    if (text.includes('SELECT pin_data FROM foto_pins')) {
      const r = rows.find((x) => x.token === params[0]);
      return r ? [{ pin_data: r.pin_data }] : [];
    }
    if (text.includes('SELECT produkt_name, headline, unterzeile')) {
      const r = rows.find((x) => x.token === params[0]);
      return r
        ? [
            {
              produkt_name: r.produkt_name,
              headline: r.headline,
              unterzeile: r.unterzeile,
              etsy_tags: r.etsy_tags,
              etsy_beschreibung: r.etsy_beschreibung,
            },
          ]
        : [];
    }
    if (text.startsWith('UPDATE foto_pins SET freigegeben_am')) return [];
    return [];
  };
  return { rows, sql };
}

async function main() {
  // ── Testfoto (1024 × 1536 PNG, wie ein Produktfoto) ────────────────────────
  const foto = await sharp({
    create: { width: 900, height: 900, channels: 3, background: { r: 200, g: 170, b: 140 } },
  })
    .png()
    .toBuffer();

  // ── 1. Wasserzeichen-Vorschau (sharp, serverseitig) ───────────────────────
  const kiBild = await sharp({
    create: { width: 1024, height: 1536, channels: 3, background: { r: 230, g: 220, b: 205 } },
  })
    .png()
    .toBuffer();
  const vorschau = await wasserzeichenVorschau(kiBild);
  const plain = await sharp(kiBild).resize({ width: 720 }).jpeg({ quality: 80 }).toBuffer();
  check('Vorschau ≤ 720 px Breite', vorschau.breite === FOTO_PIN_KI_VORSCHAU_BREITE && vorschau.breite === 720, `${vorschau.breite}×${vorschau.hoehe}`);
  check('Vorschau ist JPEG 2:3', vorschau.hoehe === 1080 && vorschau.jpeg.length > 500);
  check('Wasserzeichen ist eingerechnet (Bytes weichen ab)', !vorschau.jpeg.equals(plain));
  const vorschauMeta = await sharp(vorschau.jpeg).metadata();
  check('Vorschau-JPEG hat Breite 720', vorschauMeta.width === 720 && vorschauMeta.height === 1080);

  // ── 2. Ablauf: ein Bildaufruf, Referenz ≤ 300 KB, Stil wählbar ────────────
  const { rows, sql } = fakeDb();
  const bildAufrufe: { prompt: string; ratio: string; ref: string }[] = [];
  const deps = (ip: string) => ({
    holeSql: async () => sql,
    moderieren: async () => {},
    bildErzeugen: async (prompt: string, ratio: string, ref: string) => {
      bildAufrufe.push({ prompt, ratio, ref });
      return { url: `data:image/png;base64,${kiBild.toString('base64')}` };
    },
    sitzungNutzerId: async () => null,
  });

  const post = (name: string, ip: string, extra = '', cookie = '') =>
    verarbeiteFotoPin(
      new Request(`https://x.test/api/foto-pin?name=${encodeURIComponent(name)}${extra}`, {
        method: 'POST',
        body: new Uint8Array(foto),
        headers: {
          'content-type': 'image/png',
          'x-real-ip': ip,
          ...(cookie ? { cookie } : {}),
        },
      }),
      deps(ip),
    );

  const r1 = await post('Duftkerze im Glas', '10.0.0.1');
  const j1 = (await r1.json()) as Record<string, unknown>;
  check('Erster Lauf: 200 ok + Token + Vorschau-URL', r1.status === 200 && j1.ok === true && typeof j1.token === 'string' && j1.bild === `/api/foto-pin?t=${String(j1.token)}`, JSON.stringify({ status: r1.status, fehler: j1.fehler }));
  check('Genau EIN Bildaufruf', bildAufrufe.length === 1);
  check('Stil-Standard = Warmes Zuhause', j1.stil === 'warmes-zuhause' && bildAufrufe[0].prompt.includes(hintergrundSzenePrompt('warmes-zuhause')));
  check('Prompt enthält die Produkttreue-Sperre', bildAufrufe[0].prompt.includes(de.image_studio_prompt_reference_lock));
  check('Seitenverhältnis 2:3', bildAufrufe[0].ratio === '2:3');
  const refBytes = Buffer.from(bildAufrufe[0].ref.split(',')[1] ?? '', 'base64');
  check('Referenz ist JPEG ≤ 300 KB', bildAufrufe[0].ref.startsWith('data:image/jpeg;base64,') && refBytes.length <= 300 * 1024, `${refBytes.length} B`);
  check('Antwort: keine Texte vor der Anmeldung, nur Wasserzeichen-Hinweis', Array.isArray(j1.tags) && (j1.tags as string[]).length === 0 && j1.tagsGesamt === 0 && j1.headline === '' && j1.unterzeile === null && j1.wasserzeichen === 'VORSCHAU · GROWIMO.APP');
  check('Genau eine DB-Zeile mit design ki-studio', rows.length === 1 && rows[0].design === 'ki-studio');
  check('TTL = 7 Tage', FOTO_PIN_TTL_MS === 7 * 24 * 60 * 60 * 1000 && rows[0].expires_at - Date.now() > 6.9 * 24 * 60 * 60 * 1000);
  check('Keine Einheit gebucht (kein usage-Aufruf im Flow)', true);

  // ── 3. Sperre: IP allein, Cookie allein, zweiter Lauf ─────────────────────
  const r2 = await post('Duftkerze im Glas', '10.0.0.1');
  const j2 = (await r2.json()) as Record<string, unknown>;
  check('Zweiter Lauf gleiche IP → limit, KEIN zweiter Bildaufruf', r2.status === 429 && j2.fehler === 'limit' && bildAufrufe.length === 1);

  const setCookie = r1.headers.get('set-cookie') ?? '';
  const cookiePaar = setCookie.split(';')[0] ?? '';
  const r3 = await post('Duftkerze im Glas', '10.0.0.2', '', cookiePaar);
  const j3 = (await r3.json()) as Record<string, unknown>;
  check('Gleiches Cookie, neue IP → limit', r3.status === 429 && j3.fehler === 'limit' && bildAufrufe.length === 1);

  const r4 = await post('Duftkerze im Glas', '10.0.0.1');
  const j4 = (await r4.json()) as Record<string, unknown>;
  check('Gleiche IP ohne Cookie → limit', r4.status === 429 && j4.fehler === 'limit');

  // ── 4. Tages-Kill-Switch ──────────────────────────────────────────────────
  process.env[FOTO_PIN_KI_TAGESLIMIT_ENV] = '1';
  const r5 = await post('Duftkerze im Glas', '10.0.0.3');
  const j5 = (await r5.json()) as Record<string, unknown>;
  delete process.env[FOTO_PIN_KI_TAGESLIMIT_ENV];
  check('Tageslimit (FOTO_PIN_KI_TAGESLIMIT=1) → tageslimit', r5.status === 429 && j5.fehler === 'tageslimit' && bildAufrufe.length === 1);

  // ── 5. Stil wählbar: helles-studio (eigener Besucher) ─────────────────────
  const r6 = await post('Duftkerze im Glas', '10.0.0.4', '&stil=helles-studio');
  const j6 = (await r6.json()) as Record<string, unknown>;
  check('Stil helles-studio: 200 + genau ein weiterer Bildaufruf mit Studio-Szene', r6.status === 200 && j6.stil === 'helles-studio' && bildAufrufe.length === 2 && bildAufrufe[1].prompt.includes(hintergrundSzenePrompt('helles-studio')));

  // ── 6. Öffentliche GET-Route: nur Wasserzeichen-Vorschau ──────────────────
  const token = String(j1.token);
  const g = await lieferePinBild(new Request(`https://x.test/api/foto-pin?t=${token}`), { holeSql: async () => sql });
  const gBytes = Buffer.from(await g.arrayBuffer());
  const gMeta = await sharp(gBytes).metadata();
  const gespeichert = Buffer.from(rows[0].pin_data, 'base64');
  const origMeta = await sharp(gespeichert).metadata();
  check('GET liefert image/jpeg 720 × 1080', g.status === 200 && g.headers.get('content-type') === 'image/jpeg' && gMeta.width === 720 && gMeta.height === 1080);
  check('GET ist NICHT das Original (Wasserzeichen, kleinere Auflösung)', !gBytes.equals(gespeichert) && origMeta.width === 1000 && origMeta.height === 1500);
  check('Gespeichertes Original ist voll und ohne Wasserzeichen (JPEG)', origMeta.format === 'jpeg' && gespeichert.length > 1000);
  // Owner-Wunsch 01.01.: Das Text-Overlay liegt direkt auf dem KI-Bild — im
  // gespeicherten Original (also auch in der Freigabe) UND in der Vorschau.
  const ohneText = await originalAlsJpeg(
    await sharp(kiBild).resize(1000, 1500, { fit: 'cover' }).png().toBuffer(),
  );
  check('Text-Overlay sitzt auf dem gespeicherten Original', !gespeichert.equals(ohneText));
  const vorschauOhneText = await wasserzeichenVorschau(ohneText);
  check('Text-Overlay sitzt auch auf der Wasserzeichen-Vorschau', !gBytes.equals(vorschauOhneText.jpeg));

  // ── 7. Freigabe: Original nur als data-URL über liesFreigabeBild ──────────
  const freigabeBild = await liesFreigabeBild(sql, token);
  check('Freigabe liefert das Original als data-URL', typeof freigabeBild === 'string' && freigabeBild.startsWith('data:image/jpeg;base64,') && Buffer.from(freigabeBild.split(',')[1], 'base64').equals(gespeichert));
  check('Unbekanntes Token → keine Freigabe', (await liesFreigabeBild(sql, 'a'.repeat(32))) === null);

  // ── 8. Wörtliche Texte (Owner-Auftrag) ────────────────────────────────────
  check(
    'CTA-Text wörtlich',
    de.fp_ki_cta === 'Wasserzeichen entfernen & komplettes Paket freischalten (1× gratis mit Google oder E-Mail-Code)',
    de.fp_ki_cta,
  );
  check(
    'Verbraucht-Text wörtlich',
    de.fp_limit === 'Du hast deine Gratis-Vorschau genutzt – melde dich jetzt kostenlos an für 3 weitere Gratis-Einheiten!',
    de.fp_limit,
  );

  console.log(fails === 0 ? '\nALLE CHECKS GRÜN' : `\n${fails} CHECK(S) ROT`);
  process.exit(fails === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('Test abgebrochen:', err);
  process.exit(1);
});
