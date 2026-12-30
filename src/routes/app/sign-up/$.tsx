import { ROBOTS_PUBLIC, seoHead } from "~/lib/seo";
import { createFileRoute, useRouterState } from "@tanstack/react-router";
import { AuthenticateWithRedirectCallback } from "@clerk/clerk-react";
import { isClerkConfigured } from "~/auth/middleware";
import { useEffect, useState } from "react";
import { EmailCodeAuth, zielNachAnmeldung } from "~/components/EmailCodeAuth";

// Catch-all für Clerk-Unterseiten der Registrierung. Gebraucht wird davon nur
// noch der Google-Rückweg `/app/sign-up/sso-callback` (Owner-Entscheid
// 2026-12-30: eigenes E-Mail-Code-Formular statt der Clerk-Fertigkeit) — er
// schließt den OAuth-Redirect ab. Jeder andere Untersprung zeigt das Formular.
export const Route = createFileRoute("/app/sign-up/$")({
  head: () => seoHead({ titleKey: 'meta_app_sign_up_title', robots: ROBOTS_PUBLIC }),
  component: SignUpCatchAll,
});

function SignUpCatchAll() {
  const pfad = useRouterState({ select: (s) => s.location.pathname });
  const [ziel, setZiel] = useState("/app");
  useEffect(() => {
    setZiel(zielNachAnmeldung());
  }, []);

  if (!isClerkConfigured()) {
    return (
      <div className="rounded-2xl border border-gray-200 bg-white p-8 text-center shadow-sm">
        <h2 className="text-xl font-bold text-gray-900">
          Authentifizierung nicht konfiguriert
        </h2>
        <p className="mt-2 text-sm text-gray-500">
          Setze Clerk-Umgebungsvariablen, um die Registrierung zu aktivieren.
        </p>
      </div>
    );
  }

  if (pfad.replace(/\/+$/, "").endsWith("/sso-callback")) {
    return (
      <div className="mx-auto max-w-sm rounded-2xl border border-gray-200 bg-white p-6 text-center shadow-sm">
        <AuthenticateWithRedirectCallback
          signInFallbackRedirectUrl={ziel}
          signUpFallbackRedirectUrl={ziel}
          signInUrl="/app/sign-in"
          signUpUrl="/app/sign-up"
        />
        <p className="text-sm text-gray-500">…</p>
      </div>
    );
  }

  return <EmailCodeAuth mode="sign-up" />;
}
