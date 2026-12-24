// Einmal-Patch (Owner-Auftrag 2026-12-24): neue i18n-Schlüssel für die
// Lead-Capture-Änderung an der Foto-zu-Pin-Box + Vertrauens-Box.
import { readFileSync, writeFileSync } from 'node:fs';

const DE_FP_ANCHOR = "  fp_wasserzeichen: 'Mit dezentem growimo.app-Hinweis im Bild.',\n";
const DE_FP_NEU = `  fp_download_gesperrt: 'Pin herunterladen (nach Registrierung)',
  fp_tags_title: 'Etsy-Tags (Kostprobe)',
  fp_tags_probe:
    'Kostprobe: 3 von 13 Etsy-Tags. Alle 13 Tags und die Etsy-Beschreibung schaltest du mit einem kostenlosen Konto frei.',
  fp_tags_alle: 'Alle 13 Etsy-Tags',
  fp_tags_copy: 'Kopieren',
  fp_tags_copy_all: 'Alle 13 Tags kopieren',
  fp_tags_copied: 'Kopiert!',
  fp_tags_copy_fehler: 'Kopieren war nicht möglich – bitte markieren und von Hand kopieren.',
  fp_beschreibung_title: 'Etsy-Beschreibung',
  fp_beschreibung_copy: 'Beschreibung kopieren',
  fp_freigabe_titel: 'Freigeschaltet – hier ist dein Pin',
  fp_freigabe_download: 'Pin herunterladen',
  fp_freigabe_paket: 'Mit diesem Foto ins 1-Klick-Paket',
  fp_lead_title: 'Dein Pin & 13 Etsy-Tags sind fertig! ✨',
  fp_lead_button: 'Jetzt kostenloses Konto erstellen & sofort herunterladen →',
  fp_lead_note: '100 % kostenlos · Keine Kreditkarte nötig · Inkl. 3 Gratis-Generierungen',
`;

const EN_FP_ANCHOR = "  fp_wasserzeichen: 'With a discreet growimo.app note in the image.',\n";
const EN_FP_NEU = `  fp_download_gesperrt: 'Download pin (after registration)',
  fp_tags_title: 'Etsy tags (preview)',
  fp_tags_probe:
    'Preview: 3 of 13 Etsy tags. All 13 tags and the Etsy description unlock with a free account.',
  fp_tags_alle: 'All 13 Etsy tags',
  fp_tags_copy: 'Copy',
  fp_tags_copy_all: 'Copy all 13 tags',
  fp_tags_copied: 'Copied!',
  fp_tags_copy_fehler: 'Copy was not possible – please select and copy manually.',
  fp_beschreibung_title: 'Etsy description',
  fp_beschreibung_copy: 'Copy description',
  fp_freigabe_titel: 'Unlocked – here is your pin',
  fp_freigabe_download: 'Download pin',
  fp_freigabe_paket: 'Use this photo in the 1-click package',
  fp_lead_title: 'Your pin & 13 Etsy tags are ready! ✨',
  fp_lead_button: 'Create your free account now & download instantly →',
  fp_lead_note: '100 % free · No credit card required · Includes 3 free generations',
`;

const DE_TRUST_ANCHOR =
  "  lp_footer_disclaimer:\n    'KI-generierte Texte können Fehler enthalten. Prüfe sie vor der Veröffentlichung.',\n";
const DE_TRUST_NEU = `${DE_TRUST_ANCHOR}  lp_trust_text:
    'Entwickelt mit ❤️ in Norddeutschland speziell für kleine Kreativ- & Etsy-Shops im DACH-Raum. DSGVO-konform & ohne versteckte Abo-Fallen.',
`;

const EN_TRUST_ANCHOR =
  "  lp_footer_disclaimer:\n    'AI-generated copy can contain mistakes. Check it before you publish.',\n";
const EN_TRUST_NEU = `${EN_TRUST_ANCHOR}  lp_trust_text:
    'Built with ❤️ in northern Germany specifically for small creative & Etsy shops in the DACH region. GDPR-compliant & without hidden subscription traps.',
`;

function patche(pfad: string, paare: [string, string][]): void {
  let text = readFileSync(pfad, 'utf8');
  for (const [anchor, neu] of paare) {
    if (text.includes('fp_lead_title') && anchor.includes('fp_wasserzeichen')) {
      console.log(`${pfad}: fp_lead_title schon da — übersprungen`);
      continue;
    }
    if (text.includes('lp_trust_text') && anchor.includes('lp_footer_disclaimer')) {
      console.log(`${pfad}: lp_trust_text schon da — übersprungen`);
      continue;
    }
    const treffer = text.split(anchor).length - 1;
    if (treffer !== 1) throw new Error(`${pfad}: Anker ${treffer}× gefunden (erwartet 1): ${anchor.slice(0, 40)}`);
    text = text.replace(anchor, neu);
  }
  writeFileSync(pfad, text);
  console.log(`${pfad}: gepatcht`);
}

patche('src/i18n/de.ts', [
  [DE_FP_ANCHOR, DE_FP_ANCHOR + DE_FP_NEU],
  [DE_TRUST_ANCHOR, DE_TRUST_NEU],
]);
patche('src/i18n/en.ts', [
  [EN_FP_ANCHOR, EN_FP_ANCHOR + EN_FP_NEU],
  [EN_TRUST_ANCHOR, EN_TRUST_NEU],
]);
