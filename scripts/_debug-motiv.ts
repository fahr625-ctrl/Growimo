// Debug 3: Motivbox über geglättete Aufmerksamkeit × Mittelpunkt-Gewicht
import { writeFileSync } from 'node:fs';
const sharp = (await import('sharp')).default as any;
const W = 1000, H = 1500, CELL = 10, GW = 100, GH = 150;

async function fotoBereich(pfad: string) {
  const { data, info } = await sharp(pfad).greyscale().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;
  let kartenTop = h;
  for (let y = h - 1; y >= 0; y--) {
    let dunkel = 0;
    for (let x = 0; x < w; x++) if (data[y * w + x] < 40) dunkel++;
    if (dunkel / w > 0.6) { kartenTop = y; continue; }
    if (kartenTop < h && y < kartenTop - 8) break;
  }
  const height = Math.max(200, Math.min(h, kartenTop - 10));
  console.log(`  Textkarte ab y=${kartenTop}, Foto-Bereich 0..${height}`);
  return sharp(pfad).extract({ left: 0, top: 0, width: w, height }).png().toBuffer();
}

async function analyze(tag: string, photo: Buffer) {
  const base = await sharp(photo).rotate().resize(W, H, { fit: 'cover', position: 'centre' }).png().toBuffer();
  const { data, info } = await sharp(base).greyscale().raw().toBuffer({ resolveWithObject: true });
  const std = new Float32Array(GW * GH);
  for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
    let s = 0, sq = 0;
    for (let y = cy * CELL; y < (cy + 1) * CELL; y++) for (let x = cx * CELL; x < (cx + 1) * CELL; x++) {
      const v = data[(y * W + x) * info.channels]; s += v; sq += v * v;
    }
    const n = CELL * CELL, m = s / n;
    std[cy * GW + cx] = Math.sqrt(Math.max(0, sq / n - m * m));
  }
  const r = 4, sm = new Float32Array(GW * GH);
  for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
    let s = 0, n = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= GW || y >= GH) continue;
      s += std[y * GW + x]; n++;
    }
    sm[cy * GW + cx] = s / n;
  }
  // Mittelpunkt-Gewicht: 1 in der Mitte, 0,55 am Rand.
  const score = new Float32Array(GW * GH);
  for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
    const dx = (cx + 0.5) / GW - 0.5, dy = (cy + 0.5) / GH - 0.5;
    const d = Math.min(1, Math.hypot(dx, dy) / 0.7071);
    score[cy * GW + cx] = sm[cy * GW + cx] * (1 - 0.45 * d);
  }
  const sorted = Array.from(score).sort((a, b) => a - b);
  for (const p of [0.9, 0.95, 0.97]) {
    const th = sorted[Math.round(p * (sorted.length - 1))];
    let l = GW, r2 = -1, t = GH, b = -1, n = 0;
    for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
      if (score[cy * GW + cx] < th) continue;
      n++;
      if (cx < l) l = cx; if (cx > r2) r2 = cx; if (cy < t) t = cy; if (cy > b) b = cy;
    }
    console.log(`  p${(p * 100).toFixed(0)} th=${th.toFixed(1)}: ${n} Zellen, box x ${l * 10}–${(r2 + 1) * 10} y ${t * 10}–${(b + 1) * 10}`);
    if (p === 0.95) {
      const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><rect x="${l * 10}" y="${t * 10}" width="${(r2 + 1 - l) * 10}" height="${(b + 1 - t) * 10}" fill="none" stroke="#00ff00" stroke-width="8"/></svg>`;
      const out = await sharp(base).composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).png().toBuffer();
      writeFileSync(`/tmp/motiv-${tag}.png`, out);
    }
  }
}

const q1 = await fotoBereich('/home/team/shared/ablauf2-kampagne-pin-3-1000x1500.png');
console.log('q1:'); await analyze('q1', q1);
console.log('q2:'); await analyze('q2', await sharp('/home/team/shared/kampagne-ohne-foto-2026-11-18/grundbild-1000x1500.jpg').png().toBuffer());
