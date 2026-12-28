// ─────────────────────────────────────────────────────────────────────────────
// Test: Admin-Liste „Letzte 20 Projekte & Generierungen" (Owner-Auftrag 28.12.2026)
// ─────────────────────────────────────────────────────────────────────────────
// Usage (aus der Repo-Wurzel):
//   bun admin-letzte-projekte-test.ts
//
// KEINE DB, kein Netz, kein KI-Aufruf, keine Kosten: die SQL-Zeilen sind
// Attrappen, das Thumbnail ist eine Attrappe (der echte sharp-Pfad wird nur
// geladen, wenn `thumb` nicht übergeben wird — hier immer übergeben).
//
// Belegt:
//   1. Kanal-Zuordnung: alle acht content_types, unbekannter Typ roh, Projekt
//      ohne generated_content (content_types / „Projekt").
//   2. Zusammenführung projects + paket_runs + generated_images, neueste zuerst.
//   3. Limit 20 (25 Zeilen → 20, die neuesten).
//   4. Testkennzeichnung (Owner + TEST_USER_IDS) und Schalter hideOwnerTest.
//   5. Titel-Fallback (product_idea), Auszug ≤ 120 Zeichen, Paket-Kleinigkeiten.
//   6. Leere Datenbank → leere Liste.
//   7. liesLetzteEintraege: Vorschaubild nur für Komplettpaket-Zeilen der
//      fertigen Liste; scheitert eine Quelle, kommen die anderen trotzdem.
//   8. Keine E-Mail-Adressen, keine Clerk-IDs im Ergebnis.
//
// Exit-Code 0 nur, wenn alle Checks grün.
// ─────────────────────────────────────────────────────────────────────────────
// @ts-nocheck — Testskript, nicht Teil des App-Bundles.
import {
  AUSZUG_MAX_ZEICHEN,
  LETZTE_EINTRAEGE_LIMIT,
  baueLetzteEintraege,
  liesLetzteEintraege,
  type LetzteEintraegeSql,
  type LetzterEintrag,
} from './src/lib/admin/letzte-projekte';
import { OWNER_USER_ID, TEST_USER_IDS } from './src/lib/tracking';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = '') {
  if (cond) {
    pass++;
    console.log(`PASS ${name}`);
  } else {
    fail++;
    console.log(`FAIL ${name} ${extra}`);
  }
}

const ECHT = 'user_echterNutzerA';
const ECHT2 = 'user_echterNutzerB';
const TEST_ID = TEST_USER_IDS.find((id) => id !== OWNER_USER_ID) ?? OWNER_USER_ID;

const t = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 28, h, m)).toISOString();

function projekt(o: Record<string, unknown>) {
  return {
    id: o.id ?? '00000000-0000-0000-0000-000000000001',
    title: o.title ?? '',
    product_idea: o.product_idea ?? '',
    content_types: o.content_types ?? [],
    created_at: o.created_at ?? t(10),
    user_clerk_id: o.clerk ?? ECHT,
    gc_content_type: o.gc_content_type ?? null,
    gc_title: o.gc_title ?? null,
  };
}

// ── 1. Kanal-Zuordnung ───────────────────────────────────────────────────────
{
  const typen: [string, string][] = [
    ['etsy_listing', 'etsy_listing'],
    ['pinterest_pin', 'pinterest_pin'],
    ['social_post', 'social_post'],
    ['seo_blog', 'seo_blog'],
    ['marketing_plan', 'marketing_plan'],
    ['email_newsletter', 'email_newsletter'],
    ['product_idea', 'product_idea'],
    ['trend_insight', 'trend_insight'],
  ];
  const rows = typen.map(([typ], i) =>
    projekt({
      id: `00000000-0000-0000-0000-00000000000${i}`,
      title: `Projekt ${typ}`,
      created_at: t(10, i),
      gc_content_type: typ,
      gc_title: `Titel ${typ}`,
    }),
  );
  const liste = baueLetzteEintraege({ projekte: rows }, { hideOwnerTest: false });
  const kanalJeTitel = new Map(liste.map((e) => [e.titel, e.kanal]));
  for (const [typ, erwartet] of typen) {
    check(`Kanal ${typ}`, kanalJeTitel.get(`Projekt ${typ}`) === erwartet, String(kanalJeTitel.get(`Projekt ${typ}`)));
  }
  const unbekannt = baueLetzteEintraege(
    { projekte: [projekt({ title: 'X', gc_content_type: 'custom_xyz' })] },
    { hideOwnerTest: false },
  );
  check('Unbekannter Typ bleibt roh', unbekannt[0]?.kanal === 'custom_xyz');
  const nurTypen = baueLetzteEintraege(
    { projekte: [projekt({ title: 'Ohne GC', content_types: ['pinterest_pin'] })] },
    { hideOwnerTest: false },
  );
  check('Ohne generated_content: erster content_type', nurTypen[0]?.kanal === 'pinterest_pin');
  const ganzLeer = baueLetzteEintraege(
    { projekte: [projekt({ title: 'Nackt', content_types: [] })] },
    { hideOwnerTest: false },
  );
  check('Ohne Typ: Schlüssel projekt', ganzLeer[0]?.kanal === 'projekt');
}

// ── 2. Zusammenführung + Sortierung ──────────────────────────────────────────
{
  const liste = baueLetzteEintraege(
    {
      projekte: [projekt({ id: 'p1', title: 'Etsy-Projekt', created_at: t(10, 30), gc_content_type: 'etsy_listing', gc_title: '1a) Schmuck' })],
      pakete: [{ id: 6, clerk_id: ECHT2, produkt_idee: 'Oster-Suchspiel', created_at: t(5, 3), pin_anzahl: 3, mockup_hinweis: 'kein_foto', hintergrund_stil: null }],
      bilder: [{ id: 'i1', user_clerk_id: ECHT, created_at: t(8, 0), prompt: 'Ein Bild', aspect_ratio: '1:1' }],
    },
    { hideOwnerTest: false },
  );
  check('Drei Quellen zusammengeführt', liste.length === 3, String(liste.length));
  check('Neueste zuerst', liste[0]?.quelle === 'projekt' && liste[1]?.quelle === 'bild' && liste[2]?.quelle === 'paket');
  check('Komplettpaket-Kanal', liste[2]?.kanal === 'komplettpaket');
  check('Image-Studio-Kanal', liste[1]?.kanal === 'image_studio');
  check('Paket-Titel = produkt_idee', liste[2]?.titel === 'Oster-Suchspiel');
  check('Etsy-Auszug = generated_content.title', liste[0]?.auszug === '1a) Schmuck');
  check('Zeit bleibt ISO (UTC)', liste[0]?.zeit === t(10, 30));
}

// ── 3. Limit 20 ──────────────────────────────────────────────────────────────
{
  const rows = Array.from({ length: 25 }, (_, i) =>
    projekt({
      id: `id-${String(i).padStart(2, '0')}`,
      title: `Projekt ${i}`,
      created_at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
      gc_content_type: 'etsy_listing',
    }),
  );
  const liste = baueLetzteEintraege({ projekte: rows }, { hideOwnerTest: false });
  check('Limit 20', liste.length === LETZTE_EINTRAEGE_LIMIT && liste.length === 20, String(liste.length));
  check('Limit behält die neuesten', liste[0]?.titel === 'Projekt 24' && liste[19]?.titel === 'Projekt 5');
}

// ── 4. Testkennzeichnung + Schalter ──────────────────────────────────────────
{
  const roh = {
    projekte: [
      projekt({ id: 'a', title: 'Owner', created_at: t(11), clerk: OWNER_USER_ID, gc_content_type: 'etsy_listing' }),
      projekt({ id: 'b', title: 'Synthetisch', created_at: t(10), clerk: TEST_ID, gc_content_type: 'etsy_listing' }),
      projekt({ id: 'c', title: 'Echt', created_at: t(9), clerk: ECHT, gc_content_type: 'etsy_listing' }),
    ],
    pakete: [{ id: 9, clerk_id: OWNER_USER_ID, produkt_idee: 'Becher', created_at: t(8), pin_anzahl: 3, mockup_hinweis: null, hintergrund_stil: 'warmes-zuhause' }],
  };
  const alle = baueLetzteEintraege(roh, { hideOwnerTest: false });
  check('hideOwnerTest=false zeigt alle', alle.length === 4, String(alle.length));
  check('Owner ist Testkonto', alle.find((e) => e.titel === 'Owner')?.istTest === true);
  check('TEST_USER_IDS ist Testkonto', alle.find((e) => e.titel === 'Synthetisch')?.istTest === true);
  check('Echter Nutzer ist kein Testkonto', alle.find((e) => e.titel === 'Echt')?.istTest === false);
  check('Paket des Owners ist Testkonto', alle.find((e) => e.titel === 'Becher')?.istTest === true);

  const standard = baueLetzteEintraege(roh, {});
  check('Standard blendet Testkonten aus', standard.length === 1 && standard[0]?.titel === 'Echt', String(standard.length));
  check('Standard ist hideOwnerTest=true', baueLetzteEintraege(roh).length === 1);
}

// ── 5. Titel-Fallback, Auszug-Kürzung, Paket-Kleinigkeiten ───────────────────
{
  const langerTitel = `1a) ${'Handgefertigter Schmuck aus Edelsteinen '.repeat(8)}`.trim();
  const liste = baueLetzteEintraege(
    {
      projekte: [
        projekt({ id: 'f1', title: '', product_idea: 'Nur Idee da', created_at: t(12), gc_content_type: 'etsy_listing', gc_title: langerTitel }),
        projekt({ id: 'f2', title: '', product_idea: '', created_at: t(11), gc_content_type: 'etsy_listing' }),
      ],
      pakete: [
        { id: 7, clerk_id: ECHT, produkt_idee: 'Becher mit Stil', created_at: t(10), pin_anzahl: 3, mockup_hinweis: 'keine_vorlage', hintergrund_stil: 'warmes-zuhause' },
        { id: 8, clerk_id: ECHT, produkt_idee: 'Becher mit Unsinn', created_at: t(9), pin_anzahl: null, mockup_hinweis: null, hintergrund_stil: 'nicht-erlaubt' },
      ],
    },
    { hideOwnerTest: false },
  );
  const f1 = liste.find((e) => e.quelleId === 'p:f1');
  const f2 = liste.find((e) => e.quelleId === 'p:f2');
  check('Titel-Fallback product_idea', f1?.titel === 'Nur Idee da');
  check('Auszug gekürzt', (f1?.auszug.length ?? 999) <= AUSZUG_MAX_ZEICHEN && f1?.auszug.endsWith('…') === true, String(f1?.auszug.length));
  check('Ohne Titel bleibt leer (UI zeigt „Ohne Titel")', f2?.titel === '');
  const mitStil = liste.find((e) => e.quelleId === 'k:7');
  check('pinAnzahl übernommen', mitStil?.details?.pinAnzahl === 3);
  check('mockupHinweis übernommen', mitStil?.details?.mockupHinweis === 'keine_vorlage');
  check('hintergrundStil übernommen', mitStil?.details?.hintergrundStil === 'warmes-zuhause');
  const ohneStil = liste.find((e) => e.quelleId === 'k:8');
  check('Unbekannter Stil wird verworfen', ohneStil?.details?.hintergrundStil === null);
  check('Kein Paket-Auszug', mitStil?.auszug === '');
}

// ── 6. Leere Datenbank ───────────────────────────────────────────────────────
{
  const leer = baueLetzteEintraege({ projekte: [], pakete: [], bilder: [] });
  check('Leere Datenbank → leere Liste', Array.isArray(leer) && leer.length === 0);
  check('Auch ohne Rohdaten leer', baueLetzteEintraege({}).length === 0);
}

// ── 7. liesLetzteEintraege: Thumbnails nur für Paket-Zeilen, fail-open ───────
type FakeOpts = {
  projekte?: Record<string, unknown>[];
  pakete?: Record<string, unknown>[];
  bilder?: Record<string, unknown>[];
  bildQuellen?: Record<string, unknown>[];
  wirft?: string;
};

function fakeSql(rows: FakeOpts) {
  const calls: string[] = [];
  const sql = async (strings: TemplateStringsArray, ..._params: unknown[]) => {
    const text = strings.join('?').replace(/\s+/g, ' ');
    calls.push(text);
    if (rows.wirft && text.includes(rows.wirft)) throw new Error('Quelle absichtlich kaputt');
    if (text.includes('FROM projects')) return rows.projekte ?? [];
    if (text.includes('AS quelle')) return rows.bildQuellen ?? [];
    if (text.includes('FROM paket_runs')) return rows.pakete ?? [];
    if (text.includes('FROM generated_images')) return rows.bilder ?? [];
    return [];
  };
  return { sql: sql as LetzteEintraegeSql, calls };
}

{
  const thumbAufrufe: string[] = [];
  const thumb = async (dataUrl: string) => {
    thumbAufrufe.push(dataUrl);
    return `data:image/jpeg;base64,THUMB-${dataUrl.slice(-4)}`;
  };
  const fake = fakeSql({
    projekte: [projekt({ id: 'p1', title: 'Etsy-Projekt', created_at: t(11), gc_content_type: 'etsy_listing', gc_title: 'Auszug' })],
    pakete: [
      { id: 6, clerk_id: ECHT, produkt_idee: 'Oster-Suchspiel', created_at: t(10), pin_anzahl: 3, mockup_hinweis: 'kein_foto', hintergrund_stil: null },
      { id: 7, clerk_id: ECHT, produkt_idee: 'Becher', created_at: t(9), pin_anzahl: 3, mockup_hinweis: null, hintergrund_stil: 'helles-studio' },
    ],
    bilder: [{ id: 'i1', user_clerk_id: ECHT, created_at: t(8), prompt: 'Ein Bild', aspect_ratio: '1:1' }],
    bildQuellen: [
      { id: 6, quelle: 'data:image/jpeg;base64,AAAA-BILD6' },
      { id: 7, quelle: 'data:image/jpeg;base64,AAAA-BILD7' },
    ],
  });
  const liste = await liesLetzteEintraege(fake.sql, { hideOwnerTest: false, thumb });
  check('lies: vier Zeilen', liste.length === 4, String(liste.length));
  const paket6 = liste.find((e) => e.quelleId === 'k:6');
  const paket7 = liste.find((e) => e.quelleId === 'k:7');
  const projekt1 = liste.find((e) => e.quelleId === 'p:p1');
  const bild1 = liste.find((e) => e.quelleId === 'i:i1');
  check('Thumbnail an Paket-Zeile', paket6?.vorschau === 'data:image/jpeg;base64,THUMB-ILD6', String(paket6?.vorschau));
  check('Zweites Paket eigenes Thumbnail', paket7?.vorschau === 'data:image/jpeg;base64,THUMB-ILD7');
  check('Projekt ohne Vorschaubild', projekt1?.vorschau === null);
  check('Image-Studio-Bild ohne Vorschaubild', bild1?.vorschau === null);
  check('Thumbnail nur für Paket-Zeilen aufgerufen', thumbAufrufe.length === 2, String(thumbAufrufe.length));
  check('Nur EINE Abfrage für die Bildquellen', fake.calls.filter((c) => c.includes('AS quelle')).length === 1);

  // Ausgeblendete Testkonten bekommen kein Thumbnail (Abfrage nur für die Liste).
  const ownerFake = fakeSql({
    pakete: [{ id: 9, clerk_id: OWNER_USER_ID, produkt_idee: 'Owner-Paket', created_at: t(10), pin_anzahl: 3, mockup_hinweis: null, hintergrund_stil: null }],
    bildQuellen: [{ id: 9, quelle: 'data:image/jpeg;base64,AAAA-BILD9' }],
  });
  const ownerThumbs: string[] = [];
  const ownerListe = await liesLetzteEintraege(ownerFake.sql, {
    hideOwnerTest: true,
    thumb: async (d: string) => {
      ownerThumbs.push(d);
      return 'data:image/jpeg;base64,X';
    },
  });
  check('Ausgeblendetes Testpaket: leere Liste', ownerListe.length === 0);
  check('Ausgeblendetes Testpaket: keine Bildabfrage', ownerFake.calls.every((c) => !c.includes('AS quelle')));
  check('Ausgeblendetes Testpaket: kein Thumbnail gebaut', ownerThumbs.length === 0);

  // Best-effort: eine kaputte Quelle (generated_images) lässt den Rest stehen.
  const kaputt = fakeSql({
    projekte: [projekt({ id: 'p1', title: 'Bleibt', created_at: t(11), gc_content_type: 'etsy_listing' })],
    pakete: [{ id: 6, clerk_id: ECHT, produkt_idee: 'Bleibt auch', created_at: t(10), pin_anzahl: 3, mockup_hinweis: null, hintergrund_stil: null }],
    wirft: 'FROM generated_images',
  });
  const teil = await liesLetzteEintraege(kaputt.sql, { hideOwnerTest: false, thumb: async () => null });
  check('Kaputte Quelle: Rest bleibt', teil.length === 2, String(teil.length));
  check('Kaputte Quelle: kein Absturz', teil.some((e) => e.titel === 'Bleibt'));

  // Thumbnail schlägt fehl (null) → Zeile bleibt, Feld leer.
  const ohneBild = await liesLetzteEintraege(fake.sql, { hideOwnerTest: false, thumb: async () => null });
  check('Thumbnail null → Zeile ohne Vorschaubild', ohneBild.length === 4 && ohneBild.every((e) => e.vorschau === null));
}

// ── 8. Keine Personendaten im Ergebnis ───────────────────────────────────────
{
  const email = 'nadja.mueller@example.test';
  const fake = fakeSql({
    projekte: [projekt({ id: 'p1', title: 'Schmuck', created_at: t(10, 30), clerk: ECHT, gc_content_type: 'etsy_listing', gc_title: 'Auszug' })],
    pakete: [{ id: 6, clerk_id: ECHT2, produkt_idee: 'Oster-Suchspiel', created_at: t(5, 3), pin_anzahl: 3, mockup_hinweis: 'kein_foto', hintergrund_stil: null, email }],
    bilder: [{ id: 'i1', user_clerk_id: ECHT, created_at: t(8), prompt: 'Bild', aspect_ratio: '1:1', email }],
  });
  const liste = await liesLetzteEintraege(fake.sql, { hideOwnerTest: false, thumb: async () => null });
  const json = JSON.stringify(liste);
  check('Keine E-Mail im Ergebnis', !json.includes('@'));
  check('Keine Clerk-ID im Ergebnis', !json.includes(ECHT) && !json.includes(ECHT2) && !json.includes(OWNER_USER_ID));
  check('Keine Nutzer-UUID-Felder', liste.every((e) => !('userId' in e) && !('email' in e)));
  check('Jede Zeile hat einen Schlüssel', new Set(liste.map((e: LetzterEintrag) => e.quelleId)).size === liste.length);
}

console.log(`\n${pass} Checks grün, ${fail} rot.`);
if (fail > 0) process.exit(1);
