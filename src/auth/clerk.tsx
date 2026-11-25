import { ClerkProvider } from "@clerk/clerk-react";
import type { ReactNode } from "react";

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY ?? "";

export function ClerkAuthProvider({ children }: { children: ReactNode }) {
  if (!publishableKey) {
    console.warn(
      "[auth] VITE_CLERK_PUBLISHABLE_KEY is not set — Clerk features will not work.",
    );
    return <>{children}</>;
  }

  return (
    <ClerkProvider
      publishableKey={publishableKey}
      // clerk-js-Version festnageln (25.11.): ungepinnt laedt der Loader
      // `@clerk/clerk-js@5/dist/clerk.browser.js`, und Clerk's CDN beantwortet
      // genau diese URL mit 307 auf die exakte Version. Sobald die Anfrage einen
      // nicht-einfachen Header traegt (z. B. `Authorization: Basic` aus dem
      // Vorschau-Zugriffsschutz, sessionweit gesetzt), erzwingt das einen
      // CORS-Preflight — und ein Redirect in einer Preflight-Antwort ist verboten
      // (PreflightDisallowedRedirect): clerk-js laedt dann nie, die Anmeldeseite
      // stirbt. Gepinnt antwortet der Preflight mit 200 + `access-control-allow-origin: *`.
      clerkJSVersion="5.128.3"
      signInUrl="/app/sign-in"
      signUpUrl="/app/sign-up"
      afterSignInUrl="/app"
      afterSignUpUrl="/app"
      afterSignOutUrl="/"
      // Überschrift der Anmeldeseite statt „Sign in to ContentForge“ (Clerk-
      // Anwendungsname). Nur dieser eine Schlüssel; Clerk v5 liest
      // `localization` ausschließlich am Provider, nicht an <SignIn>.
      localization={{ signIn: { start: { title: "Growimo" } } }}
      appearance={{
        variables: {
          colorPrimary: "#4f46e5",
          colorTextOnPrimaryBackground: "#ffffff",
        },
        elements: {
          formButtonPrimary:
            "bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-sm font-semibold shadow-md",
          card: "shadow-xl border border-gray-100 rounded-2xl",
          headerTitle: "text-gray-900 font-extrabold",
          headerSubtitle: "text-gray-500",
        },
      }}
    >
      {children}
    </ClerkProvider>
  );
}
