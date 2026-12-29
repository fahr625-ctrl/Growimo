// Test: „Meine Pakete" im Paket-Tool (Owner-Bonus 29.12.2026) — alles gemockt.
// Usage: bun meine-pakete-test.ts
import sharp from 'sharp';
import {
  PAKET_LISTE_MAX,
  paketIdAusEingabe,
  paketVorschauVerkleinern,
  readLetztesPaket,
  readPaketById,
  readPaketListe,
  type PaketSqlTag,
} from './src/lib/kampagne/paket-speicher';
import { de } from './src/i18n/de';
import { en } from './src/i18n/en';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const b64 = (b: Uint8Array) => `data:image/png;base64,${Buffer.from(b).toString('base64')}`;

/** Echtes Bild (PNG) für die Vorschau-Prüfung. */
async function bild(w: number, h: number): Promise<string> {
  const raw = Buffer.alloc(w * h * 3);
  let s = 7;
  for (let i = 0; i < w * h; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    raw[i * 3] = (s >> 16) & 0x7f;
    raw[i * 3 + 1] = (s >> 8) & 0x7f;
    raw[i * 3 + 2] = s & 0x7f;
  }
  return b64(new Uint8Array(await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer()));
}

const designUrl = await bild(1000, 1500);

// ── 1) Liste: Kopf + Pin-Anzahl + kleines Vorschaubild ──────────────────────
const listeRows = [
  { id: 15, created_at: '2026-12-29T12:00:00.000Z', idee: 'Aufbewahrungskiste aus Naturholz', pin_anzahl: 3, vorschau: designUrl },
  { id: 14, created_at: new Date('2026-12-28T10:00:00.000Z'), idee: 'Sojawachskerze', pin_anzahl: 3, vorschau: 'data:image/png;base64,AAAA' },
  { id: 13, created_at: '2026-12-27T09:00:00.000Z', idee: '', pin_anzahl: 0, vorschau: null },
  { id: 'x', created_at: '2026-12-26T09:00:00.000Z', idee: 'Müll', pin_anzahl: 3, vorschau: null },
];
let listeSql: { text: string; params: unknown[] } | null = null;
const listeTag: PaketSqlTag = async (strings, ...params) => {
  listeSql = { text: strings.join(' ? '), params };
  return listeRows;
};
const liste = await readPaketListe(listeTag, 'user_owner', paketVorschauVerkleinern);

check('Liste: 4 Zeilen geliefert, unbrauchbare ID fällt raus', liste.length === 3, `${liste.length}`);
check('Liste: Reihenfolge bleibt (neueste zuerst)', liste.map((e) => e.id).join(',') === '15,14,13');
check('Liste: Kopf vollständig (Idee, Datum, Pin-Anzahl)', liste[0].produktIdee === 'Aufbewahrungskiste aus Naturholz' && liste[0].gespeichertAm === '2026-12-29T12:00:00.000Z' && liste[0].pinAnzahl === 3);
check('Liste: Date-Objekt aus dem Treiber wird zu ISO', liste[1].gespeichertAm === '2026-12-28T10:00:00.000Z', liste[1].gespeichertAm);
check('Liste: Vorschaubild ist ein kleines JPEG', liste[0].vorschau?.startsWith('data:image/jpeg;base64,') === true);
if (liste[0].vorschau) {
  const meta = await sharp(Buffer.from(liste[0].vorschau.split(',')[1], 'base64')).metadata();
  check('Liste: Vorschaubild ~160 px breit, deutlich kleiner als das Original', (meta.width ?? 0) <= 160 && (meta.width ?? 0) >= 100 && liste[0].vorschau.length < 30_000, `${meta.width}x${meta.height}, ${liste[0].vorschau.length} B`);
}
check('Liste: kaputtes Bild → Vorschau null (kein Fehler)', liste[1].vorschau === null);
check('Liste: ohne Bild → Vorschau null', liste[2].vorschau === null && liste[2].produktIdee === '');
check('Liste: SQL nur eigene Zeilen (clerk_id aus der Sitzung)', listeSql !== null && listeSql.params[0] === 'user_owner' && listeSql.text.includes('clerk_id ='));
check('Liste: neueste zuerst + Grenze 20 als Parameter', listeSql !== null && listeSql.text.includes('ORDER BY created_at DESC, id DESC') && listeSql.params[1] === PAKET_LISTE_MAX && PAKET_LISTE_MAX === 20);
check('Liste: liest NICHT das ganze paket-JSON (nur Kopf/Anzahl/Bildkandidat)', listeSql !== null && !/SELECT\s+paket\s*,/.test(listeSql.text) && listeSql.text.includes("pinDesign") && listeSql.text.includes("bild"));
check('Liste: keine Clerk-ID und keine E-Mail im Eintrag', liste.every((e) => Object.keys(e).sort().join(',') === 'gespeichertAm,id,pinAnzahl,produktIdee,vorschau'));

// ── 2) Vorschau-Bauer: fail-closed ──────────────────────────────────────────
check('Vorschau: kein Bild-Data-URL → null', (await paketVorschauVerkleinern('kein-bild')) === null);
check('Vorschau: zu großes Original wird auf ≤ 160 px verkleinert', (await paketVorschauVerkleinern(designUrl))?.length! < 30_000);

// ── 3) Ein Paket per ID öffnen — nur die eigene Zeile ───────────────────────
const altZeile = {
  etsy: { titel: 'Alt', beschreibung: 'B', tags: [] },
  pins: [{ index: 1, design: 'klassisch', dataUrl: designUrl, titel: 't', beschreibung: 'b', keywords: [] }],
  mockup: null,
  hinweise: [],
  dauerSekunden: 1,
  kiBild: false,
  brandAngewendet: false,
};
const eigeneZeilen = [{ id: 7, paket: JSON.stringify(altZeile), created_at: '2026-12-28T18:58:00.000Z' }];
let idSql: { text: string; params: unknown[] } | null = null;
const idTag: PaketSqlTag = async (strings, ...params) => {
  idSql = { text: strings.join(' ? '), params };
  // Wie die DB: die Zeile kommt nur, wenn die Clerk-ID wirklich passt.
  return params[0] === 'user_owner' ? eigeneZeilen : [];
};
const deps = { schriftenBereitstellen: async () => {}, mockupKomponieren: async () => null };

const eigenes = await readPaketById(idTag, 'user_owner', 7, deps);
check('per ID: eigenes Paket kommt zurück', eigenes !== null && eigenes.paket.etsy.titel === 'Alt' && eigenes.gespeichertAm === '2026-12-28T18:58:00.000Z');
check('per ID: SQL bindet clerk_id UND id', idSql !== null && idSql.params[0] === 'user_owner' && idSql.params[1] === 7 && idSql.text.includes('clerk_id =') && idSql.text.includes('id ='));

let fremdAufrufe = 0;
const fremdTag: PaketSqlTag = async (_s, ...params) => {
  fremdAufrufe++;
  return params[0] === 'user_owner' ? eigeneZeilen : [];
};
const fremd = await readPaketById(fremdTag, 'user_fremd', 7, deps);
check('per ID: fremdes Konto bekommt nichts (null)', fremd === null && fremdAufrufe === 1);

let ungueltigAufrufe = 0;
const zaehlTag: PaketSqlTag = async () => {
  ungueltigAufrufe++;
  return eigeneZeilen;
};
const nullId = await readPaketById(zaehlTag, 'user_owner', 0, deps);
const negId = await readPaketById(zaehlTag, 'user_owner', -3, deps);
const krummId = await readPaketById(zaehlTag, 'user_owner', 1.5, deps);
check('per ID: 0 / negativ / krumm → null, ohne DB-Abfrage', nullId === null && negId === null && krummId === null && ungueltigAufrufe === 0);

// Auto-Save-Logik (letztes Paket) bleibt unverändert: ohne ID weiter die jüngste Zeile.
let letztesSql: { text: string; params: unknown[] } | null = null;
const letztesTag: PaketSqlTag = async (strings, ...params) => {
  letztesSql = { text: strings.join(' ? '), params };
  return eigeneZeilen;
};
const letztes = await readLetztesPaket(letztesTag, 'user_owner', deps);
check('letztes Paket: unverändert (ohne id-Klausel, LIMIT 1)', letztes !== null && letztes.paket.etsy.titel === 'Alt' && letztesSql !== null && !/ AND id =/.test(letztesSql.text) && letztesSql.text.includes('LIMIT 1'));

// ── 4) Eingabe-Prüfung der ServerFn ─────────────────────────────────────────
check('Eingabe: Zahl 5 → 5', paketIdAusEingabe({ id: 5 }) === 5);
check('Eingabe: Text "7" → 7', paketIdAusEingabe({ id: '7' }) === 7);
check('Eingabe: fehlend / null → null (letztes Paket)', paketIdAusEingabe(undefined) === null && paketIdAusEingabe(null) === null && paketIdAusEingabe({}) === null);
check('Eingabe: 0 / negativ / krumm / Text → null', paketIdAusEingabe({ id: 0 }) === null && paketIdAusEingabe({ id: -2 }) === null && paketIdAusEingabe({ id: 2.5 }) === null && paketIdAusEingabe({ id: 'abc' }) === null && paketIdAusEingabe({ id: '0' }) === null);

// ── 5) Texte DE + EN ────────────────────────────────────────────────────────
const keys = ['paket_meine_titel', 'paket_meine_hinweis', 'paket_meine_pins', 'paket_meine_oeffnen', 'paket_meine_laedt', 'paket_meine_ohne_idee', 'paket_meine_fehler', 'paket_meine_nicht_gefunden'] as const;
check('DE: alle Texte vorhanden', keys.every((k) => typeof de[k] === 'string' && de[k].length > 0));
check('EN: alle Texte vorhanden', keys.every((k) => typeof en[k] === 'string' && en[k].length > 0));
check('DE: „Meine Pakete" heißt so', de.paket_meine_titel === 'Meine Pakete');
check('Texte: Pin-Anzahl nutzt %d', de.paket_meine_pins.includes('%d') && en.paket_meine_pins.includes('%d'));

console.log(failures === 0 ? '\nALLES GRUEN' : `\n${failures} FEHLER`);
process.exit(failures === 0 ? 0 : 1);
