// tmp patch: package auto-save i18n keys (de/en)
import { readFileSync, writeFileSync } from 'fs';

function patch(path: string, oldStr: string, newStr: string) {
  const src = readFileSync(path, 'utf8');
  if (!src.includes(oldStr)) {
    console.log('MISS in', path);
    process.exit(1);
  }
  if (src.includes(newStr.split('\n')[1])) {
    console.log('ALREADY in', path);
    return;
  }
  writeFileSync(path, src.replace(oldStr, newStr));
  console.log('OK', path);
}

const deOld = [
  "  package_save_project: '💾 Als Projekt speichern',",
  "  package_saved_link: '✓ Zum Projekt',",
].join('\n');
const deNew = [
  "  package_save_project: '💾 Als Projekt speichern',",
  "  package_saved_done: '✓ Gespeichert',",
  "  package_autosaved: '✅ Automatisch gespeichert',",
  "  package_autosaving: '⏳ Wird automatisch gespeichert…',",
  "  package_last_saved_title: '✅ Letztes Paket automatisch gespeichert',",
  "  package_saved_link: '✓ Zum Projekt',",
].join('\n');

const enOld = [
  "  package_save_project: '💾 Save as project',",
  "  package_saved_link: '✓ Go to project',",
].join('\n');
const enNew = [
  "  package_save_project: '💾 Save as project',",
  "  package_saved_done: '✓ Saved',",
  "  package_autosaved: '✅ Saved automatically',",
  "  package_autosaving: '⏳ Saving automatically…',",
  "  package_last_saved_title: '✅ Last package saved automatically',",
  "  package_saved_link: '✓ Go to project',",
].join('\n');

patch('src/i18n/de.ts', deOld, deNew);
patch('src/i18n/en.ts', enOld, enNew);
