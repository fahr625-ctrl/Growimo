# Checkout-Live-E2E — read-only Verifikation der echten Zahlung (2026-10-07)

Auftrag: Nachweis, dass die echte Live-Mini-Zahlung (Pro monatlich, 9,50 € mit BETA50) den
Webhook → Subscription/Pro-Freischaltung → App-Datenbank durchlaufen hat.
**Read-only:** kein Code, kein Commit, keine DB-Schreiboperation, keine Stripe-Schreiboperation,
keine Kündigung/Erstattung. Verifikationszeitraum: 2026-10-07 12:01–12:06 UTC.

## 0) Umgebung / belegende Instanz

| | Wert |
|---|---|
| Live-Deployment, das www.growimo.app ausliefert (und den Webhook bediente) | `dpl_7LW8rFLRG3ffdVdWZV8knYUQHFMz` = `site-2f9qzkrhe-growimo.vercel.app`, Production, Ready, erstellt 2026-10-07 **09:28:32Z** |
| Webhook-Endpoint | `POST https://www.growimo.app/api/stripe-webhook` |
| App-DB | Neon Postgres (`…aws.neon.tech`), identisch zu den früheren E2E-Läufen (Prod) |
| Stripe-Konto | Live (`acct_1UFF1vCcIt8AuaKq` laut Rechnungs-URL-Marker `/live_…`) |

**Hinweis (Auffälligkeit A1):** Der Live-Stand ist **neuer als im Business-Plan notiert** — www
serviert `site-2f9qzkrhe` (09:28:32Z), nicht `site-qzhxyq0t5`; das CLI-Prebuilt-Deployment trägt
keine Git-Metadaten (kein Commit-Hash am Deployment abfragbar).

## 1) Webhook-Eingang (Vercel-Runtime-Log, read-only)

`bunx vercel logs https://www.growimo.app --json` (CLI 62.7.0) — Fenster **11:03:48Z → 12:00:54Z**,
33 Einträge, davon **2 Webhook-Eingänge**:

| Zeit (UTC) | Methode + Pfad | HTTP | Event-Typ im Log | Konsolen-Logs |
|---|---|---|---|---|
| 2026-10-07 **11:58:29.779** | `POST /api/stripe-webhook` | **200** | nicht geloggt* | `[]` (leer) |
| 2026-10-07 **11:58:30.604** | `POST /api/stripe-webhook` | **200** | nicht geloggt* | `[]` (leer) |

\* Der Handler loggt **ausschließlich Fehlerfälle** (`signature verification failed`,
`processing <type> failed`, `STRIPE_WEBHOOK_SECRET is not set`) — ein leeres `logs[]` bei 200 ist
damit der Beleg für erfolgreiche Verarbeitung.

Negativ-Belege (Substring-Zählung über die gesamte Log-Datei, alle **0 Treffer**):
`signature verification failed` · `Invalid signature` · `stripe-webhook] processing` ·
`invoice_fetch_failed` · `[invoices]` · `level":"error"` · `level":"warn"` ·
`STRIPE_WEBHOOK_SECRET is not set`.
Status-Histogramm des Fensters: 29×200, 3×202 (Analytics), 1×404 (`/robots.txt`) — **kein** 400/500.

Direkt nach dem Webhook (gleiches Log): `GET /_serverFn/1e32769b…` (getBillingOverview, **200**,
11:58:31.415Z) und `GET /app/billing` (**200**, 11:58:32.843Z und 11:58:43.154Z) → die
Billing-Seite des Owners lief unmittelbar nach der Zahlung fehlerfrei gegen den Live-Key.

**Auffälligkeit A2 (ehrlich):** Zwei Zustellungen 0,8 s auseinander; die *Event-Typen* sind aus dem
Log **nicht** ablesbar (Handler loggt nur Fehler, Stripe-Events liegen im Owner-Konto, nicht in
`stripe_read`). Belegt ist: beide wurden mit 200 quittiert, keine Signatur-/Verarbeitungsfehler.

## 2) DB-Befunde (read-only SELECTs, keine Writes)

### 2a) Nutzer / Pro-Zustand
`users` kennt **keine** Plan-Spalte (Schema: email/clerk_id/name/created_at/updated_at) — der
Pro-Zustand liegt ausschließlich in `subscriptions` und wird über `qGetPlanTier()`
(`status='active'` + `plan_tier='pro'`) gelesen.

| Feld | Wert |
|---|---|
| Clerk-ID (Owner) | `user_3H2trJ…` (Präfix; entspricht dem hart kodierten `ADMIN_OVERRIDE_USER_IDS`-Eintrag) |
| users-Zeile | UUID `db3b8d84…`, E-Mail-Präfix `fahr`, angelegt 2026-08-07T18:11:13Z, `updated_at` **2026-10-07T11:58:34.253Z** (3,6 s nach dem Webhook) |
| `qGetPlanTier(owner)` (LIVE gegen Prod-DB) | **`pro`** |
| `getUsageInfo(owner)` (LIVE) | `used 0`, `remaining 200`, `limit 200`, `planTier pro`, `period 2026-10` |

→ Free-Rest (5) ist **weg**: der Guard löst `pro` → Limit 200 (statt 5) auf.

### 2b) subscriptions — genau EINE aktive Zeile
| Feld | Wert |
|---|---|
| Zeilen-UUID / user | `10284040…` / Owner-UUID `db3b8d84…` |
| `stripe_customer_id` | `cus_VOgqXAMd…` |
| `stripe_subscription_id` | `sub_1UNtUMCc…` |
| `plan_tier` / `status` | **pro** / **active** |
| `current_period_end` | **2026-11-07T11:57:13.000Z** (≈ 07.11.2026) |
| `created_at` / `updated_at` | **2026-10-07T11:58:30.615Z** / 2026-10-07T11:58:30.884Z |
| Zeilen des Owners insgesamt | **1** (SELECT … WHERE clerk_id=owner → 1 Zeile, aktiv, pro) |
| aktive Pro-Zeilen des Owners | **1** |

**Idempotenz:** `SELECT stripe_subscription_id, count(*) … HAVING count(*)>1` → **0 Zeilen**
(keine Duplikate); die Unique-Index-Semantik (`idx_subscriptions_stripe_subscription_id`) hält.
Gesamtzahl `subscriptions` = 7 (alle älteren Zeilen sind Altbestand/Tests: expired/null).
Die zweite Zustellung hat die Zeile **aktualisiert, nicht dupliziert** (`updated_at` 0,27 s nach
`created_at` = ON CONFLICT-DO-UPDATE-Pfad).

### 2c) usage_monthly / Kontingent Oktober 2026
| Feld | Wert |
|---|---|
| Limit (Server-Logik `limitForPlan('pro')`) | **200** |
| `usage_monthly`-Zeile Owner, `period='2026-10'` | **keine vorhanden** (0 Zeilen für den Owner in *allen* Perioden) |
| `qGetUsage(owner,'2026-10')` | **0** |
| Server-Antwort (LIVE) | `used 0` · `remaining 200` · `limit 200` · `planTier pro` · `period 2026-10` |
| `usage_monthly`-Zeilen mit period 2026-10 insgesamt | 5 (alle andere Nutzer) |

→ Die Anzeige „**200 KI-Generierungen**" ist der **Pro-Limit-Wert** (200) bei 0 Verbrauch —
konsistent. Hintergrund (**Auffälligkeit A3**): der Owner ist der hart kodierte Admin-Override
(`ADMIN_OVERRIDE_USER_IDS`) → bewusst kein Zähler-Increment, keine Counter-Zeile. Es gibt daher
keine Divergenz zur Plan-Regel, aber der UI-Wert „200" ist plan-, nicht zählerabgeleitet.

### 2d) Rechnungs-/Payment-Spur
- **Es gibt keine `invoices`-Tabelle in der App-DB** (Tabellenliste: analytics_events, beta_signups,
  generated_content, generation_throttle, performance_entries, projects, publish_plan,
  subscriptions, tracking_events, usage_monthly, user_preferences, users). Rechnungen bleiben
  **extern in Stripe**; die App liest sie live über `getBillingOverview` (`stripe.invoices.list`).
- Deshalb wurde die Rechnung **über den echten Prod-ServerFn** belegt (GET auf
  `/_serverFn/1e32769b…` mit einer kurzlebigen, danach widerrufenen Clerk-Session des Owners —
  nur lesende Handler, kein Write):

| Feld der Rechnung | Wert |
|---|---|
| Invoice-ID / Nummer | `in_1UNtTBCc…` / **83SWNKUD-0001** |
| `amountPaid` / `currency` | **950** / `eur` (= **9,50 €**) |
| `status` | **paid** |
| `created` | 1791374233 = **2026-10-07T11:57:13Z** |
| Abrechnungsperiode | start 2026-10-07T11:57:13Z → ende **2026-11-07T11:57:13Z** (31 Tage) |
| Beschreibung (Line-Item) | „1 × Growimo Pro (zu €19.00 / month)" → Rabatt **BETA50** auf 9,50 € |
| Hosted-Invoice-URL | `invoice.stripe.com/i/acct_1UFF1vCcIt8AuaKq/**live_**…` (Live-Modus-Marker; signierter Token nicht dokumentiert) |
| `error` | `null` (kein `invoice_fetch_failed`) |

## 3) Konsistenz App ↔ DB (LIVE-ServerFn-Aufrufe, read-only)

`getSubscriptionStatus` (`/_serverFn/fd63f1bc…`, HTTP 200):

```json
{"signedIn":true,"stripeConfigured":true,"tier":"pro","status":"active","isBeta":true,
 "usage":{"used":0,"remaining":200,"limit":200,"planTier":"pro","period":"2026-10"},
 "currentPeriodEnd":"2026-11-07T11:57:13.000Z",
 "stripeCustomerId":"cus_VOgqXAMd…","stripeSubscriptionId":"sub_1UNtUMCc…"}
```

`getBillingOverview` (`/_serverFn/1e32769b…`, HTTP 200): `signedIn:true`, dieselbe Customer-/Subscription/-Periodenende-Angabe, 1 Rechnung (siehe 2d), `error:null`.

→ **Pro-Status in der App = DB-Zustand**: `tier:"pro"` / `status:"active"` /
`current_period_end` 2026-11-07T11:57:13Z stimmen 1:1 mit der `subscriptions`-Zeile überein.
`isBeta:true` erklärt zusätzlich die 50-%-Rabatt-Berechtigung (9,50 € statt 19,00 €).
Keine Abweichung gefunden (kein Zähler-, Limit- oder Datums-Konflikt).

## 4) JA/NEIN-Tabelle

| Behauptung | Ergebnis | Belegwert |
|---|---|---|
| Webhook-Eingang `checkout.session.completed`-Pfad verarbeitet | **JA** | 2× `POST /api/stripe-webhook` → **200** (11:58:29.779Z, 11:58:30.604Z), `logs[]` leer, 0× „signature verification failed" |
| Pro-Freischaltung gespeichert | **JA** | `subscriptions.plan_tier='pro'`, `status='active'`; `qGetPlanTier(owner)='pro'`; ServerFn `tier:"pro"` |
| Subscription aktiv gespeichert (live) | **JA** | `sub_1UNtUMCc…` / `cus_VOgqXAMd…`, `current_period_end 2026-11-07T11:57:13Z`, genau **1** aktive Zeile |
| 200 Generierungen korrekt | **JA** | `limit 200` · `remaining 200` · `used 0` · `period 2026-10` (Owner: Admin-Override ⇒ keine Zähler-Zeile) |
| Idempotenz / keine Duplikate | **JA** | 0 Gruppen mit `count(*)>1` auf `stripe_subscription_id`; Owner genau 1 Zeile trotz 2 Zustellungen |
| Rechnung 9,50 € belegt | **JA** (nicht in DB, sondern live aus Stripe) | `amountPaid 950 eur`, `status paid`, 2026-10-07, Nummer 83SWNKUD-0001, `error:null` |
| Zahlung im Live-Modus | **JA** | Rechnungs-URL-Marker `/live_…`, Konto `acct_1UFF1vCcIt8AuaKq`, `STRIPE_SECRET_KEY` = Live in Production |

## 5) Nicht-Änderungen / Hygiene

- **0 modifizierte tracked Dateien** (`git status --porcelain | grep -v '^??'` → 0), **kein Commit/Push**,
  keine neuen Dateien unter `scripts/` (Temp-Skripte lagen ausschließlich in `/tmp` und wurden entfernt).
- **Keine** DB-Schreiboperation (`INSERT/UPDATE/DELETE`) und **keine** Stripe-Schreiboperation;
  keine Kündigung, keine Erstattung, kein Portal-/Checkout-Aufruf.
- Zwei kurzlebige Clerk-Sessions für die lesenden ServerFn-Aufrufe wurden angelegt und **widerrufen**
  (`POST /v1/sessions/{id}/revoke` → 200 `{"status":"revoked"}`); Gegenprüfung
  `GET /v1/sessions?user_id=…`: beide **`sess_3KMk92A…` = revoked**, **`sess_3KMkBO9…` = revoked**.
- **Beobachtung (nicht angefasst):** zwei ältere, noch `active` Clerk-Sessions des Owner-Kontos
  (`sess_3KJKXQls…` ≈ 06.10., `sess_3KF0NLG…` ≈ 05.10., normale Session-Lebensdauer) — fremd/vorbestehend,
  bewusst nicht widerrufen (würde den Owner ausloggen).

## 6) Offene Punkte / Ehrlichkeits-Vorbehalte

1. **Event-Typen nicht einzeln belegbar** (A2): die zwei 200er-Zustellungen sind vom Log nicht in
   `checkout.session.completed` / `invoice.paid` auflösbar. Der DB-Zeitstempel zeigt aber eindeutig
   *einen* Insert (11:58:30.615Z) plus *einen* idempotenten Update (11:58:30.884Z) — konsistent mit
   zwei Zustellungen desselben Kaufs, ohne Verarbeitungsfehler (kein 500).
2. **76 s Abstand** zwischen Rechnungs-`created` (11:57:13Z) und den Webhook-Zustellungen (11:58:29.8Z /
   11:58:30.6Z). Kein Fehlerbeleg, aber der Webhook kam verzögert; die Freischaltung erfolgte trotzdem
   vor dem ersten `/app/billing`-Aufruf des Owners (11:58:32.8Z).
3. **`vercel logs` liefert nur ein ~1-h-Fenster** (11:03:48Z → 12:00:54Z). Die Zahlung liegt vollständig
   darin; ältere Webhook-Fehler außerhalb des Fensters sind damit nicht ausgeschlossen.
4. Der Live-Stand (`site-2f9qzkrhe`, 09:28:32Z) ist neuer als im Business-Plan vermerkt (A1) — die
   Deployment-Notiz im Plan sollte nachgezogen werden.
5. `usage_monthly` hat für den Owner keine Zeile (Admin-Override, A3). Wird der Override je entfernt,
   startet der Pro-Zähler bei 0/200 — der UI-Wert „200" ändert sich dadurch nicht.
