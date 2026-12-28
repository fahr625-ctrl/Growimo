// ─────────────────────────────────────────────────────────────────────────────
// Test: KI-Hintergrund-Stile im Paket (Owner-Entscheid 27.12.2026)
// ─────────────────────────────────────────────────────────────────────────────
// Usage (aus der Repo-Wurzel):
//   bun ki-hintergrund-stile-test.ts
//
// KEIN echter KI-Aufruf, kein Netz, keine DB, keine Buchung: Textaufruf,
// Bildaufruf, Mockup-Komposition und Buchen sind Attrappen.
//
// Belegt:
//   1. `paketEinheiten`: (false,false)=3, (true,false)=2, (true,true)=3 —
//      Anzeige-Wert = Buchungswert (dieselbe Funktion).
//   2. Mit Foto + Stil: EIN KI-Aufruf MIT dem Foto als Referenz, Prompt enthält
//      die Stil-Szene UND den Produkttreue-Baustein; die Pins entstehen aus dem
//      Szenen-Bild, das Mockup aus dem ORIGINALFOTO; gebucht 3.
//      Gegenprobe ohne Stil: kein KI-Aufruf, gebucht 2.
//   3. Fehler im KI-Hintergrund: `bild_failed`, ehrliche Meldung, nichts
//      gespeichert/gebucht.
//   4. Speicherform: Neuladen rendert die Pins aus dem Szenen-Bild und das
//      Mockup aus dem Originalfoto; eine Alt-Zeile ohne Stil lädt wie bisher.
//   5. Ungültige Stil-ID: `invalid_input`.
//
// Exit-Code 0 nur, wenn alle Checks grün.
// ─────────────────────────────────────────────────────────────────────────────
import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PAKET_DESIGNS, paketEinheiten, paketToPinDrafts, type PaketPin } from './src/lib/kampagne/paket';
import {
  PAKET_HINTERGRUND_IDS,
  PAKET_HINTERGRUND_STILE,
  hintergrundStil,
  hintergrundStilLabel,
  hintergrundSzene,
  hintergrundSzenePrompt,
  istHintergrundStil,
} from './src/lib/kampagne/paket-hintergrund';
import {
  PAKET_SZENENBILD_MAX_BYTES,
  PaketError,
  komprimiereProduktbild,
  runPaket,
  validatePaketInput,
  type PaketErgebnis,
} from './src/lib/kampagne/paket-server';
import { PAKET_SPEICHER_VERSION, readLetztesPaket, writePaket, type PaketSqlTag } from './src/lib/kampagne/paket-speicher';
import { renderPinPng } from './src/lib/kampagne/pin-render';
import { sanitizePinDrafts } from './src/lib/kampagne/pin-drafts';
import { ensurePinFonts } from './src/lib/kampagne/pin-font';
import { de } from './src/i18n/de';

const BELEG_DIR = '/home/team/shared/ki-hintergrund-stile-2026-12-27';
const checks: { name: string; ok: boolean; detail: string }[] = [];
let failures = 0;
function check(name: string, ok: boolean, detail?: string): void {
  checks.push({ name, ok, detail: detail ?? '' });
  if (ok) console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// ── Testbilder (deterministisch, ohne Netz) ─────────────────────────────────
async function testBild(variante: 'foto' | 'szene'): Promise<Uint8Array> {
  const W = 800;
  const H = 1200;
  const raw = Buffer.alloc(W * H * 3);
  let seed = variante === 'foto' ? 4711 : 99173;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      const s = rnd();
      const a = (s >> 16) & 0x3f;
      const b = (s >> 8) & 0x3f;
      const c = s & 0x3f;
      // Foto: dunkel/warm — Szene: hell/kühl (klar unterscheidbare Bytes).
      raw[i] = variante === 'foto' ? 40 + a : 170 + a;
      raw[i + 1] = variante === 'foto' ? 30 + b : 180 + b;
      raw[i + 2] = variante === 'foto' ? 20 + c : 200 + c;
    }
  }
  return new Uint8Array(await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 90 }).toBuffer());
}

const fotoBytes = await testBild('foto');
const szeneBytes = await testBild('szene');
const fotoUrl = `data:image/jpeg;base64,${Buffer.from(fotoBytes).toString('base64')}`;
const szeneUrl = `data:image/jpeg;base64,${Buffer.from(szeneBytes).toString('base64')}`;
const bytesOf = (dataUrl: string): Buffer => Buffer.from(dataUrl.split(',')[1], 'base64');

// ── 1) Einheiten ────────────────────────────────────────────────────────────
console.log('\n1) paketEinheiten — eine Quelle für Anzeige und Buchung');
check('ohne Foto → 3', paketEinheiten(false) === 3, String(paketEinheiten(false)));
check('mit Foto, ohne Stil → 2', paketEinheiten(true) === 2, String(paketEinheiten(true)));
check('mit Foto + Stil → 3', paketEinheiten(true, true) === 3, String(paketEinheiten(true, true)));
check('ohne Foto + Stil (wird ignoriert) → 3', paketEinheiten(false, true) === 3, String(paketEinheiten(false, true)));
check(
  'Stil-IDs: genau drei, deutsch/englisch beschriftet',
  PAKET_HINTERGRUND_IDS.length === 3 &&
    PAKET_HINTERGRUND_STILE.every((s) => Boolean(s.label.de) && Boolean(s.label.en) && Boolean(s.szene)),
  PAKET_HINTERGRUND_IDS.join(', '),
);
check('Label de/en', hintergrundStilLabel('natuerlicher-holztisch', 'de') === 'Natürlicher Holztisch' &&
  hintergrundStilLabel('natuerlicher-holztisch', 'en') === 'Natural wooden table');
check('unbekannte ID → kein Stil', hintergrundStil('regenbogen') === null && !istHintergrundStil('regenbogen'));

// ── Prompt-Baustein ─────────────────────────────────────────────────────────
console.log('\n1b) Stil-Prompt');
for (const stil of PAKET_HINTERGRUND_STILE) {
  const prompt = hintergrundSzenePrompt(stil.id);
  check(
    `Prompt „${stil.id}" trägt Szene + Produkttreue-Sperre`,
    prompt.includes(stil.szene) &&
      prompt.includes(de.image_studio_prompt_reference_lock) &&
      prompt.includes('kein Text'),
    `${prompt.length} Zeichen`,
  );
}
check('Studio-Baustein (ohne Sperre) enthält die Sperre NICHT', !hintergrundSzene('helles-studio').includes(de.image_studio_prompt_reference_lock));
check('unbekannter Stil → leerer Prompt (fail-closed)', hintergrundSzenePrompt('x') === '');

// ── Attrappen ───────────────────────────────────────────────────────────────
const paketJson = {
  etsy: {
    titel: 'Kunstdruck A3 Waldmotiv als Poster',
    beschreibung: 'Ein Kunstdruck A3 mit Waldmotiv auf mattem Papier, ideal für Wohnzimmer und Flur.',
    tags: [
      'kunstdruck', 'poster a3', 'handgemacht', 'waldmotiv', 'aquarell', 'wandbild',
      'wohnzimmer', 'geschenk', 'flur', 'naturmotiv', 'print', 'wandkunst', 'handarbeit',
    ],
  },
  pins: [1, 2, 3].map((n) => ({
    titel: `Kunstdruck Waldmotiv A3 – Pin ${n}`,
    beschreibung: `Kunstdruck A3 mit Waldmotiv, Pin ${n}.`,
    keywords: ['kunstdruck', 'poster', 'waldmotiv', 'handgemacht'],
    overlay: `Kunstdruck ${n}`,
    unterzeile: 'handgetöpfert',
  })),
};
const chatAttrappe = async () => JSON.stringify(paketJson);

interface Lauf {
  ergebnis?: PaketErgebnis;
  fehler?: unknown;
  bildAufrufe: { prompt: string; referenz: string | undefined }[];
  mockupFotos: Uint8Array[];
  mockupVorlagen: string[];
  gebucht: number;
  buchenAufrufe: number;
  quelle?: { produktbild: Uint8Array; szeneBild?: Uint8Array | null; hintergrundStil?: string | null };
}

async function lauf(opts: {
  mitFoto: boolean;
  stil?: string | null;
  bildFehler?: boolean;
}): Promise<Lauf> {
  const out: Lauf = { bildAufrufe: [], mockupFotos: [], mockupVorlagen: [], gebucht: 0, buchenAufrufe: 0 };
  try {
    out.ergebnis = await runPaket(
      {
        produktIdee: 'Kunstdruck A3 Waldmotiv als Poster',
        photoDataUrl: opts.mitFoto ? fotoUrl : null,
        hintergrundStil: opts.stil ?? null,
      },
      {
        clerkId: 'user_test',
        brandProfile: null,
        chat: chatAttrappe,
        vorpruefen: async () => {},
        schriftenBereitstellen: ensurePinFonts,
        mockupKomponieren: async (foto, vorlage) => {
          out.mockupFotos.push(foto);
          out.mockupVorlagen.push(vorlage);
          return { dataUrl: 'data:image/png;base64,AA==', breite: 1024, hoehe: 1024, vorlage };
        },
        bildErzeugen: async (prompt, referenz) => {
          out.bildAufrufe.push({ prompt, referenz });
          if (opts.bildFehler) throw new Error('OpenAI 500 (Attrappe)');
          // Mit Referenz = Szenen-Bild, ohne Referenz = KI-Produktbild (ohne Foto).
          return { url: referenz ? szeneUrl : szeneUrl };
        },
        buchen: async (paketErgebnis, quelle) => {
          out.buchenAufrufe++;
          out.quelle = quelle;
          const stilAktiv = Boolean(quelle.hintergrundStil);
          out.gebucht = paketEinheiten(opts.mitFoto, stilAktiv);
          return { verbraucht: out.gebucht, verbleibend: 10 - out.gebucht, limit: 10 };
        },
      },
    );
  } catch (err) {
    out.fehler = err;
  }
  return out;
}

// ── 2) Lauf mit Foto + Stil ─────────────────────────────────────────────────
console.log('\n2) Lauf mit Foto + Stil: Referenz, Szenen-Bild, Mockup, Buchung');
const mitStil = await lauf({ mitFoto: true, stil: 'warmes-zuhause' });
check('Lauf erfolgreich', !mitStil.fehler && Boolean(mitStil.ergebnis), String((mitStil.fehler as Error)?.message ?? ''));
check('genau EIN KI-Bildaufruf', mitStil.bildAufrufe.length === 1, String(mitStil.bildAufrufe.length));
check(
  'KI-Aufruf MIT dem (vorbereiteten) Foto als Referenz',
  mitStil.bildAufrufe[0]?.referenz === fotoUrl,
  mitStil.bildAufrufe[0]?.referenz ? `${bytesOf(mitStil.bildAufrufe[0].referenz!).length} B` : 'keine Referenz',
);
check(
  'Prompt = Stil-Szene + Produkttreue-Sperre',
  Boolean(mitStil.bildAufrufe[0]?.prompt.includes(hintergrundStil('warmes-zuhause')!.szene)) &&
    Boolean(mitStil.bildAufrufe[0]?.prompt.includes(de.image_studio_prompt_reference_lock)),
);
check(
  'Ergebnis trägt den Stil',
  mitStil.ergebnis?.hintergrundStil === 'warmes-zuhause',
  String(mitStil.ergebnis?.hintergrundStil),
);
check('kein kiBild-Flag (es war ein echtes Foto)', mitStil.ergebnis?.kiBild === false);
check(
  'Mockup aus dem ORIGINALFOTO (nicht aus der Szene)',
  mitStil.mockupFotos.length === 1 &&
    Buffer.compare(Buffer.from(mitStil.mockupFotos[0]), Buffer.from(fotoBytes)) === 0 &&
    Buffer.compare(Buffer.from(mitStil.mockupFotos[0]), Buffer.from(szeneBytes)) !== 0,
  `${mitStil.mockupFotos[0]?.length ?? 0} B`,
);
check('gebucht: 3 Einheiten', mitStil.gebucht === 3, String(mitStil.gebucht));
check(
  'Quelle: szeneBild getrennt vom Originalfoto',
  Boolean(mitStil.quelle?.szeneBild) &&
    Buffer.compare(Buffer.from(mitStil.quelle!.szeneBild!), Buffer.from(szeneBytes)) === 0 &&
    Buffer.compare(Buffer.from(mitStil.quelle!.produktbild), Buffer.from(fotoBytes)) === 0,
);
check(
  'alle drei Pins entstanden',
  mitStil.ergebnis?.pins.every((p) => Boolean(p.dataUrl) && p.fehler === null) === true,
  mitStil.ergebnis?.pins.map((p) => (p.dataUrl ? 'png' : String(p.fehler))).join(',') ?? '',
);

// Beweis: die Pins sind aus dem SZENEN-Bild gerendert (byte-gleich zur direkten
// Ableitung aus `szeneBytes`, verschieden von der aus dem Originalfoto).
{
  const pins = mitStil.ergebnis!.pins;
  const drafts = sanitizePinDrafts(
    paketToPinDrafts({
      etsy: mitStil.ergebnis!.etsy,
      pins: pins.map<PaketPin>((p, i) => ({
        index: p.index,
        design: (p.design as PaketPin['design']) ?? PAKET_DESIGNS[i],
        overlay: p.overlay ?? '',
        unterzeile: p.unterzeile ?? '',
        titel: p.titel,
        beschreibung: p.beschreibung,
        keywords: p.keywords,
      })),
      hinweise: [],
    }),
  );
  const render = async (photo: Uint8Array, i: number): Promise<string> => {
    const draft = drafts[i];
    const res = await renderPinPng({
      photo,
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
      brandLine: null,
      brand: null,
      logo: null,
      title: draft.headline,
      subtitle: draft.subline || null,
      panelLimit: { maxShare: 0.25, forbidProductCover: true },
    });
    return `data:image/png;base64,${res.png.toString('base64')}`;
  };
  let alleGleich = true;
  for (let i = 0; i < pins.length; i++) {
    const ausSzene = await render(szeneBytes, i);
    if (ausSzene !== pins[i].dataUrl) alleGleich = false;
  }
  check('Pins = Neurender aus dem SZENEN-Bild (byte-gleich, alle drei)', alleGleich);
  const ausFoto = await render(fotoBytes, 0);
  check('Pins sind NICHT aus dem Originalfoto gerendert', ausFoto !== pins[0].dataUrl);
}

// Gegenprobe: Foto OHNE Stil → kein KI-Aufruf, 2 Einheiten
console.log('\n2b) Gegenprobe: Foto ohne Stil');
const ohneStil = await lauf({ mitFoto: true, stil: null });
check('Lauf erfolgreich', !ohneStil.fehler && Boolean(ohneStil.ergebnis));
check('KEIN KI-Bildaufruf', ohneStil.bildAufrufe.length === 0, String(ohneStil.bildAufrufe.length));
check('gebucht: 2 Einheiten', ohneStil.gebucht === 2, String(ohneStil.gebucht));
check('kein Stil im Ergebnis', ohneStil.ergebnis?.hintergrundStil === null, String(ohneStil.ergebnis?.hintergrundStil));
check('kein szeneBild in der Quelle', !ohneStil.quelle?.szeneBild);

// Ohne Foto + Stil: Stil wird ignoriert, KI-Produktbild wie bisher (ohne Referenz)
console.log('\n2c) Ohne Foto (Stil wird ignoriert)');
const ohneFoto = await lauf({ mitFoto: false, stil: 'helles-studio' });
check('Lauf erfolgreich', !ohneFoto.fehler && Boolean(ohneFoto.ergebnis));
check('genau EIN KI-Aufruf, OHNE Referenz', ohneFoto.bildAufrufe.length === 1 && ohneFoto.bildAufrufe[0].referenz === undefined);
check('kiBild = true wie bisher', ohneFoto.ergebnis?.kiBild === true);
check('Stil nicht übernommen', ohneFoto.ergebnis?.hintergrundStil === null);
check('gebucht: 3 Einheiten', ohneFoto.gebucht === 3, String(ohneFoto.gebucht));

// ── 3) Fehler im KI-Hintergrund ─────────────────────────────────────────────
console.log('\n3) Fehler im KI-Hintergrund: nichts gespeichert, nichts gebucht');
const kaputt = await lauf({ mitFoto: true, stil: 'helles-studio', bildFehler: true });
check('PaketError bild_failed', kaputt.fehler instanceof PaketError && (kaputt.fehler as PaketError).code === 'bild_failed',
  String((kaputt.fehler as PaketError)?.code));
check(
  'ehrliche Meldung',
  (kaputt.fehler as Error)?.message === 'Der KI-Hintergrund konnte nicht erzeugt werden. Es wurde nichts gebucht.',
  (kaputt.fehler as Error)?.message ?? '',
);
check('buchen NICHT aufgerufen (nichts gespeichert/gebucht)', kaputt.buchenAufrufe === 0, String(kaputt.buchenAufrufe));
check('kein Ergebnis', kaputt.ergebnis === undefined);

// ── 5) Ungültige Stil-ID ────────────────────────────────────────────────────
console.log('\n5) Ungültige Stil-ID → invalid_input');
const fehlerListe = validatePaketInput({ produktIdee: 'Keramikbecher', photoDataUrl: fotoUrl, hintergrundStil: 'regenbogen' });
check('validatePaketInput meldet hintergrund_stil_invalid', fehlerListe.includes('hintergrund_stil_invalid'), fehlerListe.join(','));
check('gültige ID ist fehlerfrei', validatePaketInput({ produktIdee: 'Keramikbecher', photoDataUrl: fotoUrl, hintergrundStil: 'helles-studio' }).length === 0);
check('null ist erlaubt', validatePaketInput({ produktIdee: 'Keramikbecher', photoDataUrl: fotoUrl, hintergrundStil: null }).length === 0);
const ungueltig = await lauf({ mitFoto: true, stil: 'regenbogen' });
check('runPaket wirft invalid_input', ungueltig.fehler instanceof PaketError && (ungueltig.fehler as PaketError).code === 'invalid_input',
  String((ungueltig.fehler as PaketError)?.code));
check('… und bucht nichts', ungueltig.buchenAufrufe === 0 && ungueltig.bildAufrufe.length === 0);

// ── 4) Speicherform + Neuladen ──────────────────────────────────────────────
console.log('\n4) Speicherform: Neuladen mit Stil und Alt-Zeile ohne Stil');
let gespeichert: Record<string, unknown> | null = null;
const schreibSql: PaketSqlTag = async (_s, ...params) => {
  gespeichert = JSON.parse(String(params[2]));
  return [{ created_at: '2026-12-27T10:00:00.000Z' }];
};
const ergebnisMitStil = mitStil.ergebnis!;
// Wie im Handler: BEIDE Bilder vor dem Speichern komprimieren (Originalfoto
// ≤ 400 KB, Szenen-Bild ≤ 250 KB Binär) — sonst passt die Zeile nicht unter 1 MB.
const bildKompakt = await komprimiereProduktbild(fotoBytes);
const szeneKompakt = await komprimiereProduktbild(szeneBytes, PAKET_SZENENBILD_MAX_BYTES);
const schreib = await writePaket(
  schreibSql,
  'user_test',
  ergebnisMitStil,
  'Kunstdruck A3 Waldmotiv als Poster',
  {
    bild: bildKompakt,
    szeneBild: szeneKompakt,
    hintergrundStil: 'warmes-zuhause',
    brand: null,
    brandLine: null,
    logo: null,
  },
);
check('kompakte Zeile geschrieben', schreib?.kompakt === true, `${schreib?.groesseBytes ?? 0} B`);
check('Speicherversion 3', gespeichert?.v === PAKET_SPEICHER_VERSION, String(gespeichert?.v));
check('Stil + Szenen-Bild stehen in der Zeile',
  gespeichert?.hintergrundStil === 'warmes-zuhause' && typeof gespeichert?.szeneBild === 'string');
check('Zeile bleibt unter 1 MB', (schreib?.groesseBytes ?? 0) < 1_000_000, `${schreib?.groesseBytes ?? 0} B`);

function ladeSql(zeile: unknown): PaketSqlTag {
  return async () => [{ paket: JSON.stringify(zeile), created_at: '2026-12-27T10:00:00.000Z' }];
}

const geladenFotos: Uint8Array[] = [];
const geladen = await readLetztesPaket(ladeSql(gespeichert), 'user_test', {
  schriftenBereitstellen: ensurePinFonts,
  mockupKomponieren: async (foto, vorlage) => {
    geladenFotos.push(foto);
    return { dataUrl: 'data:image/png;base64,AA==', breite: 1024, hoehe: 1024, vorlage };
  },
});
check('Neuladen liefert ein Paket', Boolean(geladen?.paket));
check('Stil ist nach dem Neuladen sichtbar', geladen?.paket.hintergrundStil === 'warmes-zuhause', String(geladen?.paket.hintergrundStil));
check(
  'Neuladen: Mockup aus dem ORIGINALFOTO',
  geladenFotos.length === 1 &&
    Buffer.compare(Buffer.from(geladenFotos[0]), bytesOf(String(gespeichert!.bild))) === 0 &&
    Buffer.compare(Buffer.from(geladenFotos[0]), bytesOf(String(gespeichert!.szeneBild))) !== 0,
);
{
  const pinsGeladen = geladen!.paket.pins;
  const szeneGespeichert = new Uint8Array(bytesOf(String(gespeichert!.szeneBild)));
  const fotoGespeichert = new Uint8Array(bytesOf(String(gespeichert!.bild)));
  const drafts = sanitizePinDrafts(
    paketToPinDrafts({
      etsy: geladen!.paket.etsy,
      pins: pinsGeladen.map<PaketPin>((p, i) => ({
        index: p.index,
        design: (p.design as PaketPin['design']) ?? PAKET_DESIGNS[i],
        overlay: p.overlay ?? '',
        unterzeile: p.unterzeile ?? '',
        titel: p.titel,
        beschreibung: p.beschreibung,
        keywords: p.keywords,
      })),
      hinweise: [],
    }),
  );
  const render = async (photo: Uint8Array, i: number): Promise<string> => {
    const draft = drafts[i];
    const res = await renderPinPng({
      photo,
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
      brandLine: null,
      brand: null,
      logo: null,
      title: draft.headline,
      subtitle: draft.subline || null,
      panelLimit: { maxShare: 0.25, forbidProductCover: true },
    });
    return `data:image/png;base64,${res.png.toString('base64')}`;
  };
  const erwartetSzene = await render(szeneGespeichert, 0);
  const erwartetFoto = await render(fotoGespeichert, 0);
  check('Neuladen: Pins aus dem gespeicherten SZENEN-Bild', pinsGeladen[0]?.dataUrl === erwartetSzene);
  check('Neuladen: Pins NICHT aus dem Originalfoto', pinsGeladen[0]?.dataUrl !== erwartetFoto);
}

// Alt-Zeile ohne Stil (v:2, kompakt) lädt wie bisher: Pins + Mockup aus `bild`.
{
  const altZeile = {
    v: 2,
    etsy: gespeichert!.etsy,
    pins: gespeichert!.pins,
    // Poster-Vorlage: seit der Owner-Regel 28.12.2026 rendert nur noch ein
    // flaches 2D-Design ein Mockup (alte Tassen-Vorlagen werden ausgeblendet).
    mockup: { vorlage: 'poster-schwarz-passepartout' },
    mockupHinweis: null,
    kiBild: false,
    hinweise: [],
    dauerSekunden: 37,
    brandAngewendet: false,
    bild: fotoUrl,
    render: { brand: null, brandLine: null, logo: null },
  };
  const altFotos: Uint8Array[] = [];
  const altGeladen = await readLetztesPaket(ladeSql(altZeile), 'user_test', {
    schriftenBereitstellen: ensurePinFonts,
    mockupKomponieren: async (foto, vorlage) => {
      altFotos.push(foto);
      return { dataUrl: 'data:image/png;base64,AA==', breite: 1024, hoehe: 1024, vorlage };
    },
  });
  check('Alt-Zeile lädt', Boolean(altGeladen?.paket));
  check('Alt-Zeile: kein Stil', !altGeladen?.paket.hintergrundStil, String(altGeladen?.paket.hintergrundStil ?? 'null'));
  check(
    'Alt-Zeile: Mockup aus dem gespeicherten Foto',
    altFotos.length === 1 && Buffer.compare(Buffer.from(altFotos[0]), Buffer.from(fotoBytes)) === 0,
  );
  check(
    'Alt-Zeile: Pins entstehen weiter (aus dem Foto)',
    altGeladen?.paket.pins.every((p) => Boolean(p.dataUrl)) === true,
  );
}

// ── Beleg ───────────────────────────────────────────────────────────────────
try {
  mkdirSync(BELEG_DIR, { recursive: true });
  writeFileSync(
    `${BELEG_DIR}/beleg.json`,
    JSON.stringify(
      {
        datum: '2026-12-27',
        test: 'ki-hintergrund-stile-test.ts',
        echter_ki_aufruf: false,
        ki_attrappen: ['chat', 'bildErzeugen', 'mockupKomponieren', 'buchen', 'sql'],
        speicherversion: PAKET_SPEICHER_VERSION,
        zeile_mit_stil_bytes: schreib?.groesseBytes ?? 0,
        checks,
        failures,
        ergebnis: failures === 0 ? 'GRUEN' : 'ROT',
      },
      null,
      2,
    ),
  );
  console.log(`\nBeleg: ${BELEG_DIR}/beleg.json`);
} catch (err) {
  console.log('Beleg konnte nicht geschrieben werden:', (err as Error).message);
}

console.log(failures === 0 ? '\nALLES GRUEN' : `\n${failures} FEHLER`);
process.exit(failures === 0 ? 0 : 1);
