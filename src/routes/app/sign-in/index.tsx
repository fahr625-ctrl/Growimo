import { ROBOTS_PUBLIC, seoHead } from "~/lib/seo";
import { createFileRoute } from "@tanstack/react-router";
import { SignIn, useAuth } from "@clerk/clerk-react";
import { isClerkConfigured } from "~/auth/middleware";
import { useEffect, useState } from "react";
import { useTranslation } from "~/i18n";

// Beta-Ende (Owner 2026-10-08): der Beta-Hinweis (BetaRegisteredNotice für
// „?beta=registered“) ist entfernt — es gibt keinen Beta-Anmeldeweg mehr, über
// den dieses Flag noch gesetzt werden könnte.

/** Wie lange die Anmeldeseite auf clerk-js wartet, bevor sie den Fehler zeigt. */
export const SIGN_IN_LOAD_TIMEOUT_MS = 10_000;

export const Route = createFileRoute("/app/sign-in/")({
  head: () => seoHead({ titleKey: 'meta_app_sign_in_title', robots: ROBOTS_PUBLIC }),
  component: SignInPage,
});

function SignInPage() {
  useEffect(() => {
    try { localStorage.setItem('growimo_pending_track', 'signin'); } catch {}
  }, []);

  if (!isClerkConfigured()) {
    return (
      <div className="rounded-2xl border border-gray-200 bg-white p-8 text-center shadow-sm">
        <h2 className="text-xl font-bold text-gray-900">
          Authentifizierung nicht konfiguriert
        </h2>
        <p className="mt-2 text-sm text-gray-500">
          Setze Clerk-Umgebungsvariablen, um die Anmeldung zu aktivieren.
        </p>
      </div>
    );
  }

  return <SignInWithLoadGuard />;
}

/**
 * <SignIn> zeigt ohne geladenes clerk-js nur seine eigene Ladeanimation — und die
 * blieb bei fehlgeschlagenem Laden für immer stehen (kein Text, kein Ausweg).
 * Nach SIGN_IN_LOAD_TIMEOUT_MS ohne `isLoaded` tritt ein ehrlicher Fehlerzustand
 * an seine Stelle: ein verständlicher Satz und ein Knopf, der die Seite neu lädt.
 */
function SignInWithLoadGuard() {
  const { t } = useTranslation();
  const { isLoaded } = useAuth();
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (isLoaded) {
      setTimedOut(false);
      return;
    }
    const timer = setTimeout(() => setTimedOut(true), SIGN_IN_LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [isLoaded]);

  if (timedOut && !isLoaded) {
    return (
      <div
        data-testid="sign-in-load-timeout"
        className="mx-auto max-w-sm rounded-2xl border border-gray-200 bg-white p-6 text-center shadow-sm"
      >
        <p className="text-base font-semibold text-gray-900">{t.gate_slow_title}</p>
        <p className="mt-2 text-sm leading-relaxed text-gray-500">{t.gate_slow_text}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-5 w-full rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:from-blue-700 hover:to-purple-700"
        >
          {t.common_reload}
        </button>
      </div>
    );
  }

  return (
    <>
      <SignIn
        routing="path"
        path="/app/sign-in"
        signUpUrl="/app/sign-up"
        fallbackRedirectUrl="/app"
      />
    </>
  );
}
