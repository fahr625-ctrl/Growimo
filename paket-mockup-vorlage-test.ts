// ─────────────────────────────────────────────────────────────────────────────
// Test: Paket-Mockup NUR für flache 2D-Designs (Owner-Regel 28.12.2026)
// ─────────────────────────────────────────────────────────────────────────────
// Usage (aus der Repo-Wurzel):
//   bun --env-file=.env paket-mockup-vorlage-test.ts
//
// Belegt:
//   1. Klassifikation: physische 3D-Objekte (Tasse, Becher, Kerze, Vase,
//      Ohrringe, Kette, Kissen, T-Shirt …) → 'keine', auch „Tasse mit Spruch";
//      flache 2D-Designs (Poster, Kunstdruck, Grußkarte, Postkarte,
//      Spruch-Grafik, Printable, Leinwand, Wandbild) → 'poster'; leer → 'keine'.
//   2. Vorlage: 'poster' → 'poster-schwarz-passepartout', 'keine' → null
//      (⇒ mockupHinweis 'keine_vorlage'). Die Tassen-Vorlagen bleiben im
//      Katalog für den manuellen Bereich /app/mockups.
//   3. Lauf mit Attrappen (kein KI-Aufruf, keine Buchung): Becher-Foto →
//      KEIN Mockup, Hinweis 'keine_vorlage', 3 Pins; Poster-Foto → Mockup mit
//      dem Wandrahmen.
//   4. Neuladen: alte Zeile mit `tasse-griff-rechts` → mockup null + Hinweis
//      'keine_vorlage', gespeicherte Zeile unangetastet; Zeile mit
//      `poster-schwarz-passepartout` → Mockup wie bisher; Alt-Zeile ohne
//      Vorlage → Wandrahmen (Fallback).
//
// Exit-Code 0 nur, wenn alle Checks grün.
// ─────────────────────────────────────────────────────────────────────────────
import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  PAKET_MOCKUP_VORLAGEN_3D_ALT,
  mockupVorlageFuer,
  produktartErkennen,
  waehleMockupVorlage,
} from './src/lib/kampagne/paket-mockup-vorlage';
import { findeVorlage } from './src/lib/mockup/vorlagen';
import { composeMockup } from './src/lib/mockup/compose';
import { eingebetteteVorlage, mockupVorlagenVerzeichnis } from './src/lib/mockup/vorlagen-einbettung';
import { readLetztesPaket, writePaket, type PaketSqlTag } from './src/lib/kampagne/paket-speicher';
import { runPaket, type PaketErgebnis } from './src/lib/kampagne/paket-server';
import { paketEinheiten } from './src/lib/kampagne/paket';
import { ensurePinFonts } from './src/lib/kampagne/pin-font';

const BELEG_DIR = '/home/team/shared/mockup-nur-2d-2026-12-28';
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

// ── 1) Klassifikation ───────────────────────────────────────────────────────
console.log('\n1) Produktart: 3D-Objekt → keine, flaches 2D-Design → poster');
const alsKeine: string[] = [
  'Tasse',
  'Becher',
  'Handgetöpferter Keramik-Kaffeebecher beige',
  'Personalisierte Bienenwachskerzen für Kinder',
  'Handgemachte Kerze',
  'Vase aus Steingut',
  '24k vergoldete Creolen mit Perlen',
  'Ohrringe mit Süßwasserperlen',
  'Halskette mit Anhänger',
  'Kissen mit Leopardenmuster',
  'T-Shirt mit Waldmotiv',
  'Tasse mit Spruch',
  'Becher mit Poster-Motiv',
  'Tassen-Set aus Keramik',
  'Druckverschluss-Beutel',
  'Handgemachte Seife',
  'Holz-Schneidebrett',
  'Schlüsselanhänger aus Leder',
  'Trinkflasche aus Edelstahl',
  'Handtuch mit Stickerei',
  '',
];
for (const text of alsKeine) {
  const art = produktartErkennen(text);
  check(`„${text}" → keine`, art === 'keine', `art=${art}`);
}
const alsPoster: string[] = [
  'Poster',
  'Kunstdruck A3',
  'Grußkarte',
  'Postkarte',
  'Spruch-Grafik',
  'Spruchgrafik zum Ausdrucken',
  'Printable',
  'Wunschzettel- und Adventskalender-Printables',
  'Leinwand',
  'Wandbild',
  'Wandkunst',
  'Aquarell-Druck',
  'Postkarten-Set',
  'Typografie-Poster',
  'Illustration als Print',
];
for (const text of alsPoster) {
  const art = produktartErkennen(text);
  check(`„${text}" → poster`, art === 'poster', `art=${art}`);
}
// Etsy-Titel zählt mit, die 3D-Prüfung schlägt auch dann.
check(
  'Etsy-Titel zählt mit: „Handgemachtes Unikat" + Titel „Kunstdruck A3" → poster',
  produktartErkennen('Handgemachtes Unikat', 'Kunstdruck A3') === 'poster',
);
check(
  'Etsy-Titel „Kaffeetasse mit Spruch" schlägt die Idee → keine',
  produktartErkennen('Handgemachtes Unikat', 'Kaffeetasse mit Spruch') === 'keine',
);

// ── 2) Vorlage ──────────────────────────────────────────────────────────────
console.log('\n2) Vorlage nach Produktart');
check('poster → poster-schwarz-passepartout', mockupVorlageFuer('poster') === 'poster-schwarz-passepartout');
check('keine → null (kein Mockup)', mockupVorlageFuer('keine') === null);
check(
  'Becher-Idee → keine Vorlage',
  waehleMockupVorlage('Handgetöpferter Keramik-Kaffeebecher beige') === null,
);
check('Spruch-Grafik → Wandrahmen', waehleMockupVorlage('Spruch-Grafik für die Küche') === 'poster-schwarz-passepartout');
check(
  'Tassen-Vorlagen bleiben im Katalog (manueller Bereich /app/mockups)',
  Boolean(findeVorlage('tasse-griff-rechts')) && Boolean(findeVorlage('tasse-griff-links')),
);
check(
  'alte 3D-Vorlagen sind als solche gekennzeichnet',
  PAKET_MOCKUP_VORLAGEN_3D_ALT.includes('tasse-griff-rechts') &&
    PAKET_MOCKUP_VORLAGEN_3D_ALT.includes('tasse-griff-links'),
  PAKET_MOCKUP_VORLAGEN_3D_ALT.join(', '),
);

// ── Attrappen für den Lauf (kein KI-Aufruf, keine Buchung) ──────────────────
// Rauschiges Testfoto (800×1200): eine einfarbige Fläche fällt beim Zuschnitt
// fail-closed durch („mehr als 30 % leer"), Rauschen erfüllt die Regel.
const fotoUrl = await (async () => {
  const W = 800;
  const H = 1200;
  const raw = Buffer.alloc(W * H * 3);
  let seed = 4711;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed;
  };
  for (let i = 0; i < W * H; i++) {
    const s = rnd();
    raw[i * 3] = 60 + ((s >> 16) & 0x3f);
    raw[i * 3 + 1] = 50 + ((s >> 8) & 0x3f);
    raw[i * 3 + 2] = 40 + (s & 0x3f);
  }
  const jpg = await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).jpeg().toBuffer();
  return `data:image/jpeg;base64,${jpg.toString('base64')}`;
})();

function chatAttrappe(idee: string) {
  return async () =>
    JSON.stringify({
      etsy: {
        titel: idee,
        beschreibung: 'Beschreibung des Produkts aus der Produktidee.',
        tags: Array.from({ length: 13 }, (_, i) => `tag${i + 1}`),
      },
      pins: [1, 2, 3].map((n) => ({
        titel: `${idee} – Pin ${n}`,
        beschreibung: `Beschreibung für Pin ${n}.`,
        keywords: ['produkt', 'handgemacht', 'geschenk', 'idee'],
        overlay: `Motiv ${n}`,
        unterzeile: 'handgemacht',
      })),
    });
}

async function lauf(produktIdee: string) {
  const mockupVorlagen: string[] = [];
  const ergebnis = await runPaket(
    { produktIdee, photoDataUrl: fotoUrl, hintergrundStil: null },
    {
      clerkId: 'user_test',
      brandProfile: null,
      chat: chatAttrappe(produktIdee),
      vorpruefen: async () => {},
      schriftenBereitstellen: ensurePinFonts,
      mockupKomponieren: async (_foto, vorlage) => {
        mockupVorlagen.push(vorlage);
        return { dataUrl: 'data:image/png;base64,AA==', breite: 1024, hoehe: 1024, vorlage };
      },
      bildErzeugen: async () => ({ url: fotoUrl }),
      buchen: async () => ({ verbraucht: paketEinheiten(true, false), verbleibend: 8, limit: 10 }),
    },
  );
  return { ergebnis, mockupVorlagen };
}

// ── 3) Lauf: Becher bekommt kein Mockup, Poster schon ───────────────────────
console.log('\n3) Lauf mit Foto (Attrappen): 3D-Objekt ohne Mockup, 2D-Design mit Wandrahmen');
const becher = await lauf('Handgetöpferter Keramik-Kaffeebecher beige');
check('Becher-Lauf: kein Mockup-Aufruf', becher.mockupVorlagen.length === 0, becher.mockupVorlagen.join(','));
check('Becher-Lauf: mockup = null', becher.ergebnis.mockup === null);
check(
  'Becher-Lauf: Hinweis keine_vorlage',
  becher.ergebnis.mockupHinweis === 'keine_vorlage',
  String(becher.ergebnis.mockupHinweis),
);
check(
  'Becher-Lauf: die 3 Pins sind trotzdem da',
  becher.ergebnis.pins.length === 3 && becher.ergebnis.pins.every((p) => Boolean(p.dataUrl)),
  becher.ergebnis.pins.map((p) => (p.dataUrl ? 'ok' : String(p.fehler))).join(','),
);

const poster = await lauf('Kunstdruck A3 „Wald" als Poster');
check(
  'Poster-Lauf: Mockup mit poster-schwarz-passepartout',
  poster.mockupVorlagen.length === 1 && poster.mockupVorlagen[0] === 'poster-schwarz-passepartout',
  poster.mockupVorlagen.join(','),
);
check('Poster-Lauf: Mockup vorhanden, kein Hinweis', Boolean(poster.ergebnis.mockup) && poster.ergebnis.mockupHinweis === null);

// ── 4) Neuladen ─────────────────────────────────────────────────────────────
console.log('\n4) Neuladen: alte Tassen-Zeile rendert kein Mockup mehr');
function fakeLadeSql(zeile: unknown): PaketSqlTag {
  return async () => [{ paket: JSON.stringify(zeile), created_at: '2026-12-26T09:00:00.000Z' }];
}

const basisPaket: PaketErgebnis = {
  etsy: { titel: 'T', beschreibung: 'B', tags: [] } as unknown as PaketErgebnis['etsy'],
  pins: [],
  mockup: null,
  mockupHinweis: null,
  kiBild: false,
  hinweise: [],
  dauerSekunden: 1,
  brandAngewendet: false,
};

async function schreibeUndLese(mockup: PaketErgebnis['mockup'], hinweis: PaketErgebnis['mockupHinweis']) {
  let gespeichert: unknown = null;
  const schreibSql: PaketSqlTag = async (_s, ...params) => {
    gespeichert = JSON.parse(String(params[2]));
    return [{ created_at: '2026-12-26T09:00:00.000Z' }];
  };
  await writePaket(
    schreibSql,
    'user_test',
    { ...basisPaket, mockup, mockupHinweis: hinweis },
    'Handgetöpferter Keramik-Kaffeebecher beige',
    { bild: fotoUrl, brand: null, brandLine: null, logo: null },
  );
  const aufrufe: string[] = [];
  const record = await readLetztesPaket(fakeLadeSql(gespeichert), 'user_test', {
    schriftenBereitstellen: async () => {},
    mockupKomponieren: async (_foto, vorlage) => {
      aufrufe.push(vorlage);
      return { dataUrl: 'data:image/png;base64,AA==', breite: 1024, hoehe: 1024, vorlage };
    },
  });
  return { aufrufe, record, gespeichert: gespeichert as Record<string, unknown> };
}

// 4a) Alte Tassen-Zeile → ausgeblendet
const tasseLaden = await schreibeUndLese(
  { dataUrl: 'x', breite: 1024, hoehe: 1024, vorlage: 'tasse-griff-rechts' },
  null,
);
check(
  'alte Tassen-Zeile: KEIN Mockup-Aufruf',
  tasseLaden.aufrufe.length === 0,
  tasseLaden.aufrufe.join(','),
);
check('alte Tassen-Zeile: mockup = null', tasseLaden.record?.paket.mockup === null);
check(
  'alte Tassen-Zeile: Hinweis keine_vorlage',
  tasseLaden.record?.paket.mockupHinweis === 'keine_vorlage',
  String(tasseLaden.record?.paket.mockupHinweis),
);
check(
  'gespeicherte Zeile bleibt unangetastet (vorlage tasse-griff-rechts steht noch da)',
  (tasseLaden.gespeichert.mockup as { vorlage?: string } | null)?.vorlage === 'tasse-griff-rechts',
  JSON.stringify(tasseLaden.gespeichert.mockup),
);
const linksLaden = await schreibeUndLese(
  { dataUrl: 'x', breite: 1024, hoehe: 1024, vorlage: 'tasse-griff-links' },
  null,
);
check(
  'alte Tassen-Zeile (Griff links): ebenfalls kein Mockup, Hinweis keine_vorlage',
  linksLaden.aufrufe.length === 0 && linksLaden.record?.paket.mockup === null &&
    linksLaden.record?.paket.mockupHinweis === 'keine_vorlage',
  linksLaden.aufrufe.join(','),
);

// 4b) Poster-Zeile → Mockup wie bisher
const posterLaden = await schreibeUndLese(
  { dataUrl: 'x', breite: 1024, hoehe: 1536, vorlage: 'poster-schwarz-passepartout' },
  null,
);
check(
  'Poster-Zeile: Mockup mit poster-schwarz-passepartout',
  posterLaden.aufrufe.length === 1 && posterLaden.aufrufe[0] === 'poster-schwarz-passepartout',
  posterLaden.aufrufe.join(','),
);
check(
  'Poster-Zeile: geladenes Mockup meldet vorlage = poster-schwarz-passepartout',
  posterLaden.record?.paket.mockup?.vorlage === 'poster-schwarz-passepartout' &&
    posterLaden.record?.paket.mockupHinweis === null,
  String(posterLaden.record?.paket.mockup?.vorlage),
);

// 4c) Alt-Zeile ohne gespeicherte Vorlage → Fallback (Wandrahmen)
const altLaden = await schreibeUndLese(
  { dataUrl: 'x', breite: 1024, hoehe: 1536, vorlage: null },
  null,
);
check(
  'Alt-Zeile ohne Vorlage fällt auf poster-schwarz-passepartout zurück',
  altLaden.aufrufe.length === 1 && altLaden.aufrufe[0] === 'poster-schwarz-passepartout',
  altLaden.aufrufe.join(','),
);

// 4d) keine_vorlage: kein Mockup, Hinweis bleibt
const keineLaden = await schreibeUndLese(null, 'keine_vorlage');
check('keine_vorlage rendert KEIN Mockup', keineLaden.aufrufe.length === 0, keineLaden.aufrufe.join(','));
check('keine_vorlage: kein Mockup-Objekt', keineLaden.record?.paket.mockup === null);
check(
  'keine_vorlage: Hinweis bleibt erhalten',
  keineLaden.record?.paket.mockupHinweis === 'keine_vorlage',
  String(keineLaden.record?.paket.mockupHinweis),
);

// ── 5) Die 2D-Komposition selbst (kein KI-Aufruf) ───────────────────────────
console.log('\n5) Wandrahmen-Komposition mit einem flachen Design (0 €)');
const design = await sharp({
  create: { width: 900, height: 1200, channels: 3, background: { r: 245, g: 240, b: 230 } },
})
  .png()
  .toBuffer();
const posterKatalog = findeVorlage('poster-schwarz-passepartout')!;
const posterDef = eingebetteteVorlage(posterKatalog);
check('Poster-Vorlage ist eingebettet', Boolean(posterDef));
let posterPng: Buffer | null = null;
if (posterDef) {
  try {
    const p = await composeMockup({
      vorlage: posterKatalog.id,
      vorlageDef: posterDef,
      vorlagenVerzeichnis: mockupVorlagenVerzeichnis(),
      design,
    });
    posterPng = p.png;
    const meta = await sharp(p.png).metadata();
    check('Poster-Mockup entsteht als PNG', p.png.length > 1000, `${p.png.length} B`);
    check('Maße = Poster-Vorlage', meta.width === 1024 && meta.height === 1536, `${meta.width}×${meta.height}`);
  } catch (err) {
    check('Poster-Mockup entsteht als PNG', false, (err as Error).message);
  }
}

// ── Beleg ───────────────────────────────────────────────────────────────────
try {
  mkdirSync(BELEG_DIR, { recursive: true });
  if (posterPng) writeFileSync(`${BELEG_DIR}/poster-mockup.png`, posterPng);
  writeFileSync(
    `${BELEG_DIR}/beleg.json`,
    JSON.stringify(
      {
        datum: '2026-12-28',
        regel: 'Paket-Mockup nur für flache 2D-Designs (Owner-Regel 28.12.2026)',
        test: 'paket-mockup-vorlage-test.ts',
        echter_ki_aufruf: false,
        bezahlte_bilder: 0,
        klassifikation: {
          keine: alsKeine.map((t) => ({ text: t, art: produktartErkennen(t), vorlage: waehleMockupVorlage(t) })),
          poster: alsPoster.map((t) => ({ text: t, art: produktartErkennen(t), vorlage: waehleMockupVorlage(t) })),
        },
        lauf_becher: {
          produkt_idee: 'Handgetöpferter Keramik-Kaffeebecher beige',
          mockup_aufrufe: becher.mockupVorlagen,
          mockup: becher.ergebnis.mockup,
          mockupHinweis: becher.ergebnis.mockupHinweis,
          pins_mit_bild: becher.ergebnis.pins.filter((p) => Boolean(p.dataUrl)).length,
        },
        lauf_poster: {
          produkt_idee: 'Kunstdruck A3 „Wald" als Poster',
          mockup_vorlage: poster.mockupVorlagen[0] ?? null,
          mockup_vorhanden: Boolean(poster.ergebnis.mockup),
          mockupHinweis: poster.ergebnis.mockupHinweis,
        },
        neuladen: {
          alte_tassen_zeile: {
            mockup_aufrufe: tasseLaden.aufrufe,
            mockup: tasseLaden.record?.paket.mockup ?? null,
            mockupHinweis: tasseLaden.record?.paket.mockupHinweis ?? null,
            gespeicherte_zeile_unveraendert: tasseLaden.gespeichert.mockup,
          },
          poster_zeile: {
            mockup_aufrufe: posterLaden.aufrufe,
            vorlage: posterLaden.record?.paket.mockup?.vorlage ?? null,
            mockupHinweis: posterLaden.record?.paket.mockupHinweis ?? null,
          },
          alt_zeile_ohne_vorlage: { mockup_aufrufe: altLaden.aufrufe },
        },
        poster_mockup_png: posterPng ? { datei: 'poster-mockup.png', bytes: posterPng.length } : null,
        checks,
        failures,
        ergebnis: failures === 0 ? 'GRUEN' : 'ROT',
      },
      null,
      2,
    ),
  );
  console.log(`  · Beleg: ${BELEG_DIR}/beleg.json`);
} catch (err) {
  console.log(`  · Beleg nicht schreibbar: ${(err as Error).message}`);
}

console.log(failures === 0 ? '\nALLE CHECKS GRÜN' : `\n${failures} CHECK(S) ROT`);
process.exit(failures === 0 ? 0 : 1);
