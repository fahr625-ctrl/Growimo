// ─────────────────────────────────────────────────────────────────────────────
// Kontingent-Grenzen der Tarife — EINE Quelle, auch für die Oberfläche
// ─────────────────────────────────────────────────────────────────────────────
// Reines Modul (kein DB-, kein Node-Import). `src/lib/usage-guard.ts` (Server,
// DB + JWKS) importiert die Werte von hier und re-exportiert sie, damit es
// weiterhin nur EINE Zahl je Tarif gibt. Die Preisseite liest sie direkt von
// hier, weil sie den Server-Stack nicht in den Client ziehen darf.
// ─────────────────────────────────────────────────────────────────────────────

/** Free = 3 Generierungen EINMALIG pro Nutzer (Owner-Entscheidung 2026-10-22). */
export const FREE_ONCE_GRANT = 3;

/** Pro = 40 Generierungen pro Abrechnungsmonat (Owner-Entscheidung 2026-09-12). */
export const PRO_LIMIT = 40;
