// Patch: zwei fehlende i18n-Schlüssel für den Galerie-Fehlerzustand (Live-Fund 2026-10-20).
import { readFileSync, writeFileSync } from 'node:fs';

const dePath = 'src/i18n/de.ts';
const enPath = 'src/i18n/en.ts';

const deOld = "  image_studio_saved_download_failed: 'Download fehlgeschlagen — bitte erneut versuchen.',";
const deNew = deOld + "\n" +
  "  // Live-Fund 2026-10-20: ein endgültiger Ladefehler darf nicht als „keine Bilder\" erscheinen.\n" +
  "  image_studio_saved_load_failed: 'Die gespeicherten Bilder konnten nicht geladen werden. Deine Bilder sind nicht verloren — bitte noch einmal versuchen.',\n" +
  "  image_studio_saved_load_retry: 'Erneut versuchen',";

const enOld = "  image_studio_saved_download_failed: 'Download failed — please try again.',";
const enNew = enOld + "\n" +
  "  // Live finding 2026-10-20: a final load failure must not look like \"no images\".\n" +
  "  image_studio_saved_load_failed: 'Your saved images could not be loaded. Your images are not lost — please try again.',\n" +
  "  image_studio_saved_load_retry: 'Try again',";

for (const [path, oldS, newS] of [[dePath, deOld, deNew], [enPath, enOld, enNew]] as const) {
  const src = readFileSync(path, 'utf8');
  const hits = src.split(oldS).length - 1;
  if (hits !== 1) throw new Error(`${path}: Anker ${hits}x gefunden (erwartet 1)`);
  writeFileSync(path, src.replace(oldS, newS));
  console.log(`${path}: Schlüssel ergänzt`);
}
