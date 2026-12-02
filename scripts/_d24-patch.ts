import { readFileSync, writeFileSync } from 'node:fs';

// 1) meanLuma in beiden Mess-Skripten: Mittelwert aus den ROH-Pixeln rechnen
//    (sharp `stats()` liefert nicht zuverlässig die Fläche nach `extract`).
const raw = `async function meanLuma(buf: Buffer, r: { x: number; y: number; width: number; height: number }) {
  const left = Math.max(0, Math.round(r.x));
  const top = Math.max(0, Math.round(r.y));
  const width = Math.min(PIN_WIDTH - left, Math.round(r.width));
  const height = Math.min(PIN_HEIGHT - top, Math.round(r.height));
  if (width < 2 || height < 2) return null;
  const { data, info } = await sharp(buf)
    .extract({ left, top, width, height })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let sum = 0;
  const n = info.width * info.height;
  for (let i = 0; i < n; i++) sum += data[i * info.channels];
  return Math.round((sum / n) * 100) / 100;
}`;

function swapLuma(path: string) {
  let s = readFileSync(path, 'utf8');
  const start = s.indexOf('async function meanLuma');
  const end = s.indexOf('\n}', start) + 2;
  if (start < 0) throw new Error('meanLuma fehlt in ' + path);
  s = s.slice(0, start) + raw + s.slice(end);
  writeFileSync(path, s);
  console.log('meanLuma ersetzt:', path);
}

swapLuma('scripts/_d24-probe.ts');
swapLuma('scripts/designs-pins-2026-11-24.ts');

// 2) Berichtstext: Auslaufkante ist 60 px, nicht 96 px.
let b = readFileSync('scripts/designs-pins-2026-11-24.ts', 'utf8');
b = b.replace('je 96 px ausläuft', 'je 60 px ausläuft').replace(
  'Fläche, die nur an Oberkante und linkem Rand je 96 px ausläuft',
  'Fläche, die nur an Oberkante und linkem Rand je 60 px ausläuft',
);
writeFileSync('scripts/designs-pins-2026-11-24.ts', b);

// 3) Mockup-Vorschau auf die neuen Beispieltexte ziehen.
let m = readFileSync('scripts/mockup-vorschau.ts', 'utf8');
m = m.replace(
  "const DESIGN_DIR = path.join(process.cwd(), 'public', 'design-bilder');",
  "const DESIGN_DIR = path.join(process.cwd(), 'public', 'design-bilder-neu');",
);
m = m.replace(/'editorial-farbwelt-1000x1500\.png'/, "'editorial-kerze-1000x1500.png'");
m = m.replace(/'galerie-farbwelt-1000x1500\.png'/, "'galerie-kerze-1000x1500.png'");
m = m.replace(/'signal-farbwelt-1000x1500\.png'/, "'signal-kerze-1000x1500.png'");
m = m.replace(/'kontrast-farbwelt-1000x1500\.png'/, "'kontrast-kerze-1000x1500.png'");
writeFileSync('scripts/mockup-vorschau.ts', m);
console.log('mockup-vorschau gepatcht:', m.includes('design-bilder-neu'));
