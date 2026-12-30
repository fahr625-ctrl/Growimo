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
// DOM element was not found“) — das Element steht deshalb immer im Formular.
// `fotopin`-Token aus der URL bleibt erhalten: nach der Anmeldung geht es zurück
// auf die Startseite zum eigenen Pin.
import { useSignIn, useSignUp } from "@clerk/clerk-react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "~/i18n";

/** Ein Foto-zu-Pin-Token (32 Hex-Zeichen) — siehe src/lib/foto-pin/grenzen.ts. */
const FOTOPIN_TOKEN_RE = /^[a-f0-9]{16,64}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

/** Clerk-Fehlercode aus einem geworfenen Fehler (ClerkError.errors[0].code). */
export function clerkFehlerCode(err: unknown): string | null {
  const e = err as { errors?: Array<{ code?: string }> } | null | undefined;
  const erster = e && Array.isArray(e.errors) ? e.errors[0] : undefined;
  return erster?.code ?? null;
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

  // Ziel erst nach dem Mount lesen (window gibt es beim Server-Rendern nicht).
  useEffect(() => {
    setZiel(zielNachAnmeldung());
  }, []);

  function fehlerText(codeStr: string | null): string {
    switch (codeStr) {
      case "form_code_incorrect":
      case "verification_failed":
        return t.ecode_err_code;
      case "verification_expired":
        return t.ecode_err_expired;
      case "too_many_requests":
        return t.ecode_err_too_many;
      case "captcha_invalid":
      case "captcha_unavailable":
      case "captcha_error":
        return t.ecode_err_captcha;
      case "form_identifier_invalid":
      case "form_param_format_invalid":
      case "form_param_missing":
        return t.ecode_err_email;
      default:
        return t.ecode_err_generic;
    }
  }

  async function anmeldungStarten(wert: string): Promise<void> {
    if (!signInHook.isLoaded) throw new Error("clerk_not_loaded");
    const versuch = await signInHook.signIn.create({ identifier: wert });
    const faktor = versuch.supportedFirstFactors?.find(
      (f) => f.strategy === "email_code",
    ) as { emailAddressId?: string } | undefined;
    if (!faktor?.emailAddressId) throw new Error("email_code_not_supported");
    await signInHook.signIn.prepareFirstFactor({
      strategy: "email_code",
      emailAddressId: faktor.emailAddressId,
    });
  }

  async function registrierungStarten(wert: string): Promise<void> {
    if (!signUpHook.isLoaded) throw new Error("clerk_not_loaded");
    await signUpHook.signUp.create({ emailAddress: wert });
    await signUpHook.signUp.prepareEmailAddressVerification({
      strategy: "email_code",
    });
  }

  /** Code anfordern: je nach Seite erst der eine Weg, bei Bedarf der andere. */
  async function codeAnfordern(wert: string): Promise<void> {
    if (mode === "sign-up") {
      try {
        await registrierungStarten(wert);
        setFluss("sign-up");
      } catch (err) {
        if (clerkFehlerCode(err) === "form_identifier_exists") {
          await anmeldungStarten(wert);
          setFluss("sign-in");
        } else {
          throw err;
        }
      }
    } else {
      try {
        await anmeldungStarten(wert);
        setFluss("sign-in");
      } catch (err) {
        if (clerkFehlerCode(err) === "form_identifier_not_found") {
          await registrierungStarten(wert);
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
      setFehler(fehlerText(clerkFehlerCode(err)));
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
      if (fluss === "sign-in") {
        if (!signInHook.isLoaded) return;
        const ergebnis = await signInHook.signIn.attemptFirstFactor({
          strategy: "email_code",
          code: wert,
        });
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
        let ergebnis = await signUpHook.signUp.attemptEmailAddressVerification({
          code: wert,
        });
        const fehlende = (ergebnis as { missingFields?: string[] }).missingFields ?? [];
        if (ergebnis.status === "missing_requirements" && fehlende.includes("password")) {
          ergebnis = await signUpHook.signUp.update({ password: zufallsPasswort() });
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
      setFehler(fehlerText(clerkFehlerCode(err)));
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
      setFehler(fehlerText(clerkFehlerCode(err)));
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
      setFehler(fehlerText(clerkFehlerCode(err)));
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
          {/* Turnstile: Clerk rendert den Smart-Captcha-Widget in dieses Element. */}
          <div id="clerk-captcha" />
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
