// tmp patch 2: persistPackage/handleSaveProject VOR handleGenerate verschieben
// (sonst TS2448/TS2454 „used before its declaration" — block-scoped const).
import { readFileSync, writeFileSync } from 'fs';
const P = 'src/routes/app/package.tsx';
let s = readFileSync(P, 'utf8');

const START = '  // ── Speichern (manuell UND automatisch — derselbe Pfad) ────────────────────';
const END = '  // ── F2: apply improved asset to state + persisted project ───────────────';
const ANCHOR = '  // ── Generate the package ────────────────────────────────────────────────';

const iStart = s.indexOf(START);
const iEnd = s.indexOf(END);
const iAnchor = s.indexOf(ANCHOR);
if (iStart < 0 || iEnd < 0 || iAnchor < 0 || iEnd < iStart) {
  console.log('FAIL markers', iStart, iEnd, iAnchor);
  process.exit(1);
}
if (iAnchor > iStart) {
  console.log('SKIP: already before handleGenerate');
  process.exit(0);
}
const block = s.slice(iStart, iEnd);
s = s.slice(0, iStart) + s.slice(iEnd);
const anchor2 = s.indexOf(ANCHOR);
if (anchor2 < 0) {
  console.log('FAIL anchor after removal');
  process.exit(1);
}
s = s.slice(0, anchor2) + block + s.slice(anchor2);
writeFileSync(P, s);
console.log('MOVED', block.length, 'chars; file', s.length);
const iPersist = s.indexOf('const persistPackage = useCallback');
const iGen = s.indexOf('const handleGenerate = useCallback');
console.log('order ok:', iPersist > 0 && iGen > iPersist);
