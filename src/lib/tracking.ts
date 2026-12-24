// ── Server-side beta-tracking configuration (additive, NO PII in events) ─────
// This is the shared config used by both the client helper (src/lib/tracking-client)
// and the server-side tracking API / server fn. It carries no import side-effects
// so it is safe for the client bundle.
//
// Privacy contract (owner requirement):
//  - Events store ONLY { user_id (Clerk id, TEXT), event, created_at, metadata }.
//  - NO emails, NO avatars, NO names, NO content of projects/postings/images/pins.
//  - metadata is limited to harmless contextual values (channel, aspectRatio,
//    page, source). No content payloads.
// Clerk-Migration (Plan §3.5 Punkt 1): zentrale, per Env (OWNER_CLERK_ID)
// übersteuerbare Owner-ID — nach dem Instanzwechsel nur ein Env-Wert.
import { LEGACY_OWNER_CLERK_IDS, OWNER_CLERK_ID } from "./owner-id";

// Clerk-Migration (Plan §3.5 Punkt 1): zentrale, per Env (OWNER_CLERK_ID)
// übersteuerbare Owner-ID — nach dem Instanzwechsel nur ein Env-Wert.
export const OWNER_USER_ID = OWNER_CLERK_ID;

// Users whose activity is treated as "internal / test" (the owner's own testing).
// The admin dashboard hides these by default via its "hide own test activity"
// toggle. Hiding is implemented as an exclusion FILTER on the aggregate queries,
// which is the cleanest approach the owner approved ("separat gekennzeichnet
// oder ausgeschlossen — Ausschließen (Filter) ist am saubersten").
// Owner-Entscheidung 2026-10-26 (Maßnahme (a) aus der Zugriffs-Forensik):
// zusätzlich zum aktuellen Owner-Konto werden die ALT-Konten des Owners aus der
// Development-Instanz als „eigene Tests" gefiltert. Grund: der Admin-Bericht
// zeigt sonst das Alt-Konto (24 der 65 Generierungen) weiter als echten Nutzer.
// WICHTIG: Diese Liste ist ein reiner ANALYTIK-FILTER. Sie ist bewusst NICHT
// dieselbe Liste wie ADMIN_OVERRIDE_USER_IDS (Quota-Override, nur aktuelle
// Owner-ID) — das Alt-Konto bleibt Free mit kontingent 3.
// Owner-Auftrag 2026-12-24: Die synthetischen @ctomail.io-Testkonten (unsere
// eigenen E2E-/Mess-Konten, Clerk-Prod-Stand 24.12.2026 16:15 UTC) sind KEINE
// externen Nutzer. Sie werden wie die Owner-Konten NUR aus der Analytik
// gefiltert (die historischen Admin-Zahlen sinken dadurch — das ist gewollt).
export const SYNTHETIC_TEST_USER_IDS: string[] = [
  "user_3KbZIeGa0b1MWX0NvZrUCXRcgA8", // growimo-e2e@ctomail.io
  "user_3M16hiL49ptDnmi20S7k2deZg63", // growimo-ed7b231e@ctomail.io
  "user_3M40CJBMkkh9SUMzhqhdtUc3L4t", // growimo-ed7b231e+liveabnahme13@ctomail.io
  "user_3MvK83CbrIEKv2i9lSFOIOBSMj6", // growimo-paket-a8y25@ctomail.io
  "user_3MHVfoC43LHaDzPdKCIgaDcNMZX", // growimo-prev-e2e-4-2026-11-18@ctomail.io
  "user_3MHPx0pZglpxlA8ThDTBb6kYW2I", // growimo-prev-e2e-3-2026-11-18@ctomail.io
  "user_3MHFVQXqfZVmvJxeCQISgdfkWZ5", // growimo-prev-e2e-2-2026-11-18@ctomail.io
  "user_3MHFVKcLMdjo4C1GaamdK47lymX", // growimo-prev-e2e-1-2026-11-18@ctomail.io
  "user_3MFJLDEc9MCMgZ1voUGOA7rj3u8", // growimo-bildmess-2026-11-17@ctomail.io
  "user_3M0ivfpcdYbfcJ6GIJ1IH0f2ziW", // e2e-kunde-2026-11-12@ctomail.io
];

export const TEST_USER_IDS: string[] = [
  OWNER_USER_ID,
  ...LEGACY_OWNER_CLERK_IDS,
  ...SYNTHETIC_TEST_USER_IDS,
];

// The exact, owner-specified event vocabulary. Keep names stable — they are the
// contract for the admin report and funnel.
export const TRACKED_EVENTS = [
  "user_registered",
  "user_login",
  "project_created",
  "image_studio_opened",
  "image_generated",
  "pinterest_pin_created",
  "package_or_pricing_opened",
  "upgrade_clicked",
  "tiktok_area_opened",
  "tiktok_created",
  "tiktok_diagnosed",
] as const;

export type TrackedEvent = (typeof TRACKED_EVENTS)[number];

export function isTrackedEvent(e: string): e is TrackedEvent {
  return (TRACKED_EVENTS as readonly string[]).includes(e);
}

// The deepest "Erstellung"-proxy stage we actually record. We have NO anonymous
// website-visit event (the existing analytics is localStorage-only and not part
// of this system), so the funnel is defined as registered → project → created
// asset (image generated OR pin created), all real, all server-side/user-scoped.
export const FUNNEL_STAGES = [
  "user_registered",
  "project_created",
  "asset_created",
] as const;
