// OFFLINE-Nachstellung: echte gespeicherte Bilder der gescheiterten Läufe (18.11.) durch
// renderPinPng — kein KI-Aufruf, keine Einheit, keine DB-Schreibung.
import { readFileSync, writeFileSync } from 'node:fs';
import { renderPinPng, PinRenderError } from '../src/lib/kampagne/pin-render';
import { ensurePinFonts } from '../src/lib/kampagne/pin-font';

const out: string[] = [];
const say = (...a: unknown[]) => out.push(a.map(String).join(' '));

// Exakt die Werte, die PinImageFromText.tsx als Entwurf schickt (Layout 1 = bottom-left,
// Textfarbe #ffffff, align left, offsetY 0, kein Brand-Profil, kein Logo, keine Subline).
const cases: { name: string; img: string; title: string; layout: any }[] = [
  {
    name: 'Lauf 15:18:41 (Bild e4a7…? nein 913f…)',
    img: '/tmp/rf-img/15-18-41.png',
    title: '„So wird dein Schlüsselbund zum Hingucker — Makramee-Schlüsselanhänger handgemacht"',
    layout: 'bottom-left',
  },
  {
    name: 'Lauf 15:20:32 (Wiederholung, gleicher Text)',
    img: '/tmp/rf-img/15-20-32.png',
    title: '„So wird dein Schlüsselbund zum Hingucker — Makramee-Schlüsselanhänger handgemacht"',
    layout: 'bottom-left',
  },
  {
    name: 'Lauf 15:40:06',
    img: '/tmp/rf-img/15-40-06.png',
    title: '„Endlich ein Makramee-Schlüsselanhänger, der deinen Stil unterstreicht"',
    layout: 'bottom-left',
  },
  {
    name: 'Kontrolle: Lauf 15:08:42-Text auf Bild 15:18:41',
    img: '/tmp/rf-img/15-18-41.png',
    title: '„Der Trick, den dir keiner verrät: Makramee-Schlüsselanhänger selber machen"',
    layout: 'bottom-left',
  },
];

await ensurePinFonts();

for (const c of cases) {
  const photo = readFileSync(c.img);
  try {
    const r = await renderPinPng({
      photo,
      layout: c.layout,
      crop: null,
      overlay: { textColor: '#ffffff', align: 'left', offsetY: 0 },
      brandLine: null,
      brand: null,
      logo: null,
      title: c.title,
      subtitle: null,
    } as any);
    say(`OK   ${c.name}: bytes=${r.bytes} minContrast=${r.minContrast} lines=${r.titleLineCount} fontScale=${r.fontScale} panel=${JSON.stringify(r.panel)}`);
  } catch (err) {
    const e = err as PinRenderError;
    say(`FAIL ${c.name}: code=${e instanceof PinRenderError ? e.code : 'NOT_PinRenderError'} msg=${(err as Error).message}`);
  }
}

await Bun.write('/tmp/rf-render.txt', out.join('\n') + '\n');
console.log('DONE');
