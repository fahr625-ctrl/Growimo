// Patch: Studio-Galerie zeigt bei endgültigem Ladefehler einen sichtbaren Hinweis
// mit „Erneut versuchen" statt „Noch keine Bilder generiert" (Live-Fund 2026-10-20).
import { readFileSync, writeFileSync } from 'node:fs';

const path = 'src/routes/app/image-studio.tsx';
let src = readFileSync(path, 'utf8');

// 1. Fehlerbanner direkt nach dem 503-Banner der Galerie einfügen.
const anchor503 = `{t.image_studio_saved_unavailable}</p>}`;
const banner =
  `{t.image_studio_saved_unavailable}</p>}` +
  `{savedImages.failed && <div data-testid="image-gallery-load-error" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">` +
  `<p className="font-semibold">{t.image_studio_saved_load_failed}</p>` +
  `<button type="button" data-testid="image-gallery-load-retry" onClick={savedImages.refresh} className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1 font-semibold text-red-700 hover:bg-red-100">{t.image_studio_saved_load_retry}</button>` +
  `</div>}`;

// 2. Der Leer-Platzhalter darf bei einem endgültigen Ladefehler nicht erscheinen.
const emptyOld = `{images.length === 0 && savedOnly.length === 0 && !loading ? `;
const emptyNew = `{images.length === 0 && savedOnly.length === 0 && !loading && !savedImages.failed ? `;

let n = 0;
for (const [oldS, newS, label] of [
  [anchor503, banner, '503-Banner-Anker'],
  [emptyOld, emptyNew, 'Leer-Platzhalter'],
] as const) {
  const hits = src.split(oldS).length - 1;
  if (hits !== 1) throw new Error(`${label}: ${hits}x gefunden (erwartet 1)`);
  src = src.replace(oldS, newS);
  n += 1;
}

writeFileSync(path, src);
console.log(`${path}: ${n} Änderungen angewendet`);
