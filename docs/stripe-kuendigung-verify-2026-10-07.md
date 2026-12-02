# Abo-Kündigung (cancel_at_period_end) — read-only Verifikation (2026-10-07)

Auftrag: Ist die im Stripe-Kundenportal durchgeführte Kündigung („Läuft ab am 07.11.",
`cancel_at_period_end=true`) über den Webhook korrekt in der App-Datenbank und der App-Anzeige
angekommen?

**Read-only:** 0 DB-Writes, 0 Stripe-Writes (keine Kündigung, **kein Refund**, kein Portal-/Checkout-Aufruf),
kein Commit/Push, 0 modifizierte getrackte Dateien. Nur SELECTs, Vercel-Logs und lesende ServerFn-Aufrufe
(`getSubscriptionStatus`, `getBillingOverview`). Verifikationsfenster: **2026-10-07 12:17–12:21 UTC**.

## 0) Antwort in einem Satz

**Kündigungsstatus in Growimo angekommen: NEIN.** Zwei unabhängige Gründe: (A) App+DB können den Zustand
gar nicht abbilden (kein `cancel_at_period_end` im Code und keine Spalte in der DB), und (B) es ist auch
**kein** `customer.subscription.updated` verarbeitet worden — die subscriptions-Zeile ist seit dem Kauf
unverändert und im Live-Runtime-Log gibt es nach den beiden Checkout-Zustellungen keinen einzigen
Webhook-Eingang mehr.

## 1) Code-Handler-Befund (welche Events werden behandelt) — HEAD `df1b028`

`src/api/stripe-webhook.ts` → `processStripeEvent()` behandelt genau 4 Event-Typen:

| Event-Typ | Wirkung im Code |
|---|---|
| `checkout.session.completed` | Insert/Upsert: `plan_tier` (aus Preis-`lookup_key`), `status='active'`, `current_period_end` (aus `items[0].current_period_end`) |
| `invoice.paid` | Upsert: `status='active'`, `current_period_end` = Posten-Periodenende |
| `customer.subscription.updated` | Upsert: `plan_tier` (Preis oder Bestand), **`status = mapSubscriptionStatus(sub.status)`**, `current_period_end` |
| `customer.subscription.deleted` | Upsert: `status='expired'`, `current_period_end=null` |
| alles andere | 200-ignorieren (kein DB-Zugriff) |

`mapSubscriptionStatus()` (Zeile 47): `active|trialing → 'active'` · `canceled → 'cancelled'` · alles andere → `'expired'`.

**Der entscheidende Befund:** `cancel_at_period_end` wird **nirgends** gelesen.

| Prüfung | Ergebnis |
|---|---|
| `grep -rn "cancel_at_period_end\|cancelAtPeriodEnd" src/` | **0 Treffer** |
| Spalten von `subscriptions` (Prod-DB, `information_schema.columns`) | `id, user_id, stripe_customer_id, stripe_subscription_id, plan_tier, status, current_period_end, created_at, updated_at` — **keine** Kündigungs-Spalte (kein `cancel_at_period_end`, `cancel_at`, `canceled_at`) |
| `status`-CHECK-Constraint | `('active','cancelled','expired')` — kennt kein „aktiv, aber gekündigt" |
| Server-Bundle des letzten Builds (`.vercel/output/functions/render.func/index.mjs`) | enthält `customer.subscription.updated` **und** `customer.subscription.deleted` (**JA**), enthält `cancel_at_period_end` (**NEIN**) → der Live-Build kann den Zustand nicht speichern |

Bei einer Portal-Kündigung zum Periodenende bleibt der Stripe-Status **`active`** (nur
`cancel_at_period_end=true`). Der Handler würde also — selbst bei perfekter Zustellung — exakt denselben
Zustand zurückschreiben wie beim Kauf: `status='active'`, gleiches `current_period_end`. **Ein
verarbeitetes Kündigungs-Event ist in der DB per Definition unsichtbar.**

## 2) DB-Befund (read-only SELECTs, Neon Prod)

Zeile des Owners (`fahr625@gmail.com`, Clerk `user_3H2trJ…`), `stripe_subscription_id = sub_1UNtUMCc…`:

| Feld | Wert (3 unabhängige Reads) |
|---|---|
| `plan_tier` / `status` | **pro** / **active** (unverändert) |
| `current_period_end` | **2026-11-07T11:57:13.000Z** (= 07.11.2026, korrekt) |
| `created_at` | 2026-10-07T11:58:30.615Z (Kauf) |
| **`updated_at`** | **2026-10-07T11:58:30.884Z** — bei **allen drei** Reads identisch |
| Reads (Serverzeit) | 12:18:07.522Z · 12:19:12.416Z · 12:20:09.807Z |
| Zeilen des Owners / Duplikate | 1 / 0 |
| Query „irgendeine subscriptions-Zeile in den letzten 90 min angefasst?" | genau diese eine Zeile → **kein weiterer Write seit dem Kauf** |

**Wurde `cancel_at_period_end` in der DB gespeichert? NEIN.** Nicht „false" — das Feld existiert nicht.
Und: Da `update`-Events immer einen Upsert (`ON CONFLICT … updated_at = NOW()`) auslösen, beweist der
eingefrorene `updated_at`-Wert (11:58:30.884Z, ~10 min **vor** der Kündigung), dass **kein**
`customer.subscription.updated` verarbeitet wurde.

## 3) Vercel-Runtime-Log (read-only, 3 Fenster + Live-Probe)

`bunx vercel logs https://www.growimo.app --json`, gefetcht 12:17:29Z / 12:18:30Z / 12:19:15Z / 12:19:57Z.

| Kennzahl des letzten Fensters | Wert |
|---|---|
| Fenster | **11:30:27.295Z → 12:19:37.332Z**, 48 Einträge |
| `POST /api/stripe-webhook` | **genau 2**: **11:58:29.779Z → 200**, **11:58:30.604Z → 200** (beide `logs:[]` = fehlerfrei; das sind die Checkout-Zustellungen aus `docs/checkout-live-e2e-verifikation-2026-10-07.md`) |
| Webhook-Eingänge **nach** 11:58:30.604Z | **0** |
| 4xx/5xx im Fenster | nur 2×404 Bot-Scans (`/robots.txt`, `/wp-admin/install.php`) — **kein 400 (Signatur), kein 500 (Verarbeitung)** |
| Konsolen-Logs mit `stripe`/`webhook`/`error` | **0 Treffer** |
| Owner-Aktivität im Fenster | 12:04:29–12:04:48 GET `/app/billing`-Fns · **12:08:35.161Z GET `/app/billing`**, 12:08:36 POST `/api/beta-access`, Fns, **12:08:40.993Z POST `/_serverFn/89ea514f…`** (id stammt aus dem Billing-Chunk = Portal-/Checkout-Aktion) |

**Live-Beweis, dass das Log-Fenster nicht „hängt":** eine eigene harmlose read-only Probe
(`GET https://www.growimo.app/?eng-logprobe=1`, HTTP 200 um **12:19:37Z**) taucht im Fenster auf
(`12:19:37.332Z GET / 200`) — genau wie die beiden lesenden ServerFn-Aufrufe dieser Verifikation
(12:19:11.864Z / 12:19:13.040Z). Das Fenster ist also aktuell bis zum Fetch-Zeitpunkt; die **Abwesenheit**
weiterer Webhook-Eingänge ist damit ein echter Negativbeleg, kein Artefakt (die zuvor identischen
Fenster aus 11:30–12:12 waren eine Momentaufnahme, nicht eine Grenze).

Ehrlicher Vorbehalt: `vercel logs` liefert nur die neuesten ~48 Einträge; die Event-**Typen** der beiden
200er sind aus dem Log nicht ablesbar (der Handler loggt nur Fehlerfälle).

## 4) App-Anzeige (LIVE-ServerFn, read-only, kurzlebige Clerk-Session, danach revoke)

| Aufruf | Ergebnis |
|---|---|
| `getSubscriptionStatus` (`/_serverFn/fd63f1bc…`, HTTP 200) | `signedIn:true`, `tier:"pro"`, **`status:"active"`**, `usage 0/200/200 pro period 2026-10`, `currentPeriodEnd:"2026-11-07T11:57:13.000Z"`, `cus_VOgqXAMd…`, `sub_1UNtUMCc…` — **kein Kündigungsfeld im Response-Typ** |
| `getBillingOverview` (`/_serverFn/1e32769b…`, HTTP 200) | `signedIn:true`, gleiche Ids, `currentPeriodEnd:"2026-11-07T11:57:13.000Z"`, 1 Rechnung (`83SWNKUD-0001`, **950 eur**, `paid`), **`error:null`** → die Live-Stripe-Calls (`invoices.list`, `subscriptions.retrieve`) liefen erfolgreich |

Die Billing-Seite (`src/routes/app/billing.tsx`) rendert daraus:
Status-Badge aus `sub.status` („Aktiv") + `billing_period_ends` → **„Aktueller Zeitraum endet: 07.11.2026"**.
Die i18n kennt zwar `billing_status_cancelled: 'Gekündigt'`, dieser Zweig wird aber von `cancel_at_period_end`
nie erreicht (er greift nur bei Stripe-Status `canceled`, also **nach** Periodenende).
`getBillingOverview` holt zwar live die Subscription (`fetchLivePeriodEnd`), liest daraus aber
ausschließlich `current_period_end` — **nicht** `cancel_at_period_end`.

**Die App zeigt dem Owner also: „Pro · Aktiv · Aktueller Zeitraum endet: 07.11.2026" — ohne jeden
Hinweis, dass das Abo gekündigt ist und nicht verlängert wird.** Von einem laufenden Abo nicht unterscheidbar.

## 5) JA/NEIN-Tabelle

| Behauptung | Ergebnis | Belegwert |
|---|---|---|
| Kündigung in **Growimo** angekommen | **NEIN** | DB `updated_at` unverändert 11:58:30.884Z (3 Reads bis 12:20:09Z); 0 Webhook-Eingänge nach 11:58:30.604Z im Live-Log |
| `cancel_at_period_end` in der DB gespeichert | **NEIN** | Spalte existiert nicht (`information_schema`); 0 Treffer in `src/` und im Server-Bundle |
| Handler behandelt `customer.subscription.updated` | **JA** (Code vorhanden) | `stripe-webhook.ts:242`; Server-Bundle enthält den Event-Namen |
| Handler wertet die Kündigung aus | **NEIN** | schreibt nur `plan_tier`/`status`/`current_period_end`; `mapSubscriptionStatus('active')='active'` |
| Ein `subscription.updated`-Event kam an | **NEIN** (im belegten Fenster) | 2 Webhook-POSTs, beide 11:58:29.779Z/11:58:30.604Z (Kauf); Fenster live bis 12:19:37.332Z |
| App zeigt Kündigungshinweis | **NEIN** | ServerFns liefern `status:"active"` + Periodenende; UI rendert „Aktiv" + „Zeitraum endet 07.11.2026" |
| Periodenende korrekt (07.11.2026) | **JA** | `current_period_end 2026-11-07T11:57:13.000Z` (DB + Live-Stripe) |
| Pro-Zugang aktuell zu Recht aktiv | **JA** | Periode bezahlt bis 07.11.; Stripe liefert `error:null`/`paid`; kein Zugriffsverlust |

## 6) Ursache der fehlenden Zustellung — was die App-Seite belegen kann und was nicht

Belegt: **kein** `customer.subscription.updated` wurde verarbeitet (Leg B). Die Ursache dafür ist von der
App-Seite **nicht bestimmbar**, weil Katalog/Zahlung im persönlichen Stripe-Konto des Owners liegen
(nicht über die Plattform-Stripe-Credentials einsehbar). Zwei Kandidaten:

1. **Event-Auswahl des Live-Endpoints:** Das Live-Endpoint „charming-legacy"
   (`https://www.growimo.app/api/stripe-webhook`) wurde vom Owner im Dashboard erstellt. Für den
   Testmodus-Endpoint und den Live-Umstiegsplan sind 4 Events inkl. `customer.subscription.updated`
   dokumentiert (`docs/stripe-live-switch-plan.md:45,177`, `docs/stripe-webhook-testmode-e2e-2026-09-29.md:21`) —
   ob das **Live**-Endpoint diese 4 Events tatsächlich abonniert hat, ist von hier aus nicht prüfbar.
2. **Zustellung/Retry auf Stripe-Seite** (Delivery-Log des Endpoints).

Beides ist ausschließlich im Stripe-Dashboard einsehbar (Webhooks → „charming-legacy" → *Events* bzw.
*Zustellversuche* für den Zeitraum 12:08–12:12 UTC).

**Unabhängig davon gilt Leg A:** Selbst eine erfolgreiche Zustellung würde die Anzeige nicht ändern.

## 7) Folge/Nicht-Folgen (ehrliche Einschätzung)

- **Kein Geld-/Zugriffsproblem heute:** Der Zugang läuft korrekt bis 07.11.2026; die Periode ist bezahlt.
  Am Periodenende sendet Stripe `customer.subscription.deleted` → der Handler setzt `status='expired'` →
  Zugriff endet (fail-closed). Der Ablauf-Mechanismus ist also gedeckt.
- **Blindstelle im Produkt:** „aktiv, aber gekündigt (läuft bis 07.11.)" ist im Datenmodell nicht
  vorhanden. Der Nutzer sieht keinen Kündigungshinweis, und ein Support-/Conversion-Blick („wer kündigt
  gerade?") ist nicht möglich — relevant für Phase 10 (Beta→Pro-Conversion). **Kein Fix in diesem
  Auftrag** (Code-Freeze, Owner-Entscheidung nötig).
- Für die vom Lead separat geplante **Refund-Stornierung** ändert der Befund nichts an der Zahlungslage:
  die Kündigung ist **in Stripe** wirksam (Portal zeigt „läuft ab 07.11."), nur der DB-/UI-Spiegel fehlt.

## 8) Hygiene / Nicht-Änderungen

- `git status --porcelain | grep -v '^??'` → **0 modifizierte getrackte Dateien**, kein Commit/Push;
  diese Evidence-Datei ist die einzige neue Datei im Repo.
- **0** DB-Writes (nur SELECTs), **0** Stripe-Writes (kein Refund, keine Kündigung, kein Portal-/Checkout-Aufruf).
  Die beiden ServerFn-Aufrufe sind rein lesend (`getSubscriptionStatus`, `getBillingOverview`).
- Temp-Skripte lagen ausschließlich in `/tmp` (`eng_db_verify.ts`, `eng_app_smoke.ts`, `eng_logan*.py`,
  `eng_probe.sh`, `eng_logfetch*.sh`, `eng_revoke_check.ts`) und werden nach dem Lauf entfernt.
- Eine kurzlebige Clerk-Session (`sess_3KMlvtk…`) für die lesenden ServerFn-Aufrufe wurde angelegt und
  **widerrufen**; Gegenprüfung: `GET /v1/sessions/sess_3KMlvtk…` → `status: "revoked"`.
- Keine Secrets im Dokument; Stripe-/Clerk-IDs nur als Präfix oder als bereits öffentlich dokumentierte
  Objekt-IDs (aus der Kauf-Evidence).
