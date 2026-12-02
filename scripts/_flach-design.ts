// Flaches Druckdesign für den Mockup-Test (kein Produktfoto, keine KI, 0 €).
// 1000 × 1500 px, 2:3 — wie eine echte Druckdatei für ein Poster.
import sharp from 'sharp';

const svg = `<svg width="1000" height="1500" xmlns="http://www.w3.org/2000/svg">
  <rect width="1000" height="1500" fill="#f3ece1"/>
  <circle cx="500" cy="560" r="290" fill="#2f4a3a"/>
  <path d="M500 270 A290 290 0 0 1 500 850 Z" fill="#c9a227"/>
  <rect x="90" y="120" width="820" height="6" fill="#2f4a3a"/>
  <text x="500" y="1010" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif"
        font-size="118" letter-spacing="6" fill="#1f1b16">STILLE</text>
  <text x="500" y="1130" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif"
        font-size="118" letter-spacing="6" fill="#1f1b16">MORGEN</text>
  <line x1="380" y1="1200" x2="620" y2="1200" stroke="#2f4a3a" stroke-width="4"/>
  <text x="500" y="1280" text-anchor="middle" font-family="Helvetica, Arial, sans-serif"
        font-size="38" letter-spacing="3" fill="#5b5348">KUNSTDRUCK · 50 × 70 CM</text>
  <rect x="90" y="1374" width="820" height="6" fill="#2f4a3a"/>
</svg>`;

await sharp(Buffer.from(svg)).png().toFile('/home/team/shared/mockups-2026-11-24/testdesign-flach-1000x1500.png');
const meta = await sharp('/home/team/shared/mockups-2026-11-24/testdesign-flach-1000x1500.png').metadata();
console.log('geschrieben', meta.width, meta.height);
