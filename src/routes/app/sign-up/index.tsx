import { ROBOTS_PUBLIC, seoHead } from "~/lib/seo";
import { createFileRoute } from "@tanstack/react-router";
import { SignUp } from "@clerk/clerk-react";
import { isClerkConfigured } from "~/auth/middleware";
import { useEffect, useState } from "react";

/** Ein Foto-zu-Pin-Token (32 Hex-Zeichen) — siehe src/lib/foto-pin/grenzen.ts. */
const FOTOPIN_TOKEN_RE = /^[a-f0-9]{16,64}$/i;

/**
 * Owner-Auftrag 2026-12-24: Wer über die Gratis-Foto-zu-Pin-Box kommt
 * (`/app/sign-up?fotopin=<token>`), landet nach der Registrierung wieder auf
 * der Startseite bei seinem Pin — dort ist Download, alle 13 Tags und die
 * Etsy-Beschreibung dann freigeschaltet. Ohne Token bleibt es bei /app.
 */
function zielNachRegistrierung(): string | undefined {
  try {
    const token = new URLSearchParams(window.location.search).get("fotopin") ?? "";
    if (!FOTOPIN_TOKEN_RE.test(token)) return undefined;
    return `/?fotopin=${encodeURIComponent(token)}#foto-pin`;
  } catch {
    return undefined;
  }
}

export const Route = createFileRoute("/app/sign-up/")({
  head: () => seoHead({ titleKey: 'meta_app_sign_up_title', robots: ROBOTS_PUBLIC }),
  component: SignUpPage,
});

function SignUpPage() {
  // Erst nach dem Mount lesen (window gibt es beim Server-Rendern nicht).
  const [ziel, setZiel] = useState<string | undefined>(undefined);

  useEffect(() => {
    try { localStorage.setItem('growimo_pending_track', 'signup'); } catch {}
    setZiel(zielNachRegistrierung());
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

  return (
    <SignUp
      routing="path"
      path="/app/sign-up"
      signInUrl="/app/sign-in"
      fallbackRedirectUrl="/app"
      forceRedirectUrl={ziel}
    />
  );
}
