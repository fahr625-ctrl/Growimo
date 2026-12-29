// ─────────────────────────────────────────────────────────────────────────────
// Test: KI-Hintergrund-Stile im Paket (Owner-Entscheid 27.12.2026)
//       auf den KI-Pin-Design-Ablauf umgestellt (Owner-Auftrag 29.12.2026)
// ─────────────────────────────────────────────────────────────────────────────
// Usage (aus der Repo-Wurzel):
//   bun ki-hintergrund-stile-test.ts
//
// KEIN echter KI-Aufruf, kein Netz, keine DB, keine Buchung: Textaufruf,
// Bildaufruf, Textprüfung (Vision), Mockup-Komposition und Buchen sind Attrappen.
//
// Seit 29.12.2026 gestaltet die Bild-KI JEDEN Pin selbst (`pinDesignPrompt`,
// 3 Bildaufrufe, mit Foto MIT dem Originalfoto als Referenz), jeder Pin läuft
// durch die Textprüfung (A.4), bei falschem Text genau EIN Wiederholungsaufruf,
// danach Rückfall auf den Renderer (Szenen-Bild bei Stil). Der Stil steckt im
// Design-Prompt (Szene) und die Produkttreue-Sperre wird NIE abgeschnitten.
//
// Belegt:
//   1. `paketEinheiten`: (false,false)=3, (true,false)=2, (true,true)=3.
//   2. Mit Foto + Stil: 3 KI-Bildaufrufe MIT Originalfoto als Referenz, jeder
//      Prompt trägt Stil-Szene + vollständige Produkttreue-Sperre + Überschrift;
//      3 Textprüfungen; Pins = KI-Design (1000×1500 PNG), kein Textbalken;
//      Mockup weiter aus dem ORIGINALFOTO; gebucht 3.
//   3. Fehler im KI-Bild: `bild_failed`, nichts gespeichert/gebucht.
//   4. Rückfall bei falschem Text: 2 Versuche je Pin + 1 Szenen-Bild (Stil) =
//      7 Bildaufrufe, Pins aus dem Renderer.
//   5. Speicherform v:4 mit `pinDesign` + Stil; Neuladen zeigt die Designs;
//      Alt-Zeilen (v:3 Szenen-Bild, v:2 Foto) rendern wie bisher.
//   6. Ungültige Stil-ID: `invalid_input`.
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
import { PIN_DESIGN_PROMPT_MAX, pinDesignPrompt } from './src/lib/kampagne/pin-design-prompt';
import { pinDesignAlsPng } from './src/lib/kampagne/pin-design-check';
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

const BELEG_DIR = '/home/team/shared/pin-design';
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
async function testBild(seed: number, w = 1024, h = 1536): Promise<Uint8Array> {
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

const fotoBytes = await testBild(4711);
const designBytes = await testBild(99173);
const fotoUrl = `data:image/png;base64,${Buffer.from(fotoBytes).toString('base64')}`;
const designUrl = `data:image/png;base64,${Buffer.from(designBytes).toString('base64')}`;
const png = await pinDesignAlsPng(designBytes);
const pngUrl = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
const bytesOf = (dataUrl: string): Buffer => Buffer.from(dataUrl.split(',')[1], 'base64');
{
  const meta = await sharp(Buffer.from(png)).metadata();
  check('KI-Design wird als 1000x1500 PNG ausgegeben', meta.width === 1000 && meta.height === 1500 && meta.format === 'png', `${meta.width}x${meta.height}`);
}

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

// ── Prompt-Bausteine ────────────────────────────────────────────────────────
console.log('\n1b) Stil-Prompt (Rückfall-Szenenbild)');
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

console.log('\n1c) KI-Pin-Design-Prompt mit Stil');
for (const stil of PAKET_HINTERGRUND_STILE) {
  const p = pinDesignPrompt({
    headline: 'Natur trifft Eleganz',
    unterzeile: 'Für stilvolle Akzente',
    produktIdee: 'Weißes Keramik-Reh mit goldenem Geweih',
    stil: stil.id,
    mitFoto: true,
  });
  check(
    `Design-Prompt „${stil.id}" trägt Szene + Überschrift + volle Produkttreue-Sperre`,
    Boolean(p) &&
      p!.includes(stil.szene) &&
      p!.includes('Natur trifft\nEleganz') &&
      p!.includes('KEINE Anführungszeichen im Bild') &&
      p!.includes(de.image_studio_prompt_reference_lock) &&
      p!.length <= PIN_DESIGN_PROMPT_MAX,
    `${p?.length ?? 0} Zeichen`,
  );
}
{
  // Lead-Fix 29.12.: auch bei sehr langer Produktidee wird die Produkttreue-
  // Sperre NIE abgeschnitten — es wird der Prompt davor gekürzt.
  const lang = pinDesignPrompt({
    headline: 'Natur trifft Eleganz',
    unterzeile: 'Für stilvolle Akzente',
    produktIdee: 'Handgefertigtes Keramik-Reh '.repeat(30),
    stil: 'natuerlicher-holztisch',
    mitFoto: true,
  });
  check(
    'lange Produktidee: Produkttreue-Sperre bleibt vollständig erhalten',
    Boolean(lang) &&
      lang!.includes(de.image_studio_prompt_reference_lock) &&
      lang!.length <= PIN_DESIGN_PROMPT_MAX,
    `${lang?.length ?? 0} Zeichen`,
  );
}
check(
  'Design-Prompt ohne Foto: keine Produkttreue-Sperre',
  !pinDesignPrompt({ headline: 'Natur trifft Eleganz', stil: 'helles-studio', mitFoto: false })?.includes(de.image_studio_prompt_reference_lock),
);
check('Design-Prompt ohne Überschrift → null (fail-closed)', pinDesignPrompt({ headline: '  ', stil: 'helles-studio' }) === null);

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
  pruefAufrufe: string[];
  mockupFotos: Uint8Array[];
  gebucht: number;
  buchenAufrufe: number;
  quelle?: {
    produktbild?: Uint8Array | null;
    szeneBild?: Uint8Array | null;
    hintergrundStil?: string | null;
    pinDesignBilder?: (Uint8Array | null)[];
  };
}

async function lauf(opts: {
  mitFoto: boolean;
  stil?: string | null;
  bildFehler?: boolean;
  pruefung?: () => boolean;
}): Promise<Lauf> {
  const out: Lauf = { bildAufrufe: [], pruefAufrufe: [], mockupFotos: [], gebucht: 0, buchenAufrufe: 0 };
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
          return { dataUrl: 'data:image/png;base64,AA==', breite: 1024, hoehe: 1024, vorlage };
        },
        bildErzeugen: async (prompt, referenz) => {
          out.bildAufrufe.push({ prompt, referenz });
          if (opts.bildFehler) throw new Error('OpenAI 500 (Attrappe)');
          return { url: designUrl };
        },
        bildTextPruefen: async (_bild, erwartet) => {
          out.pruefAufrufe.push(erwartet);
          const ok = opts.pruefung ? opts.pruefung() : true;
          return { ok, transkript: ok ? erwartet : 'Kunstdruck trifftt' };
        },
        buchen: async (_paketErgebnis, quelle) => {
          out.buchenAufrufe++;
          out.quelle = quelle as typeof out.quelle;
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
console.log('\n2) Lauf mit Foto + Stil: 3 KI-Pin-Designs, Originalfoto als Referenz');
const mitStil = await lauf({ mitFoto: true, stil: 'warmes-zuhause' });
const szeneWarm = hintergrundStil('warmes-zuhause')!.szene;
check('Lauf erfolgreich', !mitStil.fehler && Boolean(mitStil.ergebnis), String((mitStil.fehler as Error)?.message ?? ''));
check('genau DREI KI-Bildaufrufe (ein Design je Pin)', mitStil.bildAufrufe.length === 3, String(mitStil.bildAufrufe.length));
check(
  'jeder KI-Aufruf MIT dem Originalfoto als Referenz',
  mitStil.bildAufrufe.every((a) => a.referenz === fotoUrl),
  mitStil.bildAufrufe.map((a) => (a.referenz ? `${bytesOf(a.referenz).length} B` : 'keine')).join(','),
);
check(
  'jeder Prompt trägt Stil-Szene + volle Produkttreue-Sperre + seine Überschrift',
  mitStil.bildAufrufe.every(
    (a) =>
      a.prompt.includes(szeneWarm) &&
      a.prompt.includes(de.image_studio_prompt_reference_lock) &&
      /(^|\n)Kunstdruck \d(?!\d)/.test(a.prompt) &&
      !a.prompt.includes('„Kunstdruck') &&
      a.prompt.includes('KEINE Anführungszeichen im Bild') &&
      a.prompt.length <= PIN_DESIGN_PROMPT_MAX,
  ),
  mitStil.bildAufrufe.map((a) => a.prompt.length).join(','),
);
check('genau DREI Textprüfungen (eine je Design)', mitStil.pruefAufrufe.length === 3, String(mitStil.pruefAufrufe.length));
check(
  'Pins = KI-Design (1000x1500 PNG), kein Textbalken',
  mitStil.ergebnis?.pins.every((p) => p.dataUrl === pngUrl && p.fehler === null) === true,
  mitStil.ergebnis?.pins.map((p) => (p.dataUrl ? 'ki' : String(p.fehler))).join(',') ?? '',
);
check(
  'Quelle: 3 KI-Designs, Stil gesetzt, kein Szenen-Bild nötig',
  mitStil.quelle?.pinDesignBilder?.filter(Boolean).length === 3 &&
    mitStil.quelle?.hintergrundStil === 'warmes-zuhause' &&
    !mitStil.quelle?.szeneBild,
  String(mitStil.quelle?.pinDesignBilder?.filter(Boolean).length),
);
check('Ergebnis trägt den Stil', mitStil.ergebnis?.hintergrundStil === 'warmes-zuhause', String(mitStil.ergebnis?.hintergrundStil));
check('kein kiBild-Flag (es war ein echtes Foto)', mitStil.ergebnis?.kiBild === false);
check(
  'Mockup aus dem ORIGINALFOTO (nicht aus dem Design)',
  mitStil.mockupFotos.length === 1 &&
    Buffer.compare(Buffer.from(mitStil.mockupFotos[0]), Buffer.from(fotoBytes)) === 0 &&
    Buffer.compare(Buffer.from(mitStil.mockupFotos[0]), Buffer.from(designBytes)) !== 0,
  `${mitStil.mockupFotos[0]?.length ?? 0} B`,
);
check('gebucht: 3 Einheiten', mitStil.gebucht === 3, String(mitStil.gebucht));

// Gegenprobe: Foto OHNE Stil → 3 KI-Designs mit Referenz, 2 Einheiten, kein Stil
console.log('\n2b) Gegenprobe: Foto ohne Stil');
const ohneStil = await lauf({ mitFoto: true, stil: null });
check('Lauf erfolgreich', !ohneStil.fehler && Boolean(ohneStil.ergebnis));
check('3 KI-Bildaufrufe MIT Referenz', ohneStil.bildAufrufe.length === 3 && ohneStil.bildAufrufe.every((a) => a.referenz === fotoUrl), String(ohneStil.bildAufrufe.length));
check('Prompt ohne Stil-Szene, mit Produkttreue-Sperre', ohneStil.bildAufrufe.every((a) => !a.prompt.includes(szeneWarm) && a.prompt.includes(de.image_studio_prompt_reference_lock)));
check('Pins = KI-Design', ohneStil.ergebnis?.pins.every((p) => p.dataUrl === pngUrl) === true);
check('gebucht: 2 Einheiten', ohneStil.gebucht === 2, String(ohneStil.gebucht));
check('kein Stil im Ergebnis', ohneStil.ergebnis?.hintergrundStil === null, String(ohneStil.ergebnis?.hintergrundStil));
check('kein Szenen-Bild in der Quelle', !ohneStil.quelle?.szeneBild);

// Ohne Foto + Stil: Stil wird ignoriert, 3 KI-Designs OHNE Referenz
console.log('\n2c) Ohne Foto (Stil wird ignoriert)');
const ohneFoto = await lauf({ mitFoto: false, stil: 'helles-studio' });
check('Lauf erfolgreich', !ohneFoto.fehler && Boolean(ohneFoto.ergebnis));
check('3 KI-Aufrufe, OHNE Referenz', ohneFoto.bildAufrufe.length === 3 && ohneFoto.bildAufrufe.every((a) => a.referenz === undefined), String(ohneFoto.bildAufrufe.length));
check('Prompt ohne Stil-Szene und ohne Produkttreue-Sperre', ohneFoto.bildAufrufe.every((a) => !a.prompt.includes(hintergrundStil('helles-studio')!.szene) && !a.prompt.includes(de.image_studio_prompt_reference_lock)));
check('kiBild = true wie bisher', ohneFoto.ergebnis?.kiBild === true);
check('Stil nicht übernommen', ohneFoto.ergebnis?.hintergrundStil === null);
check('Pins = KI-Design', ohneFoto.ergebnis?.pins.every((p) => p.dataUrl === pngUrl) === true);
check('gebucht: 3 Einheiten', ohneFoto.gebucht === 3, String(ohneFoto.gebucht));

// ── 3) Fehler im KI-Bild ────────────────────────────────────────────────────
console.log('\n3) Fehler im KI-Bild: nichts gespeichert, nichts gebucht');
const kaputt = await lauf({ mitFoto: true, stil: 'helles-studio', bildFehler: true });
check('PaketError bild_failed', kaputt.fehler instanceof PaketError && (kaputt.fehler as PaketError).code === 'bild_failed',
  String((kaputt.fehler as PaketError)?.code));
check(
  'ehrliche Meldung',
  (kaputt.fehler as Error)?.message === 'Das Pin-Design konnte nicht erzeugt werden. Es wurde nichts gebucht.',
  (kaputt.fehler as Error)?.message ?? '',
);
check('buchen NICHT aufgerufen (nichts gespeichert/gebucht)', kaputt.buchenAufrufe === 0, String(kaputt.buchenAufrufe));
check('kein Ergebnis', kaputt.ergebnis === undefined);

// ── 4) Rückfall: Textprüfung bleibt falsch ──────────────────────────────────
console.log('\n4) Rückfall bei falschem Text: Renderer mit Textbalken');
const rueckfall = await lauf({ mitFoto: true, stil: 'helles-studio', pruefung: () => false });
check('2 Versuche je Pin + 1 Szenen-Bild = 7 Bildaufrufe', rueckfall.bildAufrufe.length === 7, String(rueckfall.bildAufrufe.length));
check(
  'das Szenen-Bild kommt aus dem Stil-Prompt (mit Originalfoto als Referenz)',
  rueckfall.bildAufrufe[6]?.prompt === hintergrundSzenePrompt('helles-studio') &&
    rueckfall.bildAufrufe[6]?.referenz === fotoUrl,
);
check(
  'Rückfall: Pins sind Renderer-PNGs (nicht das KI-Design)',
  rueckfall.ergebnis?.pins.every((p) => p.dataUrl && p.dataUrl !== pngUrl && p.dataUrl.startsWith('data:image/png')) === true,
);
check('Rückfall: kein KI-Design in der Quelle', rueckfall.quelle?.pinDesignBilder?.every((x) => x === null) === true);
check('Rückfall: Szenen-Bild in der Quelle', Boolean(rueckfall.quelle?.szeneBild));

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

// ── 6) Speicherform v:4 + Neuladen ──────────────────────────────────────────
console.log('\n6) Speicherform: v:4 mit pinDesign, Neuladen, Alt-Zeilen');
let gespeichert: Record<string, unknown> | null = null;
const schreibSql: PaketSqlTag = async (_s, ...params) => {
  gespeichert = JSON.parse(String(params[2]));
  return [{ created_at: '2026-12-29T10:00:00.000Z' }];
};
const ergebnisMitStil = mitStil.ergebnis!;
const bildKompakt = await komprimiereProduktbild(fotoBytes, 300 * 1024);
const designKompakt = await komprimiereProduktbild(designBytes, 100 * 1024);
const schreib = await writePaket(schreibSql, 'user_test', ergebnisMitStil, 'Kunstdruck A3 Waldmotiv als Poster', {
  bild: bildKompakt,
  szeneBild: null,
  hintergrundStil: 'warmes-zuhause',
  pinDesign: { art: 'ki', geprueft: true, bilder: [designKompakt, designKompakt, designKompakt] },
  brand: null,
  brandLine: null,
  logo: null,
});
check('kompakte Zeile geschrieben', schreib?.kompakt === true, `${schreib?.groesseBytes ?? 0} B`);
check('Speicherversion 4', gespeichert?.v === PAKET_SPEICHER_VERSION && PAKET_SPEICHER_VERSION === 4, String(gespeichert?.v));
check(
  'Zeile trägt pinDesign (3 Bilder) + Stil',
  (gespeichert?.pinDesign as { art?: string; bilder?: unknown[] })?.art === 'ki' &&
    ((gespeichert?.pinDesign as { bilder?: unknown[] })?.bilder?.length ?? 0) === 3 &&
    gespeichert?.hintergrundStil === 'warmes-zuhause',
);
check('Zeile bleibt unter 1 MB', (schreib?.groesseBytes ?? 0) < 1_000_000, `${schreib?.groesseBytes ?? 0} B`);

function ladeSql(zeile: unknown): PaketSqlTag {
  return async () => [{ paket: JSON.stringify(zeile), created_at: '2026-12-29T10:00:00.000Z' }];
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
{
  const designGeladen = await pinDesignAlsPng(new Uint8Array(bytesOf(designKompakt)));
  const erwartet = `data:image/png;base64,${Buffer.from(designGeladen).toString('base64')}`;
  check(
    'Neuladen: Pins kommen aus dem gespeicherten KI-Design (nicht neu gerendert)',
    geladen?.paket.pins.every((p) => p.dataUrl === erwartet) === true,
  );
}
check(
  'Neuladen: Mockup aus dem ORIGINALFOTO',
  geladenFotos.length === 1 &&
    Buffer.compare(Buffer.from(geladenFotos[0]), bytesOf(bildKompakt)) === 0 &&
    Buffer.compare(Buffer.from(geladenFotos[0]), bytesOf(designKompakt)) !== 0,
);

// Alt-Zeile v:3 (Szenen-Bild, kein pinDesign) rendert wie bisher aus dem Szenen-Bild.
{
  const szeneKompakt = await komprimiereProduktbild(designBytes, PAKET_SZENENBILD_MAX_BYTES);
  const altV3 = {
    v: 3,
    etsy: gespeichert!.etsy,
    pins: gespeichert!.pins,
    mockup: { vorlage: 'poster-schwarz-passepartout' },
    mockupHinweis: null,
    kiBild: false,
    hinweise: [],
    dauerSekunden: 37,
    brandAngewendet: false,
    hintergrundStil: 'warmes-zuhause',
    bild: bildKompakt,
    szeneBild: szeneKompakt,
    render: { brand: null, brandLine: null, logo: null },
  };
  const altFotos: Uint8Array[] = [];
  const altGeladen = await readLetztesPaket(ladeSql(altV3), 'user_test', {
    schriftenBereitstellen: ensurePinFonts,
    mockupKomponieren: async (foto, vorlage) => {
      altFotos.push(foto);
      return { dataUrl: 'data:image/png;base64,AA==', breite: 1024, hoehe: 1024, vorlage };
    },
  });
  check('Alt-Zeile v:3 lädt', Boolean(altGeladen?.paket));
  check('Alt-Zeile v:3: Stil bleibt sichtbar', altGeladen?.paket.hintergrundStil === 'warmes-zuhause');
  check('Alt-Zeile v:3: kein KI-Design in der Zeile', !('pinDesign' in altV3));
  check('Alt-Zeile v:3: Mockup aus dem Originalfoto', altFotos.length === 1 && Buffer.compare(Buffer.from(altFotos[0]), bytesOf(bildKompakt)) === 0);
  // Pins neu aus dem Szenen-Bild gerendert (byte-gleich zum direkten Renderer-Lauf).
  const drafts = sanitizePinDrafts(
    paketToPinDrafts({
      etsy: altGeladen!.paket.etsy,
      pins: altGeladen!.paket.pins.map<PaketPin>((p, i) => ({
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
  const d = drafts[0];
  const gerendert = await renderPinPng({
    photo: new Uint8Array(bytesOf(szeneKompakt)),
    layout: d.layout,
    crop: d.crop ?? null,
    overlay: {
      textColor: d.textColor,
      align: d.align,
      offsetY: d.offsetY,
      fontId: d.fontId ?? null,
      panelColor: d.panelColor ?? null,
      accentColor: d.accentColor ?? null,
    },
    brandLine: null,
    brand: null,
    logo: null,
    title: d.headline,
    subtitle: d.subline || null,
    panelLimit: { maxShare: 0.25, forbidProductCover: true },
  });
  check(
    'Alt-Zeile v:3: Pins = Neurender aus dem Szenen-Bild (byte-gleich)',
    altGeladen?.paket.pins[0]?.dataUrl === `data:image/png;base64,${gerendert.png.toString('base64')}`,
  );
}

// Alt-Zeile v:2 (Foto, kein Stil) lädt wie bisher: Pins + Mockup aus `bild`.
{
  const altZeile = {
    v: 2,
    etsy: gespeichert!.etsy,
    pins: gespeichert!.pins,
    mockup: { vorlage: 'poster-schwarz-passepartout' },
    mockupHinweis: null,
    kiBild: false,
    hinweise: [],
    dauerSekunden: 37,
    brandAngewendet: false,
    bild: bildKompakt,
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
  check('Alt-Zeile v:2 lädt', Boolean(altGeladen?.paket));
  check('Alt-Zeile v:2: kein Stil', !altGeladen?.paket.hintergrundStil, String(altGeladen?.paket.hintergrundStil ?? 'null'));
  check(
    'Alt-Zeile v:2: Mockup aus dem gespeicherten Foto',
    altFotos.length === 1 && Buffer.compare(Buffer.from(altFotos[0]), bytesOf(bildKompakt)) === 0,
  );
  check(
    'Alt-Zeile v:2: Pins entstehen weiter (aus dem Foto)',
    altGeladen?.paket.pins.every((p) => Boolean(p.dataUrl)) === true,
  );
}

// ── Beleg ───────────────────────────────────────────────────────────────────
try {
  mkdirSync(BELEG_DIR, { recursive: true });
  writeFileSync(
    `${BELEG_DIR}/ki-hintergrund-stile-beleg.json`,
    JSON.stringify(
      {
        datum: '2026-12-29',
        test: 'ki-hintergrund-stile-test.ts',
        ablauf: 'KI-Pin-Design (3 Bildaufrufe, Textpruefung, Rueckfall)',
        echter_ki_aufruf: false,
        ki_attrappen: ['chat', 'bildErzeugen', 'bildTextPruefen', 'mockupKomponieren', 'buchen', 'sql'],
        speicherversion: PAKET_SPEICHER_VERSION,
        zeile_mit_design_bytes: schreib?.groesseBytes ?? 0,
        checks,
        failures,
        ergebnis: failures === 0 ? 'GRUEN' : 'ROT',
      },
      null,
      2,
    ),
  );
  console.log(`\nBeleg: ${BELEG_DIR}/ki-hintergrund-stile-beleg.json`);
} catch (err) {
  console.log('Beleg konnte nicht geschrieben werden:', (err as Error).message);
}

console.log(failures === 0 ? '\nALLES GRUEN' : `\n${failures} FEHLER`);
process.exit(failures === 0 ? 0 : 1);
