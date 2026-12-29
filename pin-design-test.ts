// Test: KI-Pin-Design (Owner-Auftrag 29.12.2026, Teil A + B) — alles gemockt.
// Usage: bun pin-design-test.ts
import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'node:fs';
import { paketToPinDrafts, type PaketPin } from './src/lib/kampagne/paket';
import { istFruehlingOderSommer, PIN_DESIGN_PROMPT_MAX, pinDesignPrompt, pinTextZeilen } from './src/lib/kampagne/pin-design-prompt';
import { normalisierePinText, pinDesignAlsPng } from './src/lib/kampagne/pin-design-check';
import { PaketError, runPaket, type PaketErgebnis } from './src/lib/kampagne/paket-server';
import { PAKET_SPEICHER_VERSION, readLetztesPaket, writePaket, type PaketSqlTag } from './src/lib/kampagne/paket-speicher';
import { ensurePinFonts } from './src/lib/kampagne/pin-font';
import { de } from './src/i18n/de';

const BELEG = '/home/team/shared/pin-design';
let failures = 0;
const checks: { name: string; ok: boolean }[] = [];
function check(name: string, ok: boolean, detail = ''): void {
  checks.push({ name, ok });
  if (ok) console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function bild(seed: number, w = 1024, h = 1536): Promise<Uint8Array> {
  const raw = Buffer.alloc(w * h * 3);
  let s = seed;
  for (let i = 0; i < w * h; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    raw[i * 3] = (s >> 16) & 0x7f;
    raw[i * 3 + 1] = (s >> 8) & 0x7f;
    raw[i * 3 + 2] = s & 0x7f;
  }
  return new Uint8Array(await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer());
}
const b64 = (b: Uint8Array) => `data:image/png;base64,${Buffer.from(b).toString('base64')}`;
const designBytes = await bild(4711);
const designUrl = b64(designBytes);
const fotoBytes = await bild(991);
const fotoUrl = b64(fotoBytes);
const png = await pinDesignAlsPng(designBytes);
const meta = await sharp(Buffer.from(png)).metadata();
check('pinDesignAlsPng: 1000x1500 PNG', meta.width === 1000 && meta.height === 1500 && meta.format === 'png', `${meta.width}x${meta.height}`);

// ── 1) Prompt ───────────────────────────────────────────────────────────────
const p = pinDesignPrompt({ headline: 'Natur trifft Eleganz', unterzeile: 'Für stilvolle Akzente', produktIdee: 'Keramik-Hirsch', stil: 'warmes-zuhause', markenfarben: { primaryColor: '#c9a227' }, mitFoto: true });
check('Prompt: Überschrift wörtlich, in Zeilen umbrochen, OHNE Anführungszeichen', Boolean(p?.includes('Natur trifft\nEleganz')) && Boolean(p?.includes('Für stilvolle\nAkzente')) && !p?.includes('„Natur trifft Eleganz"'));
check('Prompt: keine Anführungszeichen im Bild ausdrücklich verlangt', Boolean(p?.includes('KEINE Anführungszeichen im Bild')) && Boolean(p?.includes('ohne sonstige Satzzeichen-Deko')));
check('pinTextZeilen: kurz = 1 Zeile, lang = 3 Zeilen, Wörter bleiben erhalten', pinTextZeilen('Festlicher Glanz').length === 1 && pinTextZeilen('Ideal für Ihre Weihnachtsdekoration').length === 2 && pinTextZeilen('Weihnachtsdeko Rentier aus Porzellan mit goldenem Geweih').length === 3 && pinTextZeilen('Weihnachtsdeko Rentier aus Porzellan mit goldenem Geweih').join(' ') === 'Weihnachtsdeko Rentier aus Porzellan mit goldenem Geweih');
check('Prompt: Stil-Szene + Produkttreue-Sperre', Boolean(p?.includes('warme, gemütliche Wohnszene')) && Boolean(p?.includes(de.image_studio_prompt_reference_lock)));
check('Prompt: kein Text ohne Überschrift (fail-closed)', pinDesignPrompt({ headline: '  ' }) === null);
check('Prompt ohne Foto: keine Produkttreue-Sperre', !pinDesignPrompt({ headline: 'X' })?.includes(de.image_studio_prompt_reference_lock));

// ── 1b) Frühlings-/Sommer-Motive: KEINE Tannenzweige, keine Weihnachtsdeko ──
// (Owner-Korrektur 29.12.2026)
const promptOstern = pinDesignPrompt({ headline: 'Frohe Ostern', unterzeile: 'Deko für den Frühlingstisch', produktIdee: 'Ostereier aus Keramik', stil: 'helles-studio' });
check(
  'Ostern/Frühling: Deko-Akzente neutral (Blüten), ausdrücklich KEINE Tannenzweige/Weihnachtskugeln/Schnee/Zapfen/Weihnachtsstern',
  Boolean(promptOstern?.includes('zarte Blüten')) &&
    Boolean(promptOstern?.includes('KEINE Tannenzweige, keine Weihnachtskugeln, kein Schnee, keine Zapfen, kein Weihnachtsstern')) &&
    !promptOstern?.includes('z. B. Tannenzweige'),
);
const promptSommer = pinDesignPrompt({ headline: 'Sommerliche Tischdeko', unterzeile: 'Für lange Abende', produktIdee: 'Leinenläufer', stil: 'natuerlicher-holztisch' });
check('Sommer: ebenfalls ohne Tannenzweige', Boolean(promptSommer?.includes('KEINE Tannenzweige')) && !promptSommer?.includes('z. B. Tannenzweige'));
const promptWinter = pinDesignPrompt({ headline: 'Weihnachtszauber erleben', unterzeile: 'Edle Weihnachtsdeko', produktIdee: 'Kerze im Glas', stil: 'warmes-zuhause' });
check('Winter/Weihnachten: Tannenzweige bleiben erlaubt, kein Frühlings-Verbot', Boolean(promptWinter?.includes('z. B. Tannenzweige')) && !promptWinter?.includes('KEINE Tannenzweige'));
const promptPoster = pinDesignPrompt({ headline: 'Poster im Rahmen', unterzeile: 'Für die Wand', produktIdee: 'Kunstdruck' });
check('„Poster" zählt NICHT als „Oster…" (kein falscher Frühlingstreffer)', !istFruehlingOderSommer('Poster im Rahmen') && Boolean(promptPoster?.includes('z. B. Tannenzweige')));
check('Frühlings-Erkennung direkt: Ostern/Spring/Sommer ja, Schneeglöckchen ja, Winter/Weihnachten nein', istFruehlingOderSommer('Osterschmuck') && istFruehlingOderSommer('Spring wreath') && istFruehlingOderSommer('Sommerkleid') && istFruehlingOderSommer('Schneeglöckchen') && !istFruehlingOderSommer('Weihnachtsdeko') && !istFruehlingOderSommer('Winterzauber'));
const promptOsternFoto = pinDesignPrompt({ headline: 'Frohe Ostern', unterzeile: 'Deko für den Frühlingstisch', produktIdee: 'Ostereier aus Keramik', stil: 'helles-studio', mitFoto: true });
check(
  'Frühlings-Prompt mit Foto: unter der Obergrenze, Verbot bleibt drin, Produkttreue-Sperre vollständig',
  (promptOsternFoto ?? '').length <= PIN_DESIGN_PROMPT_MAX &&
    Boolean(promptOsternFoto?.includes('KEINE Tannenzweige')) &&
    Boolean(promptOsternFoto?.endsWith(de.image_studio_prompt_reference_lock)),
);

// ── 2) Normalisierung ───────────────────────────────────────────────────────
check('Normalisierung: „trifftt" ≠ „trifft"', normalisierePinText('Natur trifftt Eleganz') !== normalisierePinText('Natur trifft Eleganz'));
check('Normalisierung: Groß/Klein, Umlaute, Satzzeichen egal', normalisierePinText('FÜR STYLVOLLE AKZENTE!') === normalisierePinText('Für stylvolle Akzente'));

// ── 3) Lauf (Attrappen) ─────────────────────────────────────────────────────
const paketJson = {
  etsy: { titel: 'Keramik-Hirsch als Tischdeko', beschreibung: 'Ein Hirsch aus Keramik.', tags: Array.from({ length: 13 }, (_, i) => `tag${i + 1}`) },
  pins: [1, 2, 3].map((n) => ({ titel: `Keramik-Hirsch – Pin ${n}`, beschreibung: `Beschreibung ${n}`, keywords: ['hirsch', 'deko'], overlay: `Natur trifft Eleganz`, unterzeile: 'Für stilvolle Akzente' })),
};
async function lauf(opts: { mitFoto: boolean; stil?: string | null; pruefung?: (i: number, versuch: number) => boolean; bildFehler?: boolean }) {
  const bildAufrufe: { prompt: string; referenz?: string }[] = [];
  const pruefAufrufe: string[] = [];
  let versuchNr = 0;
  let ergebnis: PaketErgebnis | undefined;
  let fehler: unknown;
  let gebucht = 0;
  let quelle: { pinDesignBilder?: (Uint8Array | null)[]; produktbild?: Uint8Array | null } | undefined;
  try {
    ergebnis = await runPaket(
      { produktIdee: 'Keramik-Hirsch als Tischdeko', photoDataUrl: opts.mitFoto ? fotoUrl : null, hintergrundStil: opts.stil ?? null },
      {
        clerkId: 'user_test',
        brandProfile: null,
        chat: async () => JSON.stringify(paketJson),
        vorpruefen: async () => {},
        schriftenBereitstellen: ensurePinFonts,
        mockupKomponieren: async (_f, v) => ({ dataUrl: 'data:image/png;base64,AA==', breite: 1, hoehe: 1, vorlage: v }),
        bildErzeugen: async (prompt, referenz) => {
          bildAufrufe.push({ prompt, referenz });
          if (opts.bildFehler) throw new Error('OpenAI 500 (Attrappe)');
          return { url: designUrl };
        },
        bildTextPruefen: async (_b, erwartet) => {
          pruefAufrufe.push(erwartet);
          const i = bildAufrufe.length;
          const ok = opts.pruefung ? opts.pruefung(i, versuchNr) : true;
          if (!ok) versuchNr++;
          return { ok, transkript: ok ? erwartet : 'Natur trifftt Eleganz' };
        },
        buchen: async (p, q) => {
          gebucht = 3;
          quelle = q as typeof quelle;
          return { verbraucht: 3, verbleibend: 7, limit: 10 };
        },
      },
    );
  } catch (err) {
    fehler = err;
  }
  return { ergebnis, fehler, bildAufrufe, pruefAufrufe, gebucht, quelle };
}

const mitFoto = await lauf({ mitFoto: true, stil: 'warmes-zuhause' });
check('Foto+Stil: Lauf ok', !mitFoto.fehler && Boolean(mitFoto.ergebnis));
check('Foto+Stil: 3 Bildaufrufe, je MIT Originalfoto als Referenz', mitFoto.bildAufrufe.length === 3 && mitFoto.bildAufrufe.every((a) => a.referenz === fotoUrl), String(mitFoto.bildAufrufe.length));
check('Foto+Stil: jeder Prompt trägt die Überschrift (ohne Anführungszeichen)', mitFoto.bildAufrufe.every((a) => a.prompt.includes('Natur trifft\nEleganz') && a.prompt.includes('KEINE Anführungszeichen im Bild')));
check('Foto+Stil: 3 Textprüfungen', mitFoto.pruefAufrufe.length === 3, String(mitFoto.pruefAufrufe.length));
check('Foto+Stil: Pins = KI-Design (1000x1500 PNG), kein Textbalken', mitFoto.ergebnis?.pins.every((x) => x.dataUrl === b64(png)) === true);
check('Foto+Stil: 3 Designs in der Quelle, gebucht 3', mitFoto.quelle?.pinDesignBilder?.filter(Boolean).length === 3 && mitFoto.gebucht === 3);

const ohneFoto = await lauf({ mitFoto: false });
check('Ohne Foto: 3 Bildaufrufe OHNE Referenz', ohneFoto.bildAufrufe.length === 3 && ohneFoto.bildAufrufe.every((a) => a.referenz === undefined));
check('Ohne Foto: kiBild = true, Pins = KI-Design', ohneFoto.ergebnis?.kiBild === true && ohneFoto.ergebnis?.pins.every((x) => x.dataUrl === b64(png)) === true);

// Retry: erster Versuch falsch, zweiter richtig
let retryNr = 0;
const retry = await lauf({ mitFoto: true, stil: 'helles-studio', pruefung: () => ++retryNr > 3 });
check('Retry: genau EIN Wiederholungsaufruf je Pin (6 Bildaufrufe), danach KI-Design', retry.bildAufrufe.length === 6 && retry.ergebnis?.pins.every((x) => x.dataUrl === b64(png)) === true, String(retry.bildAufrufe.length));

// Rückfall: Text bleibt falsch → Renderer mit Textbalken (Basisbild = Szenen-Bild)
const rueckfall = await lauf({ mitFoto: true, stil: 'helles-studio', pruefung: () => false });
check('Rückfall: 2 Versuche je Pin + 1 Szenen-Bild = 7 Bildaufrufe', rueckfall.bildAufrufe.length === 7, String(rueckfall.bildAufrufe.length));
check('Rückfall: Pins sind Renderer-PNGs (nicht das KI-Design)', rueckfall.ergebnis?.pins.every((x) => x.dataUrl && x.dataUrl !== b64(png) && x.dataUrl.startsWith('data:image/png')) === true);
check('Rückfall: kein KI-Design in der Quelle', rueckfall.quelle?.pinDesignBilder?.every((x) => x === null) === true);

const fehlerLauf = await lauf({ mitFoto: true, stil: 'helles-studio', bildFehler: true });
check('Bildfehler: bild_failed, nichts gebucht', fehlerLauf.fehler instanceof PaketError && (fehlerLauf.fehler as PaketError).code === 'bild_failed' && fehlerLauf.gebucht === 0);

// ── 4) Speicherform v4 + Neuladen ───────────────────────────────────────────
let zeileGespeichert: Record<string, unknown> | null = null;
const schreibSql: PaketSqlTag = async (_s, ...params) => {
  zeileGespeichert = JSON.parse(String(params[2]));
  return [{ created_at: '2026-12-29T10:00:00.000Z' }];
};
const { komprimiereProduktbild } = await import('./src/lib/kampagne/paket-server');
const bildKompakt = await komprimiereProduktbild(fotoBytes, 300 * 1024);
const designKompakt = await komprimiereProduktbild(designBytes, 100 * 1024);
const schreib = await writePaket(schreibSql, 'user_test', mitFoto.ergebnis!, 'Keramik-Hirsch', {
  bild: bildKompakt,
  szeneBild: null,
  hintergrundStil: 'warmes-zuhause',
  pinDesign: { art: 'ki', geprueft: true, bilder: [designKompakt, designKompakt, designKompakt] },
  brand: null,
  brandLine: null,
  logo: null,
});
check('Zeile v4 geschrieben, unter 1 MB', schreib?.kompakt === true && zeileGespeichert?.v === PAKET_SPEICHER_VERSION && (schreib?.groesseBytes ?? 0) < 1_000_000, `${schreib?.groesseBytes ?? 0} B`);
check('Zeile trägt pinDesign mit 3 Bildern + Stil', (zeileGespeichert?.pinDesign as { bilder?: unknown[] })?.bilder?.length === 3 && zeileGespeichert?.hintergrundStil === 'warmes-zuhause');

const geladen = await readLetztesPaket(
  async () => [{ paket: JSON.stringify(zeileGespeichert), created_at: '2026-12-29T10:00:00.000Z' }],
  'user_test',
  { schriftenBereitstellen: ensurePinFonts, mockupKomponieren: async () => null },
);
const geladenPng = await pinDesignAlsPng(new Uint8Array(Buffer.from(designKompakt.split(',')[1], 'base64')));
check('Neuladen: Pins kommen aus dem gespeicherten KI-Design (nicht neu gerendert)', geladen?.paket.pins.every((x) => x.dataUrl === b64(geladenPng)) === true);
check('Neuladen: Stil bleibt sichtbar', geladen?.paket.hintergrundStil === 'warmes-zuhause');

// Alt-Zeile v3 (Szenen-Bild) rendert wie heute — kein Design
let v3: Record<string, unknown> | null = null;
await writePaket(async (_s, ...params) => { v3 = JSON.parse(String(params[2])); return [{ created_at: 'x' }]; }, 'user_test', mitFoto.ergebnis!, 'Keramik-Hirsch', {
  bild: bildKompakt, szeneBild: designKompakt, hintergrundStil: 'warmes-zuhause', brand: null, brandLine: null, logo: null,
});
check('Alt-Form (ohne Design): kein pinDesign-Feld', v3 !== null && !('pinDesign' in (v3 as Record<string, unknown>)));

mkdirSync(BELEG, { recursive: true });
writeFileSync(`${BELEG}/test-beleg.json`, JSON.stringify({ datum: '2026-12-29', test: 'pin-design-test.ts', echter_ki_aufruf: false, zeile_bytes: schreib?.groesseBytes ?? 0, checks, failures, ergebnis: failures === 0 ? 'GRUEN' : 'ROT' }, null, 2));
console.log(failures === 0 ? '\nALLES GRUEN' : `\n${failures} FEHLER`);
process.exit(failures === 0 ? 0 : 1);
