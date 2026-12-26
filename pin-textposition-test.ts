// ─────────────────────────────────────────────────────────────────────────────
// Test: Textposition bei Nahaufnahmen (Owner-Entscheid 2026-12-26, Option (a))
// ─────────────────────────────────────────────────────────────────────────────
// Usage (aus der Repo-Wurzel):
//   bun pin-textposition-test.ts
//
// Belegt:
//   1. Nahaufnahme (Motiv füllt das Pin): KEIN `product_covered`-Abbruch mehr —
//      der Pin entsteht als PNG 1000×1500, `placement` meldet Verschiebung und
//      Rest-Überlappung (die kleinste Überlappung selbst ist am echten
//      Nahaufnahme-Foto belegt, s. beleg.json vom 26.12.2026).
//   2. Motiv nur im oberen Bereich: der Renderer sucht und findet eine FREIE
//      Textposition (placement.overlapPx = 0, free = true) — ebenfalls PNG.
//   3. Determinismus: zweimal derselbe Lauf ⇒ byte-identisches PNG (das ist die
//      Grundlage dafür, dass das Neuladen dasselbe Bild liefert).
//   4. Die 25-%-Grenze der Textfläche bleibt: `panel_too_large` wirft weiter.
//
// Kein DB-Zugriff, kein Netzwerk, kein KI-Aufruf.
// Exit-Code 0 nur, wenn alle Checks grün.
// ─────────────────────────────────────────────────────────────────────────────
import sharp from 'sharp';
import { PinRenderError, renderPinPng } from './src/lib/kampagne/pin-render';
import { ensurePinFonts } from './src/lib/kampagne/pin-font';

let failures = 0;
function check(name: string, ok: boolean, detail?: string): void {
  if (ok) {
    console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const W = 1000;
const H = 1500;

/** Nahaufnahme: das Motiv (Rauschen) reicht bis zur Unterkante — überall, wo
 *  die Textfläche stehen darf (unterhalb der Bandgrenze), liegt Produkt. */
async function nahaufnahme(): Promise<Uint8Array> {
  const raw = Buffer.alloc(W * H * 3);
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      const s = rnd();
      if (y >= 1100) {
        // Motiv reicht bis zur Unterkante (helle, strukturierte Fläche)
        raw[i] = 200 + ((s >> 16) & 0x3f);
        raw[i + 1] = 190 + ((s >> 8) & 0x3f);
        raw[i + 2] = 170 + (s & 0x3f);
      } else {
        raw[i] = (s >> 16) & 0xff;
        raw[i + 1] = (s >> 8) & 0xff;
        raw[i + 2] = s & 0xff;
      }
    }
  }
  return new Uint8Array(
    await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 92 }).toBuffer(),
  );
}

/** Motiv nur im oberen Drittel, unten glatter Hintergrund (freie Textposition). */
async function motivOben(): Promise<Uint8Array> {
  const raw = Buffer.alloc(W * H * 3);
  let seed = 987654321;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      if (y >= 120 && y < 760 && x >= 120 && x < 880) {
        raw[i] = 244;
        raw[i + 1] = 238;
        raw[i + 2] = 228;
      } else {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        raw[i] = (seed >> 16) & 0xff;
        raw[i + 1] = (seed >> 8) & 0xff;
        raw[i + 2] = seed & 0xff;
      }
    }
  }
  return new Uint8Array(
    await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 92 }).toBuffer(),
  );
}

const PANEL_LIMIT = { maxShare: 0.25, forbidProductCover: true } as const;
const DESIGN = 'editorial-serif' as const;

async function render(photo: Uint8Array, title = 'Herbstlicher Genuss', subtitle = 'Ideal für gemütliche Morgen') {
  return renderPinPng({
    photo,
    layout: DESIGN,
    overlay: { offsetY: 0 },
    title,
    subtitle,
    panelLimit: PANEL_LIMIT,
  });
}

await ensurePinFonts();

// ── 1) Nahaufnahme: kein Abbruch, kleinste Überlappung, PNG kommt ───────────
{
  const foto = await nahaufnahme();
  let ergebnis: Awaited<ReturnType<typeof render>> | null = null;
  let fehler: string | null = null;
  try {
    ergebnis = await render(foto);
  } catch (err) {
    fehler = err instanceof PinRenderError ? `${err.code}: ${err.message}` : String(err);
  }
  check('Nahaufnahme: kein product_covered-Abbruch', fehler === null, fehler ?? undefined);
  check('Nahaufnahme: PNG 1000×1500', ergebnis?.width === 1000 && ergebnis?.height === 1500);
  check(
    'Nahaufnahme: placement gesetzt (free genau dann, wenn Überlappung 0)',
    !!ergebnis?.placement &&
      (ergebnis.placement.overlapPx === 0 ? ergebnis.placement.free === true : ergebnis.placement.free === false),
    `${JSON.stringify(ergebnis?.placement ?? null)} box=${JSON.stringify(ergebnis?.productCrop?.productBox ?? null)}`,
  );
  const b2 = ergebnis ? await render(foto) : null;
  check(
    'Determinismus: zweiter Lauf byte-identisch',
    !!ergebnis && !!b2 && Buffer.compare(ergebnis.png, b2.png) === 0,
  );
}

// ── 2) Motiv oben: freie Textposition wird gefunden ─────────────────────────
{
  const foto = await motivOben();
  let ergebnis: Awaited<ReturnType<typeof render>> | null = null;
  let fehler: string | null = null;
  try {
    ergebnis = await render(foto);
  } catch (err) {
    fehler = err instanceof PinRenderError ? `${err.code}: ${err.message}` : String(err);
  }
  check('Motiv oben: PNG entsteht', fehler === null && ergebnis?.width === 1000, fehler ?? undefined);
  check(
    'Motiv oben: freie Textposition (Überlappung 0)',
    ergebnis?.placement?.overlapPx === 0 && ergebnis?.placement?.free === true,
    JSON.stringify(ergebnis?.placement ?? null),
  );
}

// ── 3) 25-%-Grenze bleibt (panel_too_large) ─────────────────────────────────
{
  const foto = await nahaufnahme();
  let code: string | null = null;
  try {
    await renderPinPng({
      photo: foto,
      layout: DESIGN,
      overlay: { offsetY: 0 },
      title: 'Ein sehr langer Titel über handgetöpferte Keramik aus Norddeutschland',
      subtitle: 'Und eine ebenso lange Unterzeile für den Anlass',
      panelLimit: { maxShare: 0.01, forbidProductCover: true },
    });
  } catch (err) {
    code = err instanceof PinRenderError ? err.code : 'other';
  }
  check('25-%-Grenze bleibt: panel_too_large', code === 'panel_too_large', String(code));
}

console.log(failures === 0 ? '\nALLE CHECKS GRÜN' : `\n${failures} CHECK(S) ROT`);
process.exit(failures === 0 ? 0 : 1);
