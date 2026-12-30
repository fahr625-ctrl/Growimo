// Patch: neue Fehlertexte für das E-Mail-Code-Formular (Owner-Befund 30.12.:
// Fehleranzeige nennt den echten Clerk-Grund). Einmalig ausführen:
//   bun scripts/_email-code-fallback-i18n.patch.ts
import { readFileSync, writeFileSync } from 'node:fs';

const DE = `  ecode_err_no_account: 'Zu dieser E-Mail-Adresse gibt es noch kein Konto.',
  ecode_err_account_exists:
    'Zu dieser E-Mail-Adresse gibt es schon ein Konto. Bitte melde dich an.',
  ecode_err_session_exists: 'Du bist schon angemeldet. Bitte lade die Seite neu.',
  ecode_err_network:
    'Keine Verbindung zur Anmeldung. Bitte prüfe deine Internetverbindung und versuche es erneut.',
  ecode_err_unavailable:
    'Die Anmeldung ist gerade nicht verfügbar. Bitte lade die Seite neu.',
  ecode_err_timeout:
    'Die Anmeldung hat nicht geantwortet. Bitte lade die Seite neu und versuche es noch einmal.',
`;

const EN = `  ecode_err_no_account: 'There is no account for this email address yet.',
  ecode_err_account_exists:
    'An account already exists for this email address. Please sign in.',
  ecode_err_session_exists: 'You are already signed in. Please reload the page.',
  ecode_err_network:
    'No connection to sign-in. Please check your internet connection and try again.',
  ecode_err_unavailable: 'Sign-in is currently unavailable. Please reload the page.',
  ecode_err_timeout:
    'Sign-in did not respond. Please reload the page and try again.',
`;

function patch(file: string, block: string, anchor: string) {
  const src = readFileSync(file, 'utf8');
  if (src.includes('ecode_err_no_account')) {
    console.log(`${file}: already patched`);
    return;
  }
  const i = src.indexOf(anchor);
  if (i < 0) throw new Error(`${file}: anchor not found`);
  writeFileSync(file, src.slice(0, i) + block + src.slice(i));
  console.log(`${file}: patched`);
}

patch('src/i18n/de.ts', DE, "  ecode_switch_to_sign_up: 'Noch kein Konto? Jetzt registrieren',");
patch('src/i18n/en.ts', EN, "  ecode_switch_to_sign_up: 'No account yet? Sign up',");
