import { ROBOTS_PUBLIC, seoHead } from "~/lib/seo";
import { createFileRoute } from "@tanstack/react-router";
import { isClerkConfigured } from "~/auth/middleware";
import { useEffect } from "react";
import { EmailCodeAuth } from "~/components/EmailCodeAuth";

// Owner-Auftrag 2026-12-24: Wer über die Gratis-Foto-zu-Pin-Box kommt
// (`/app/sign-up?fotopin=<token>`), landet nach der Registrierung wieder auf
// der Startseite bei seinem Pin — dort ist Download, alle 13 Tags und die
// Etsy-Beschreibung dann freigeschaltet. Das Ziel baut EmailCodeAuth aus dem
// Token (`zielNachAnmeldung`).
//
// Owner-Entscheid 2026-12-30: eigenes Formular statt der Clerk-Fertigkeit —
// Google-Button oben, darunter E-Mail + 6-stelliger Code (EmailCodeAuth).

export const Route = createFileRoute("/app/sign-up/")({
  head: () => seoHead({ titleKey: 'meta_app_sign_up_title', robots: ROBOTS_PUBLIC }),
  component: SignUpPage,
});

function SignUpPage() {
  useEffect(() => {
    try { localStorage.setItem('growimo_pending_track', 'signup'); } catch {}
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

  return <EmailCodeAuth mode="sign-up" />;
}
