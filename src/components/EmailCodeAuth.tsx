// Eigenes E-Mail-Code-Formular direkt unter dem Google-Button (Owner-Entscheid
// 2026-12-30). Nutzt den Clerk-Code-Flow direkt statt der Clerk-Fertigkeit:
//
//   Anmeldung:  signIn.create({ identifier }) → prepareFirstFactor email_code
//               → attemptFirstFactor({ strategy: 'email_code', code }) → setActive
//   Registrierung (kennt Clerk die E-Mail nicht):
//               signUp.create({ emailAddress })
//               → prepareEmailAddressVerification email_code
//               → attemptEmailAddressVerification({ code }) → setActive
//
// Turnstile: Clerk liest den Smart-Captcha-Container `#clerk-captcha` selbst
// (clerk-js: „Cannot initialize Smart CAPTCHA widget because the `clerk-captcha`
// DOM element was not found“) — das Element steht deshalb IMMER im Formular, in
// beiden Schritten (Anmeldung wie Code-Eingabe).
//
// Owner-Befund 30.12.: Auf /app/sign-in mit unbekannter E-Mail blieb „Code wird
// gesendet …" hängen. Ursache: clerk-js rendert sein Turnstile-Widget in
// `#clerk-captcha`, entfernt es nach dem Versuch wieder und lässt den Container
// mit leerem `cf-turnstile-response` zurück; der Wechsel Anmeldung → Registrierung
// wartete dann am Captcha. Deshalb bekommt JEDER Clerk-Aufruf einen frisch
// gemounteten Container (`key={captchaGen}`, per flushSync vor dem Aufruf), und
// jeder Aufruf hat ein Zeitlimit (CLERK_TIMEOUT_MS), damit der Knopf nie ewig
// auf „Code wird gesendet …" stehen bleibt. Die Fehleranzeige nennt den echten
// Clerk-Code (fehlerText).
//
// `fotopin`-Token aus der URL bleibt erhalten: nach der Anmeldung geht es zurück
// auf die Startseite zum eigenen Pin.
import { useAuth, useSignIn, useSignUp } from "@clerk/clerk-react";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "~/i18n";

/** Ein Foto-zu-Pin-Token (32 Hex-Zeichen) — siehe src/lib/foto-pin/grenzen.ts. */
const FOTOPIN_TOKEN_RE = /^[a-f0-9]{16,64}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Wie lange ein Clerk-Aufruf warten darf, bevor die Seite den Fehler zeigt.
 * Hängt das Turnstile-Widget, löst clerk-js sein Versprechen nie auf — vorher
 * blieb der Knopf dauerhaft auf „Code wird gesendet …" stehen.
 */
export const CLERK_TIMEOUT_MS = 20_000;

/** Fehler in Clerk-Form (`.errors[0].code`) — auch für unsere eigenen Fälle. */
function clerkFehler(code: string, message: string) {
  return { errors: [{ code, message }] };
}

/** Code UND Meldung aus einem geworfenen Clerk-Fehler (ClerkError.errors[0]). */
export function clerkFehlerInfo(err: unknown): { code: string | null; message: string | null } {
  const e = err as
    | {
        errors?: Array<{ code?: string; message?: string; longMessage?: string }>;
        message?: string;
      }
    | null
    | undefined;
  const erster = e && Array.isArray(e.errors) ? e.errors[0] : undefined;
  const code = erster?.code ?? null;
  const roh =
    erster?.longMessage ??
    erster?.message ??
    (typeof e?.message === "string" ? e.message : null);
  const message = roh ? String(roh).slice(0, 160) : null;
  return { code, message };
}

/** Clerk-Fehlercode aus einem geworfenen Fehler (ClerkError.errors[0].code). */
export function clerkFehlerCode(err: unknown): string | null {
  return clerkFehlerInfo(err).code;
}

/** Hängt ein Zeitlimit vor einen Clerk-Aufruf (das Captcha kann ewig warten). */
export function mitZeitlimit<T>(
  versprechen: Promise<T>,
  ms: number = CLERK_TIMEOUT_MS,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(clerkFehler("sign_in_timeout", `no answer within ${ms} ms`)),
      ms,
    );
    versprechen.then(
      (wert) => {
        clearTimeout(timer);
        resolve(wert);
      },
      (fehler) => {
        clearTimeout(timer);
        reject(fehler);
      },
    );
  });
}

/**
 * Fehlertext für die Anzeige. Gängige Clerk-Codes bekommen einen klaren Satz;
 * alles Unbekannte nennt den echten Code und die Meldung im Klartext — nie
 * wieder nur „Das hat nicht geklappt".
 */
export function fehlerText(err: unknown, t: Record<string, string>): string {
  const { code, message } = clerkFehlerInfo(err);
  const text = (key: string) => t[key] ?? "";
  switch (code) {
    case "form_code_incorrect":
    case "verification_failed":
    case "form_param_code_invalid":
    case "form_param_nil":
      return text("ecode_err_code");
    case "verification_expired":
    case "form_code_expired":
      return text("ecode_err_expired");
    case "too_many_requests":
    case "rate_limit_exceeded":
      return text("ecode_err_too_many");
    case "captcha_invalid":
    case "captcha_unavailable":
    case "captcha_error":
    case "captcha_missing_token":
      return text("ecode_err_captcha");
    case "sign_in_timeout":
      return text("ecode_err_timeout");
    case "form_identifier_invalid":
    case "form_param_format_invalid":
    case "form_param_missing":
    case "form_param_type_invalid":
      return text("ecode_err_email");
    case "form_identifier_not_found":
      return text("ecode_err_no_account");
    case "form_identifier_exists":
      return text("ecode_err_account_exists");
    case "session_exists":
    case "identifier_already_signed_in":
      return text("ecode_err_session_exists");
    case "clerk_not_loaded":
    case "email_code_not_supported":
      return text("ecode_err_unavailable");
    default: {
      if (!code && message && /fetch|network/i.test(message)) return text("ecode_err_network");
      const detail = [code, message].filter(Boolean).join(" · ");
      return detail ? `${text("ecode_err_generic")} (${detail})` : text("ecode_err_generic");
    }
  }
}

/**
 * Wohin nach erfolgreicher Anmeldung/Registrierung? Mit `?fotopin=<token>` auf
 * die Startseite zurück zum eigenen Pin (Download, 13 Tags, Etsy-Beschreibung),
 * sonst in die App.
 */
export function zielNachAnmeldung(): string {
  try {
    const token = new URLSearchParams(window.location.search).get("fotopin") ?? "";
    if (FOTOPIN_TOKEN_RE.test(token)) {
      return `/?fotopin=${encodeURIComponent(token)}#foto-pin`;
    }
  } catch {
    // kein window (SSR) → Standardziel
  }
  return "/app";
}

type Schritt = "email" | "code";
type Fluss = "sign-in" | "sign-up";
type Beschaeftigt = "none" | "email" | "code" | "google";

/**
 * Clerk verlangt in dieser Instanz ein Passwort (Dashboard-Einstellung
 * „Password required“). Der E-Mail-Code-Weg soll aber ohne Passwort gehen —
 * dann setzt der Code-Flow ein zufälliges, dem Nutzer unbekanntes Passwort.
 * Angemeldet wird immer über den E-Mail-Code; ein Passwort tippt niemand ein.
 */
function zufallsPasswort(): string {
  const zufall =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  return `${zufall.replace(/-/g, "")}Aa1!`;
}

export function EmailCodeAuth({ mode }: { mode: "sign-in" | "sign-up" }) {
  const { t } = useTranslation();
  const auth = useAuth();
  const navigate = useNavigate();
  const signInHook = useSignIn();
  const signUpHook = useSignUp();
  const isLoaded = signInHook.isLoaded && signUpHook.isLoaded;

  const [schritt, setSchritt] = useState<Schritt>("email");
  const [fluss, setFluss] = useState<Fluss>(mode === "sign-up" ? "sign-up" : "sign-in");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<Beschaeftigt>("none");
  const [fehler, setFehler] = useState<string | null>(null);
  const [ziel, setZiel] = useState("/app");
  const [captchaGen, setCaptchaGen] = useState(0);

  const texte = t as unknown as Record<string, string>;

  // Ziel erst nach dem Mount lesen (window gibt es beim Server-Rendern nicht).
  useEffect(() => {
    setZiel(zielNachAnmeldung());
  }, []);

  // Owner-Befund 30.12.: Wer schon angemeldet ist (bestehende Clerk-Session),
  // wird sofort in die App weitergeleitet — die rote Meldung „Du bist schon
  // angemeldet“ (session_exists) erscheint nie. fotopin-Token bleibt erhalten.
  useEffect(() => {
    if (auth.isLoaded && auth.isSignedIn) {
      navigate({ href: zielNachAnmeldung(), replace: true });
    }
  }, [auth.isLoaded, auth.isSignedIn, navigate]);

  /**
   * Clerk meldet `session_exists` / `identifier_already_signed_in`, wenn beim
   * Anmeldeversuch schon eine Session besteht: dann weiterleiten statt eine
   * Fehlermeldung zu zeigen. Liefert true, wenn weitergeleitet wurde.
   */
  function weiterWennSchonAngemeldet(err: unknown): boolean {
    const code = clerkFehlerCode(err);
    if (code === "session_exists" || code === "identifier_already_signed_in") {
      navigate({ href: zielNachAnmeldung(), replace: true });
      return true;
    }
    return false;
  }

  /**
   * Frischen Captcha-Container für den nächsten Clerk-Aufruf mounten: React
   * ersetzt das `#clerk-captcha`-Element (neuer `key`), damit Turnstile in
   * einem leeren Container neu startet. flushSync ist Pflicht — der neue
   * Container muss im DOM stehen, BEVOR clerk-js ihn sucht (sonst rendert
   * clerk in das alte Element, das gleich darauf verschwindet).
   */
  function captchaFrisch() {
    if (typeof document === "undefined") return;
    flushSync(() => setCaptchaGen((g) => g + 1));
  }

  async function anmeldungStarten(wert: string): Promise<void> {
    if (!signInHook.isLoaded) throw clerkFehler("clerk_not_loaded", "clerk_not_loaded");
    const versuch = await signInHook.signIn.create({ identifier: wert });
    const faktor = versuch.supportedFirstFactors?.find(
      (f) => f.strategy === "email_code",
    ) as { emailAddressId?: string } | undefined;
    if (!faktor?.emailAddressId) {
      throw clerkFehler("email_code_not_supported", "email_code_not_supported");
    }
    await signInHook.signIn.prepareFirstFactor({
      strategy: "email_code",
      emailAddressId: faktor.emailAddressId,
    });
  }

  async function registrierungStarten(wert: string): Promise<void> {
    if (!signUpHook.isLoaded) throw clerkFehler("clerk_not_loaded", "clerk_not_loaded");
    await signUpHook.signUp.create({ emailAddress: wert });
    await signUpHook.signUp.prepareEmailAddressVerification({
      strategy: "email_code",
    });
  }

  /**
   * Code anfordern: je nach Seite erst der eine Weg, bei Bedarf der andere.
   * Vor JEDEM Clerk-Aufruf ein frischer Captcha-Container — auch vor dem
   * Wechsel Anmeldung → Registrierung (und umgekehrt).
   */
  async function codeAnfordern(wert: string): Promise<void> {
    if (mode === "sign-up") {
      try {
        captchaFrisch();
        await mitZeitlimit(registrierungStarten(wert));
        setFluss("sign-up");
      } catch (err) {
        if (clerkFehlerCode(err) === "form_identifier_exists") {
          captchaFrisch();
          await mitZeitlimit(anmeldungStarten(wert));
          setFluss("sign-in");
        } else {
          throw err;
        }
      }
    } else {
      try {
        captchaFrisch();
        await mitZeitlimit(anmeldungStarten(wert));
        setFluss("sign-in");
      } catch (err) {
        if (clerkFehlerCode(err) === "form_identifier_not_found") {
          captchaFrisch();
          await mitZeitlimit(registrierungStarten(wert));
          setFluss("sign-up");
        } else {
          throw err;
        }
      }
    }
  }

  async function emailAbsenden(e: FormEvent) {
    e.preventDefault();
    if (busy !== "none" || !isLoaded) return;
    const wert = email.trim();
    if (!EMAIL_RE.test(wert)) {
      setFehler(t.ecode_err_email);
      return;
    }
    setFehler(null);
    setBusy("email");
    try {
      await codeAnfordern(wert);
      setCode("");
      setSchritt("code");
    } catch (err) {
      if (weiterWennSchonAngemeldet(err)) return;
      setFehler(fehlerText(err, texte));
    } finally {
      setBusy("none");
    }
  }

  async function codeAbsenden(e: FormEvent) {
    e.preventDefault();
    if (busy !== "none" || !isLoaded) return;
    const wert = code.replace(/\D/g, "");
    if (wert.length !== 6) {
      setFehler(t.ecode_err_code);
      return;
    }
    setFehler(null);
    setBusy("code");
    try {
      captchaFrisch();
      if (fluss === "sign-in") {
        if (!signInHook.isLoaded) return;
        const ergebnis = await mitZeitlimit(
          signInHook.signIn.attemptFirstFactor({
            strategy: "email_code",
            code: wert,
          }),
        );
        if (ergebnis.status === "complete" && ergebnis.createdSessionId) {
          await signInHook.setActive({
            session: ergebnis.createdSessionId,
            redirectUrl: ziel,
          });
          return;
        }
        setFehler(t.ecode_err_incomplete);
      } else {
        if (!signUpHook.isLoaded) return;
        let ergebnis = await mitZeitlimit(
          signUpHook.signUp.attemptEmailAddressVerification({
            code: wert,
          }),
        );
        const fehlende = (ergebnis as { missingFields?: string[] }).missingFields ?? [];
        if (ergebnis.status === "missing_requirements" && fehlende.includes("password")) {
          ergebnis = await mitZeitlimit(
            signUpHook.signUp.update({ password: zufallsPasswort() }),
          );
        }
        if (ergebnis.status === "complete" && ergebnis.createdSessionId) {
          await signUpHook.setActive({
            session: ergebnis.createdSessionId,
            redirectUrl: ziel,
          });
          return;
        }
        setFehler(t.ecode_err_incomplete);
      }
    } catch (err) {
      if (weiterWennSchonAngemeldet(err)) return;
      setFehler(fehlerText(err, texte));
    } finally {
      setBusy("none");
    }
  }

  async function googleKlick() {
    if (busy !== "none" || !isLoaded) return;
    setFehler(null);
    setBusy("google");
    try {
      const redirectUrl =
        mode === "sign-up" ? "/app/sign-up/sso-callback" : "/app/sign-in/sso-callback";
      if (mode === "sign-up" && signUpHook.isLoaded) {
        await signUpHook.signUp.authenticateWithRedirect({
          strategy: "oauth_google",
          redirectUrl,
          redirectUrlComplete: ziel,
        });
      } else if (signInHook.isLoaded) {
        await signInHook.signIn.authenticateWithRedirect({
          strategy: "oauth_google",
          redirectUrl,
          redirectUrlComplete: ziel,
        });
      }
    } catch (err) {
      if (weiterWennSchonAngemeldet(err)) {
        setBusy("none");
        return;
      }
      setFehler(fehlerText(err, texte));
      setBusy("none");
    }
  }

  async function codeErneutSenden() {
    if (busy !== "none" || !isLoaded) return;
    setFehler(null);
    setBusy("email");
    try {
      await codeAnfordern(email.trim());
    } catch (err) {
      if (weiterWennSchonAngemeldet(err)) return;
      setFehler(fehlerText(err, texte));
    } finally {
      setBusy("none");
    }
  }

  function andereEmail() {
    if (busy !== "none") return;
    setFehler(null);
    setCode("");
    setSchritt("email");
  }

  const titel = mode === "sign-up" ? t.ecode_title_sign_up : t.ecode_title_sign_in;
  const andererWeg =
    mode === "sign-up" ? (
      <a href="/app/sign-in" className="font-semibold text-blue-600 hover:text-blue-700">
        {t.ecode_switch_to_sign_in}
      </a>
    ) : (
      <a href="/app/sign-up" className="font-semibold text-blue-600 hover:text-blue-700">
        {t.ecode_switch_to_sign_up}
      </a>
    );

  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-6 shadow-xl">
      <h1 className="text-center text-xl font-extrabold text-gray-900">{titel}</h1>
      <p className="mt-1 text-center text-sm text-gray-500">{t.ecode_subtitle}</p>

      {/* Google-Button */}
      <button
        type="button"
        onClick={googleKlick}
        disabled={!isLoaded || busy !== "none"}
        data-testid="email-code-google"
        className="mt-5 flex w-full items-center justify-center gap-3 rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-800 shadow-sm transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M23.5 12.3c0-.9-.1-1.5-.2-2.2H12v4.1h6.6c-.1 1.1-.8 2.7-2.4 3.8l-.1.1 3.5 2.7.2.1c2.2-2.1 3.7-5.1 3.7-8.6z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5l-.1.1-3.6 2.8-.1.1C3.3 21.3 7.3 24 12 24z"
          />
          <path
            fill="#FBBC05"
            d="M5.2 14.4c-.3-.8-.4-1.6-.4-2.4s.2-1.7.4-2.4v-.2L1.5 6.6l-.1.1C.5 8.4 0 10.1 0 12s.5 3.6 1.4 5.3l3.8-2.9z"
          />
          <path
            fill="#EA4335"
            d="M12 4.7c2.3 0 3.8 1 4.7 1.8l3.4-3.3C18 1.2 15.2 0 12 0 7.3 0 3.3 2.7 1.4 6.7l3.8 2.9C6.1 6.8 8.8 4.7 12 4.7z"
          />
        </svg>
        {busy === "google" ? t.ecode_google_busy : t.ecode_google}
      </button>

      <div className="my-5 flex items-center gap-3 text-xs text-gray-400">
        <span className="h-px flex-1 bg-gray-200" />
        {t.ecode_or}
        <span className="h-px flex-1 bg-gray-200" />
      </div>

      {/* Turnstile: Clerk rendert den Smart-Captcha-Widget in dieses Element —
          in beiden Schritten, und für jeden neuen Versuch frisch gemountet. */}
      <div id="clerk-captcha" key={captchaGen} />

      {schritt === "email" ? (
        <form onSubmit={emailAbsenden} noValidate>
          <label
            htmlFor="email-code-email"
            className="block text-sm font-medium text-gray-700"
          >
            {t.ecode_email_label}
          </label>
          <input
            id="email-code-email"
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder={t.ecode_email_placeholder}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy !== "none"}
            className="mt-1.5 w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-sm text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-gray-50"
          />
          {fehler ? (
            <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {fehler}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={!isLoaded || busy !== "none"}
            data-testid="email-code-send"
            className="mt-4 w-full rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:from-blue-700 hover:to-purple-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy === "email" ? t.ecode_sending : t.ecode_send_code}
          </button>
        </form>
      ) : (
        <form onSubmit={codeAbsenden} noValidate>
          <p className="text-sm text-gray-600">
            {t.ecode_code_hint.replace("%s", email.trim())}
          </p>
          <label
            htmlFor="email-code-code"
            className="mt-4 block text-sm font-medium text-gray-700"
          >
            {t.ecode_code_label}
          </label>
          <input
            id="email-code-code"
            name="code"
            type="text"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            placeholder={t.ecode_code_placeholder}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            disabled={busy !== "none"}
            className="mt-1.5 w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-center text-lg font-semibold tracking-[0.4em] text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-gray-50"
          />
          {fehler ? (
            <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {fehler}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={!isLoaded || busy !== "none"}
            data-testid="email-code-verify"
            className="mt-4 w-full rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:from-blue-700 hover:to-purple-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy === "code"
              ? t.ecode_verifying
              : mode === "sign-up"
                ? t.ecode_verify_sign_up
                : t.ecode_verify}
          </button>
          <div className="mt-4 flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={codeErneutSenden}
              disabled={busy !== "none"}
              className="font-medium text-blue-600 hover:text-blue-700 disabled:opacity-60"
            >
              {t.ecode_resend}
            </button>
            <button
              type="button"
              onClick={andereEmail}
              disabled={busy !== "none"}
              className="font-medium text-gray-500 hover:text-gray-700 disabled:opacity-60"
            >
              {t.ecode_change_email}
            </button>
          </div>
        </form>
      )}

      <p className="mt-5 text-center text-sm text-gray-500">{andererWeg}</p>
    </div>
  );
}
