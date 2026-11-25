/**
 * Erzeugt die Mockup-Belege (2026-11-24, neu erzeugt 2026-11-25).
 * Kein KI-Aufruf, 0 €. Aufruf: `bun scripts/mockup-vorschau.ts`
 *
 * Design ist das FLACHE Testdesign (`testdesign-flach-1000x1500.png`) — ein
 * Kunstprint ohne Produktfoto, also eine echte Druckdatei. Die früheren Belege
 * hingen an Pin-Designs mit Produktfoto und zeigten noch die Naht von vor
 * `306951c`; mit dem flachen Design sieht man die Füllung des Rands direkt.
 *
 * Schreibt:
 *  - volle Auflösung → /home/team/shared/mockups-2026-11-24/vorschau-flach/
 *  - Seiten-Vorschauen (max. 700 px breit) → public/mockup-vorschau/
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

import { composeMockup } from '../src/lib/mockup/compose';
import { MOCKUP_VORLAGEN, type MockupVorlageId } from '../src/lib/mockup/vorlagen';

const BELEG_DIR = '/home/team/shared/mockups-2026-11-24/vorschau-flach';
const VORSCHAU_DIR = path.join(process.cwd(), 'public', 'mockup-vorschau');
const DESIGN = '/home/team/shared/mockups-2026-11-24/testdesign-flach-1000x1500.png';

const VORLAGEN: MockupVorlageId[] = [
  'poster-schwarz-passepartout',
  'poster-eiche',
  'tasse-griff-rechts',
  'tasse-griff-links',
];

await mkdir(BELEG_DIR, { recursive: true });
await mkdir(VORSCHAU_DIR, { recursive: true });

const designBytes = new Uint8Array(await readFile(DESIGN));
const bericht: Record<string, unknown>[] = [];

for (const id of VORLAGEN) {
  const vorlage = MOCKUP_VORLAGEN.find((v) => v.id === id);
  if (!vorlage) throw new Error(`Vorlage unbekannt: ${id}`);

  const ergebnis = await composeMockup({ vorlage: id, design: designBytes });

  const belegDatei = path.join(BELEG_DIR, `${vorlage.id}.png`);
  await writeFile(belegDatei, ergebnis.png);

  await sharp(ergebnis.png)
    .resize({ width: 700, withoutEnlargement: true })
    .png({ compressionLevel: 9 })
    .toFile(path.join(VORSCHAU_DIR, `${vorlage.id}-ergebnis.png`));

  await sharp(path.join(process.cwd(), 'public', 'mockup-vorlagen', vorlage.datei))
    .resize({ width: 700, withoutEnlargement: true })
    .png({ compressionLevel: 9 })
    .toFile(path.join(VORSCHAU_DIR, `${vorlage.id}-vorlage.png`));

  bericht.push({
    vorlage: vorlage.id,
    design: path.basename(DESIGN),
    abdeckung: Math.round(ergebnis.abdeckung * 1000) / 10,
    flaechePx: ergebnis.flaechePx,
    ausgabe: `${ergebnis.breite} × ${ergebnis.hoehe}`,
    beleg: belegDatei,
    bytes: ergebnis.png.length,
  });
}

console.log(JSON.stringify(bericht, null, 2));
