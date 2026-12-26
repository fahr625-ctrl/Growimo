// ─────────────────────────────────────────────────────────────────────────────
// Test: Paket-Mockup wählt die Vorlage nach Produktart (Owner-Auftrag 26.12.2026)
// ─────────────────────────────────────────────────────────────────────────────
// Usage (aus der Repo-Wurzel, mit Prod-Lesezugriff für das gespeicherte Foto):
//   bun --env-file=.env paket-mockup-vorlage-test.ts
//
// Belegt:
//   1. Klassifikation der vier Owner-Beispielsätze: Tasse / keine / Poster / keine
//      (+ Wortgrenzen-Gegenproben: „Druckverschluss" ist kein Druck, „Tassen-Set"
//      schon eine Tasse, „Kunstdruck" ein Druck).
//   2. Vorlage: Tasse → 'tasse-griff-rechts', Poster → 'poster-schwarz-passepartout',
//      sonst null (⇒ mockupHinweis 'keine_vorlage').
//   3. Lokaler Lauf mit dem GESPEICHERTEN Foto aus `paket_runs`
//      („Handgetöpferter Keramik-Kaffeebecher beige", 25.12. 21:30:54 UTC):
//      die Komposition entsteht mit der TASSEN-Vorlage (PNG 1024×1024) und ist
//      nicht das Wandrahmen-Bild. Kein KI-Aufruf, keine Einheit.
//   4. Neuladen: gespeicherte Vorlage gilt (`tasse-griff-rechts`), Alt-Zeile ohne
//      Vorlage fällt auf den Wandrahmen zurück, `mockup: null` + `keine_vorlage`
//      rendert kein Mockup und behält den Hinweis.
//
// Exit-Code 0 nur, wenn alle Checks grün.
// ─────────────────────────────────────────────────────────────────────────────
import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  mockupVorlageFuer,
  produktartErkennen,
  waehleMockupVorlage,
} from './src/lib/kampagne/paket-mockup-vorlage';
import { findeVorlage } from './src/lib/mockup/vorlagen';
import { composeMockup } from './src/lib/mockup/compose';
import { eingebetteteVorlage, mockupVorlagenVerzeichnis } from './src/lib/mockup/vorlagen-einbettung';
import { readLetztesPaket, writePaket, type PaketSqlTag } from './src/lib/kampagne/paket-speicher';
import type { PaketErgebnis } from './src/lib/kampagne/paket-server';

let failures = 0;
function check(name: string, ok: boolean, detail?: string): void {
  if (ok) {
    console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const BELEG_DIR = '/home/team/shared/paket-mockup-vorlage-2026-12-26';

// ── 1) Klassifikation ───────────────────────────────────────────────────────
console.log('\n1) Produktart aus der Produkt-Idee');
const beispiele: { text: string; erwartet: string }[] = [
  { text: 'Handgetöpferter Keramik-Kaffeebecher beige', erwartet: 'tasse' },
  { text: 'Personalisierte Bienenwachskerzen für Kinder', erwartet: 'keine' },
  { text: 'Wunschzettel- und Adventskalender-Printables', erwartet: 'poster' },
  { text: '24k vergoldete Creolen mit Perlen', erwartet: 'keine' },
];
for (const b of beispiele) {
  const art = produktartErkennen(b.text);
  check(`„${b.text}" → ${b.erwartet}`, art === b.erwartet, `art=${art}`);
}
// Wortgrenzen-Gegenproben (Komposita ja, beliebige Teilwörter nein)
check('„Tassen-Set aus Keramik" → tasse', produktartErkennen('Tassen-Set aus Keramik') === 'tasse');
check('„Kunstdruck A3" → poster', produktartErkennen('Kunstdruck A3') === 'poster');
check('„Postkarten-Set" → poster', produktartErkennen('Postkarten-Set') === 'poster');
check(
  '„Druckverschluss-Beutel" → keine (nicht „Druck")',
  produktartErkennen('Druckverschluss-Beutel') === 'keine',
  produktartErkennen('Druckverschluss-Beutel'),
);
check('„Handgemachte Kerze" → keine', produktartErkennen('Handgemachte Kerze') === 'keine');
check('leerer Text → keine', produktartErkennen('') === 'keine');

// ── 2) Vorlage ──────────────────────────────────────────────────────────────
console.log('\n2) Vorlage nach Produktart');
check('Tasse → tasse-griff-rechts', mockupVorlageFuer('tasse') === 'tasse-griff-rechts');
check(
  'Poster → poster-schwarz-passepartout',
  mockupVorlageFuer('poster') === 'poster-schwarz-passepartout',
);
check('keine → null (kein Mockup)', mockupVorlageFuer('keine') === null);
check(
  'waehleMockupVorlage(Becher-Idee) → tasse-griff-rechts',
  waehleMockupVorlage('Handgetöpferter Keramik-Kaffeebecher beige') === 'tasse-griff-rechts',
);
check(
  'Etsy-Titel zählt mit: Idee ohne Stichwort, Titel „Kaffeetasse" → tasse',
  waehleMockupVorlage('Handgemachtes Unikat', 'Kaffeetasse mit Spruch') === 'tasse-griff-rechts',
);

// ── 3) Tassen-Mockup mit dem gespeicherten Becher-Foto ──────────────────────
console.log('\n3) Tassen-Mockup mit dem gespeicherten Foto aus paket_runs');
const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  check('DATABASE_URL vorhanden (bun --env-file=.env)', false, 'ohne DB kein gespeichertes Foto');
} else {
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(dbUrl);
  const rows = await sql`
    SELECT id, created_at, produkt_idee, paket->>'bild' AS bild
    FROM paket_runs
    WHERE produkt_idee = 'Handgetöpferter Keramik-Kaffeebecher beige'
    ORDER BY created_at ASC
    LIMIT 1`;
  const row = rows[0] as { id: string; created_at: string; produkt_idee: string; bild: string } | undefined;
  check('gespeichertes Foto gefunden (25.12. 21:30:54 UTC)', !!row?.bild, `id=${row?.id} ${row?.created_at}`);
  if (row?.bild) {
    const base64 = row.bild.replace(/^data:image\/[a-z]+;base64,/, '');
    const foto = new Uint8Array(Buffer.from(base64, 'base64'));
    const vorlageId = waehleMockupVorlage(row.produkt_idee);
    check('Vorlage für den Becher-Lauf', vorlageId === 'tasse-griff-rechts', String(vorlageId));

    const katalog = findeVorlage(vorlageId!);
    const vorlageDef = katalog ? eingebetteteVorlage(katalog) : null;
    check('Tassen-Vorlage ist eingebettet', !!vorlageDef);
    if (katalog && vorlageDef) {
      const tasse = await composeMockup({
        vorlage: katalog.id,
        vorlageDef,
        vorlagenVerzeichnis: mockupVorlagenVerzeichnis(),
        design: foto,
      });
      const meta = await sharp(tasse.png).metadata();
      check('Tassen-Mockup entsteht als PNG', tasse.png.length > 1000, `${tasse.png.length} B`);
      check(
        'Maße = Tassen-Vorlage 1024×1024',
        meta.width === 1024 && meta.height === 1024 && tasse.breite === 1024 && tasse.hoehe === 1024,
        `${meta.width}×${meta.height}`,
      );

      // Gegenprobe: derselbe Lauf mit dem Wandrahmen ist ein anderes Bild.
      const posterKatalog = findeVorlage('poster-schwarz-passepartout')!;
      const posterDef = eingebetteteVorlage(posterKatalog)!;
      let posterPng: Buffer | null = null;
      try {
        const p = await composeMockup({
          vorlage: posterKatalog.id,
          vorlageDef: posterDef,
          vorlagenVerzeichnis: mockupVorlagenVerzeichnis(),
          design: foto,
        });
        posterPng = p.png;
      } catch (err) {
        console.log(`  · Gegenprobe Wandrahmen scheitert erwartungsgemäß: ${(err as Error).message}`);
      }
      const verschieden = !posterPng || Buffer.compare(posterPng, tasse.png) !== 0;
      check('Tassen-Bild ist NICHT das Wandrahmen-Bild', verschieden);

      mkdirSync(BELEG_DIR, { recursive: true });
      writeFileSync(`${BELEG_DIR}/tasse-mockup.png`, tasse.png);
      writeFileSync(
        `${BELEG_DIR}/beleg.json`,
        JSON.stringify(
          {
            quelle: {
              tabelle: 'paket_runs',
              id: row.id,
              created_at: row.created_at,
              produkt_idee: row.produkt_idee,
              foto_bytes: foto.length,
            },
            produktart: produktartErkennen(row.produkt_idee),
            klassifikation: beispiele.map((b) => ({
              produkt_idee: b.text,
              produktart: produktartErkennen(b.text),
              vorlage: waehleMockupVorlage(b.text),
            })),
            vorlage: katalog.id,
            png: {
              datei: 'tasse-mockup.png',
              bytes: tasse.png.length,
              breite: meta.width,
              hoehe: meta.height,
            },
            gegenprobe_wandrahmen: posterPng
              ? { vorlage: posterKatalog.id, bytes: posterPng.length, verschieden }
              : { vorlage: posterKatalog.id, komposition: 'nicht moeglich (minAbdeckung)' },
            kein_ki_aufruf: true,
          },
          null,
          2,
        ),
      );
      console.log(`  · Beleg: ${BELEG_DIR}/tasse-mockup.png + beleg.json`);
    }
  }
}

// ── 4) Neuladen ─────────────────────────────────────────────────────────────
console.log('\n4) Neuladen nimmt die gespeicherte Vorlage');
const fotoDataUrl =
  'data:image/jpeg;base64,' +
  Buffer.from(
    await sharp({
      create: { width: 400, height: 400, channels: 3, background: { r: 180, g: 140, b: 110 } },
    })
      .jpeg()
      .toBuffer(),
  ).toString('base64');

function fakeLadeSql(zeile: unknown): PaketSqlTag {
  return async () => [{ paket: JSON.stringify(zeile), created_at: '2026-12-26T09:00:00.000Z' }];
}

const leerePins: PaketErgebnis['pins'] = [];
const basisPaket: PaketErgebnis = {
  etsy: { titel: 'T', beschreibung: 'B', tags: [] } as unknown as PaketErgebnis['etsy'],
  pins: leerePins,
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
    { bild: fotoDataUrl, brand: null, brandLine: null, logo: null },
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

// 4a) Tasse: gespeicherte Vorlage gilt (nicht die Konstante)
const tasseLaden = await schreibeUndLese(
  { dataUrl: 'x', breite: 1024, hoehe: 1024, vorlage: 'tasse-griff-rechts' },
  null,
);
check(
  'gespeicherte Tassen-Vorlage wird beim Laden verwendet',
  tasseLaden.aufrufe.length === 1 && tasseLaden.aufrufe[0] === 'tasse-griff-rechts',
  tasseLaden.aufrufe.join(','),
);
check(
  'geladenes Mockup meldet vorlage = tasse-griff-rechts',
  tasseLaden.record?.paket.mockup?.vorlage === 'tasse-griff-rechts',
  String(tasseLaden.record?.paket.mockup?.vorlage),
);
check('kein Hinweis, wenn das Mockup da ist', tasseLaden.record?.paket.mockupHinweis === null);

// 4b) Alt-Zeile: Mockup ohne gespeicherte Vorlage → bisheriges Verhalten (Wandrahmen)
const altLaden = await schreibeUndLese(
  { dataUrl: 'x', breite: 1024, hoehe: 1536, vorlage: null },
  null,
);
check(
  'Alt-Zeile ohne Vorlage fällt auf poster-schwarz-passepartout zurück',
  altLaden.aufrufe.length === 1 && altLaden.aufrufe[0] === 'poster-schwarz-passepartout',
  altLaden.aufrufe.join(','),
);

// 4c) keine_vorlage: kein Mockup, Hinweis bleibt
const keineLaden = await schreibeUndLese(null, 'keine_vorlage');
check('keine_vorlage rendert KEIN Mockup', keineLaden.aufrufe.length === 0, keineLaden.aufrufe.join(','));
check('keine_vorlage: kein Mockup-Objekt', keineLaden.record?.paket.mockup === null);
check(
  'keine_vorlage: Hinweis bleibt erhalten',
  keineLaden.record?.paket.mockupHinweis === 'keine_vorlage',
  String(keineLaden.record?.paket.mockupHinweis),
);
check(
  'gespeicherte Zeile trägt mockupHinweis = keine_vorlage',
  keineLaden.gespeichert.mockupHinweis === 'keine_vorlage',
);

console.log(failures === 0 ? '\nALLE CHECKS GRÜN' : `\n${failures} CHECK(S) ROT`);
process.exit(failures === 0 ? 0 : 1);
