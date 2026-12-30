// Test: E-Mail-Code-Formular — Wechsel Anmeldung ↔ Registrierung mit frischem
// Captcha-Container und Fehleranzeige mit echtem Clerk-Grund (Owner-Befund 30.12.:
// /app/sign-in mit unbekannter E-Mail blieb auf „Code wird gesendet …" hängen,
// weil clerk-js am leeren #clerk-captcha wartete; Fehler zeigten nur den
// generischen Satz).
// Usage: bun email-code-auth-test.ts
import { readFileSync } from 'node:fs';
import { de } from './src/i18n/de';
import { en } from './src/i18n/en';
import {
  CLERK_TIMEOUT_MS,
  clerkFehlerCode,
  clerkFehlerInfo,
  fehlerText,
  mitZeitlimit,
} from './src/components/EmailCodeAuth';

let failures = 0;
const checks: { name: string; ok: boolean }[] = [];
function check(name: string, ok: boolean, detail = ''): void {
  checks.push({ name, ok });
  if (ok) console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const src = readFileSync(new URL('./src/components/EmailCodeAuth.tsx', import.meta.url), 'utf8');
const D = de as unknown as Record<string, string>;
const E = en as unknown as Record<string, string>;

// ── 1) Captcha-Container: immer da, für jeden Versuch frisch gemountet ───────
const captchaDIVs = [...src.matchAll(/id="clerk-captcha"/g)];
check('genau EIN #clerk-captcha-Element im Formular', captchaDIVs.length === 1, String(captchaDIVs.length));
check(
  'Captcha-Container mit key={captchaGen} (Remount je Versuch)',
  /<div id="clerk-captcha" key=\{captchaGen\} \/>/.test(src),
);
// Das Element steht VOR der schritt-Verzweigung → in beiden Schritten vorhanden.
const captchaPos = src.indexOf('id="clerk-captcha"');
const schrittPos = src.indexOf('{schritt === "email" ? (');
check(
  'Captcha-Container steht außerhalb der schritt-Verzweigung (auch im Code-Schritt)',
  captchaPos > 0 && schrittPos > captchaPos,
);
check(
  'captchaFrisch() nutzt flushSync (neuer Container steht VOR dem Clerk-Aufruf)',
  /flushSync\(\(\) => setCaptchaGen\(\(g\) => g \+ 1\)\)/.test(src),
);

// Vor jedem Clerk-Aufruf: erst captchaFrisch(), dann der Aufruf.
const anforderung = src.slice(src.indexOf('async function codeAnfordern'), src.indexOf('async function emailAbsenden'));
const frischVorAufruf = (block: string, aufruf: string) => {
  const i = block.indexOf(aufruf);
  if (i < 0) return false;
  const davor = block.slice(Math.max(0, i - 400), i);
  return /captchaFrisch\(\);\s*$/.test(davor.trimEnd()) || /captchaFrisch\(\);\s*\n\s*await/.test(davor);
};
check(
  'sign-in → sign-up: captchaFrisch() vor anmeldungStarten UND vor registrierungStarten',
  frischVorAufruf(anforderung, 'mitZeitlimit(anmeldungStarten(wert))') &&
    frischVorAufruf(anforderung, 'mitZeitlimit(registrierungStarten(wert))'),
);
const anforderungSignUp = anforderung.slice(0, anforderung.indexOf('} else {'));
check(
  'sign-up → sign-in: captchaFrisch() vor registrierungStarten UND vor anmeldungStarten',
  /captchaFrisch\(\);\s*\n\s*await mitZeitlimit\(registrierungStarten\(wert\)\)/.test(anforderungSignUp) &&
    /captchaFrisch\(\);\s*\n\s*await mitZeitlimit\(anmeldungStarten\(wert\)\)/.test(anforderungSignUp),
);
check(
  'Wechsel bleibt automatisch: form_identifier_not_found → Registrierung, form_identifier_exists → Anmeldung',
  src.includes('clerkFehlerCode(err) === "form_identifier_not_found"') &&
    src.includes('clerkFehlerCode(err) === "form_identifier_exists"'),
);
const codeAbsenden = src.slice(src.indexOf('async function codeAbsenden'), src.indexOf('async function googleKlick'));
check(
  'Code-Prüfung: captchaFrisch() vor attemptFirstFactor/attemptEmailAddressVerification',
  /captchaFrisch\(\);/.test(codeAbsenden) &&
    codeAbsenden.indexOf('captchaFrisch()') < codeAbsenden.indexOf('attemptFirstFactor'),
);

// ── 2) Zeitlimit: Knopf bleibt nie ewig auf „Code wird gesendet …" ───────────
check('CLERK_TIMEOUT_MS gesetzt (20 s)', CLERK_TIMEOUT_MS === 20_000);
check(
  'jeder Clerk-Aufruf läuft durch mitZeitlimit()',
  (src.match(/await mitZeitlimit\(/g) ?? []).length >= 6,
  String((src.match(/await mitZeitlimit\(/g) ?? []).length),
);

const schnell = await mitZeitlimit(Promise.resolve('fertig'), 50);
check('mitZeitlimit: schnelles Versprechen kommt durch', schnell === 'fertig');
let timeoutCode: string | null = null;
try {
  await mitZeitlimit(new Promise(() => {}), 20);
} catch (err) {
  timeoutCode = clerkFehlerCode(err);
}
check('mitZeitlimit: hängender Aufruf bricht mit sign_in_timeout ab', timeoutCode === 'sign_in_timeout', String(timeoutCode));

// ── 3) Fehleranzeige nennt den echten Clerk-Grund ────────────────────────────
const fall = (code: string, message = 'Clerk message') => ({ errors: [{ code, message }] });
check('form_identifier_not_found → „kein Konto"', fehlerText(fall('form_identifier_not_found'), D) === D.ecode_err_no_account);
check('form_identifier_exists → „Konto existiert"', fehlerText(fall('form_identifier_exists'), D) === D.ecode_err_account_exists);
check('form_code_incorrect → Code falsch', fehlerText(fall('form_code_incorrect'), D) === D.ecode_err_code);
check('verification_expired → Code abgelaufen', fehlerText(fall('verification_expired'), D) === D.ecode_err_expired);
check('too_many_requests → zu viele Versuche', fehlerText(fall('too_many_requests'), D) === D.ecode_err_too_many);
check(
  'captcha_invalid / captcha_missing_token / captcha_error → Sicherheitsprüfung',
  ['captcha_invalid', 'captcha_missing_token', 'captcha_error', 'captcha_unavailable'].every(
    (c) => fehlerText(fall(c), D) === D.ecode_err_captcha,
  ),
);
check('sign_in_timeout → Zeitüberschreitung', fehlerText(fall('sign_in_timeout'), D) === D.ecode_err_timeout);
check('form_param_format_invalid → E-Mail ungültig', fehlerText(fall('form_param_format_invalid'), D) === D.ecode_err_email);
check('session_exists → schon angemeldet', fehlerText(fall('session_exists'), D) === D.ecode_err_session_exists);
check('Netzwerkfehler (Failed to fetch) → Verbindung', fehlerText(new TypeError('Failed to fetch'), D) === D.ecode_err_network);
check(
  'unbekannter Code → generischer Satz MIT Code und Meldung',
  fehlerText(fall('form_ganz_neu', 'Etwas ganz anderes'), D) === `${D.ecode_err_generic} (form_ganz_neu · Etwas ganz anderes)`,
  fehlerText(fall('form_ganz_neu', 'Etwas ganz anderes'), D),
);
check(
  'unbekannter Code ohne Meldung → Code in Klammern',
  fehlerText(fall('form_nur_code', ''), D) === `${D.ecode_err_generic} (form_nur_code)`,
  fehlerText(fall('form_nur_code', ''), D),
);
check('gar kein Fehlerobjekt → generischer Satz', fehlerText(null, D) === D.ecode_err_generic);
check(
  'EN: dieselben Codes, englischer Text',
  fehlerText(fall('form_identifier_not_found'), E) === E.ecode_err_no_account &&
    fehlerText(fall('sign_in_timeout'), E) === E.ecode_err_timeout,
);
check(
  'clerkFehlerInfo liest code UND message',
  (() => {
    const i = clerkFehlerInfo({ errors: [{ code: 'x_y', message: 'Klartext' }] });
    return i.code === 'x_y' && i.message === 'Klartext';
  })(),
);

// ── 4) i18n: neue Keys in DE und EN, keine Lücke ─────────────────────────────
const neueKeys = [
  'ecode_err_no_account',
  'ecode_err_account_exists',
  'ecode_err_session_exists',
  'ecode_err_network',
  'ecode_err_unavailable',
  'ecode_err_timeout',
];
check(
  'neue Fehler-Keys in DE und EN vorhanden',
  neueKeys.every((k) => typeof D[k] === 'string' && D[k].length > 0 && typeof E[k] === 'string' && E[k].length > 0),
);
check('de.ts und en.ts haben dieselben Schlüssel', Object.keys(de).length === Object.keys(en).length && Object.keys(de).every((k) => k in en));

console.log(failures === 0 ? '\nALLES GRUEN' : `\n${failures} FEHLER`);
process.exit(failures === 0 ? 0 : 1);
