import { readFileSync, writeFileSync } from 'node:fs';

const DE = `  // ── E-Mail-Code-Formular (/app/sign-in, /app/sign-up) ────────────────────────
  ecode_title_sign_in: 'Anmelden',
  ecode_title_sign_up: 'Konto erstellen',
  ecode_subtitle: 'Mit Google oder per E-Mail-Code – ohne Passwort.',
  ecode_google: 'Weiter mit Google',
  ecode_google_busy: 'Weiterleitung zu Google …',
  ecode_or: 'oder',
  ecode_email_label: 'E-Mail-Adresse',
  ecode_email_placeholder: 'name@beispiel.de',
  ecode_send_code: 'Code per E-Mail senden',
  ecode_sending: 'Code wird gesendet …',
  ecode_code_label: '6-stelliger Code',
  ecode_code_hint: 'Wir haben einen 6-stelligen Code an %s geschickt. Gib ihn hier ein.',
  ecode_code_placeholder: '123456',
  ecode_verify: 'Anmelden',
  ecode_verify_sign_up: 'Konto erstellen',
  ecode_verifying: 'Wird geprüft …',
  ecode_resend: 'Code erneut senden',
  ecode_change_email: 'Andere E-Mail-Adresse',
  ecode_err_email: 'Bitte gib eine gültige E-Mail-Adresse ein.',
  ecode_err_code: 'Der Code stimmt nicht. Bitte prüfe den Code aus der E-Mail.',
  ecode_err_expired: 'Der Code ist abgelaufen. Bitte fordere einen neuen Code an.',
  ecode_err_too_many: 'Zu viele Versuche. Bitte warte kurz und versuche es erneut.',
  ecode_err_captcha: 'Die Sicherheitsprüfung ist fehlgeschlagen. Bitte lade die Seite neu.',
  ecode_err_generic: 'Das hat nicht geklappt. Bitte versuche es erneut.',
  ecode_err_incomplete:
    'Die Anmeldung konnte nicht abgeschlossen werden. Bitte versuche es erneut.',
  ecode_switch_to_sign_up: 'Noch kein Konto? Jetzt registrieren',
  ecode_switch_to_sign_in: 'Schon registriert? Anmelden',
`;

const EN = `  // ── Email-code form (/app/sign-in, /app/sign-up) ─────────────────────────────
  ecode_title_sign_in: 'Sign in',
  ecode_title_sign_up: 'Create your account',
  ecode_subtitle: 'With Google or an email code – no password needed.',
  ecode_google: 'Continue with Google',
  ecode_google_busy: 'Redirecting to Google …',
  ecode_or: 'or',
  ecode_email_label: 'Email address',
  ecode_email_placeholder: 'name@example.com',
  ecode_send_code: 'Send code by email',
  ecode_sending: 'Sending code …',
  ecode_code_label: '6-digit code',
  ecode_code_hint: 'We sent a 6-digit code to %s. Enter it here.',
  ecode_code_placeholder: '123456',
  ecode_verify: 'Sign in',
  ecode_verify_sign_up: 'Create account',
  ecode_verifying: 'Checking …',
  ecode_resend: 'Resend code',
  ecode_change_email: 'Use a different email',
  ecode_err_email: 'Please enter a valid email address.',
  ecode_err_code: 'The code is not correct. Please check the code in your email.',
  ecode_err_expired: 'The code has expired. Please request a new code.',
  ecode_err_too_many: 'Too many attempts. Please wait a moment and try again.',
  ecode_err_captcha: 'The security check failed. Please reload the page.',
  ecode_err_generic: 'That did not work. Please try again.',
  ecode_err_incomplete: 'Sign-in could not be completed. Please try again.',
  ecode_switch_to_sign_up: 'No account yet? Sign up',
  ecode_switch_to_sign_in: 'Already registered? Sign in',
`;

function patch(file: string, block: string, anchor: string) {
  const src = readFileSync(file, 'utf8');
  if (src.includes('ecode_title_sign_in')) {
    console.log(`${file}: already patched`);
    return;
  }
  const i = src.indexOf(anchor);
  if (i < 0) throw new Error(`${file}: anchor not found`);
  const end = src.indexOf('\n', i) + 1;
  writeFileSync(file, src.slice(0, end) + block + src.slice(end));
  console.log(`${file}: patched`);
}

patch('src/i18n/de.ts', DE, "auth_redirecting: 'Wird weitergeleitet...',");
patch('src/i18n/en.ts', EN, "auth_redirecting: 'Redirecting...',");
