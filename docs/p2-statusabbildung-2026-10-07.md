# P2 Statusabbildung — Kündigungs- und Refund-Status in Growimo (2026-10-07)

Owner-Auftrag (2026-10-07, vor Public Launch): Kündigungsstatus (`cancel_at_period_end`/`cancel_at`)
und Refund-Status (`amount_refunded` → „Erstattet") sauber modellieren, in DB/Webhook/ServerFns/UI/i18n
abbilden und gezielt testen. **Strikte Grenze: Zahlungs-/Checkout-/BETA50-/Pro-/200-Quota-Logik
unverändert.**

- **HEAD/Commit:** `c49bceb` (master, gepusht — remote `refs/heads/master` = `c49bceb0b110203d95eb974d40fd759770bd3810`, Vorher `df1b028`)
- **Deployment:** `site-ldwh1brsq-growimo.vercel.app` (Deployment-ID `dpl_7AdWWTGDdMbvKunfD16Y38P9AmDX`, Prod, Build `BUILD_EXIT=0`, `DEPLOY_EXIT=0`)
- **www.growimo.app** → **200**, **www.growimo.app/app/billing** → **200**, neue Deployment-URL `/app/billing` → **200**

## 1) Was geändert wurde (10 Dateien, +625/−23)

| Datei | Kern der Änderung |
|---|---|
| `src/db/schema.ts` | Migration (idempotent, additiv, läuft über `initDb()` wie die bestehende `updated_at`-Migration) |
| `src/db/queries.ts` | `SubscriptionRow.cancelAtPeriodEnd/cancelAt`, `UpsertSubscriptionInput.cancelState`, `mapSubscriptionRow`, Upsert-Spalten + `CASE WHEN <cancelState vorhanden>`-Semantik |
| `src/api/stripe-webhook.ts` | `customer.subscription.updated` speichert den Kündigungszustand; `deleted` setzt ihn zurück; refund-bezogene Events als dokumentierter 200-No-Op |
| `src/stripe/invoices.ts` | `InvoiceSummary.amountRefunded/refunded`, `invoiceRefundState()`, `subscriptionCancelState()`, `fetchLiveSubscriptionState()`, `getBillingOverview` liefert `cancelAtPeriodEnd/cancelAt` (live aus Stripe, DB-Fallback) |
| `src/stripe/subscription.ts` | `getSubscriptionStatus` liefert `cancelAtPeriodEnd/cancelAt` (DB) |
| `src/store/subscriptions.ts` | Client-Store-Typ um beide Felder erweitert (rein additiv) |
| `src/routes/app/billing.tsx` | Badge „Gekündigt – läuft bis <Datum>", Hinweis-Box, Rechnungs-Badge „Erstattet" + erstatteter Betrag |
| `src/i18n/de.ts` / `src/i18n/en.ts` | 4 neue Keys je Sprache (Parität: 1599 = 1599) |
| `p2-statusabbildung-test.ts` | neue deterministische Suite (33 Checks) |

**Migrations-SQL (in `src/db/schema.ts`, von `initDb()` beim Start ausgeführt):**

```sql
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS cancel_at_period_end BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS cancel_at TIMESTAMPTZ;
```

**Upsert-Semantik (wichtig):** `cancelState` `undefined` = Event trifft keine Aussage
(checkout.session.completed, invoice.paid) → DB-Werte bleiben stehen; `{...}` = autoritative Aussage
aus `customer.subscription.*` → beide Spalten werden gesetzt (Zurücknahme der Kündigung löscht den
Zustand). `cancel_at = null` → die UI nutzt `current_period_end` als „läuft bis".

**Design-Entscheidung Refund (Anforderung C):** bewusst **kein** DB-Spiegel. Rechnungen liegen in
Growimo nicht in der DB (keine `invoices`-Tabelle) — der Refund-Status wird beim Rechnungs-Read live
aus Stripe gelesen (`invoice.amount_refunded` → `refunded` → „Erstattet"/„Refunded"). `charge.refunded`,
`invoice.updated`, `credit_note.created` sind explizite 200-No-Op-Zweige mit Kommentar: keine zweite
Wahrheit, die bei fehlender Event-Zustellung still falsch bliebe. Der No-Op ist verhaltensgleich zum
bisherigen „unbekanntes Event"-Zweig (Stripe wiederholt nichts).

## 2) Test-Ergebnisse

**a) Migration auf der Produktions-DB (read-only geprüft, echter Prod-`DATABASE_URL` aus der Shell):**

```
information_schema.columns (subscriptions):
  cancel_at                timestamp with time zone  nullable YES  default null
  cancel_at_period_end     boolean                    nullable NO   default false
```

**b) Deterministische Suite `bun --env-file=.env p2-statusabbildung-test.ts` → `33 PASS / 0 FAIL` (exit 0):**
- Migration: beide Spalten vorhanden, Typen korrekt; frisches Abo hat Default `false`/`null`
- `subscription.updated` mit `cancel_at_period_end=true` + `cancel_at` → **DB-Zeile bekommt `true`** und den terminierten Zeitpunkt (`2026-10-16T10:49:24.000Z` im Testfixture); Stripe-Status bleibt `active`, `current_period_end` unverändert
- `invoice.paid` (keine Kündigungsaussage) → Kündigungszustand **nicht** überschrieben
- Kündigung zurückgenommen (`cancel_at_period_end=false`) → beide Felder zurückgesetzt
- **GRENZE:** `active` + gekündigt-zum-Periodenende → `qGetPlanTier` liefert weiter `pro`, `limitForPlan('pro') === 200`, `free === 5` (Pro-Zugriff bis Periodenende unverändert)
- `subscription.deleted` → `expired` + Kündigungszustand gelöscht (kein dauerhaftes „läuft bis …")
- `charge.refunded` / `charge.refund.updated` / `invoice.updated` / `credit_note.created` → **kein DB-Write** (Vorher/Nachher-Zeile byte-gleich)
- Refund-Mapping: `amount_refunded=950 → refunded=true`; `0`/fehlendes Feld → `false`; `fetchInvoicesForCustomer` mit Fixture: `status: 'paid'` **bleibt** `paid` (Stripe-Semantik) und die Anzeige entscheidet über `amount_refunded` → „Erstattet"; Rechnung ohne Erstattung → „Bezahlt"
- `subscriptionCancelState`: `true`/`false` explizit, dahlia-Fallback `cancellation_details.reason='cancel_at_period_end'`, anderer Reason → false, fehlendes Feld → false (fail-safe)

**c) Bestehende Suite unverändert grün:** `bun --env-file=.env stripe-webhook-test.ts` → **62 PASS, 0 FAIL, exit 0**
(inkl. Checkout→Pro-Freischaltung, Guard 5/200, Beta-Coupon-Gate, Upsert-Integrität).

**d) Gates:** `bunx tsc --noEmit -p tsconfig.gate.json` → 53 Fehler, **keiner in einer geänderten Datei**
(alle in unveränderten Bestandsdateien wie `src/routes/app/performance.tsx`, `src/ai/server.ts`,
`serve.ts` — vorbestehend, durch diesen Auftrag nicht angefasst/vermehrt).
`i18n-scan.ts`: `KEY-PARITY ✅ de = en = 1599`, keine neuen Befunde; die weiterhin roten Punkte
(`USED-KEYS tiktok_result_`, 5 DE-VALUES-Lehnwörter) sind vorbestehend und betreffen keine neuen Keys.

## 3) Bundle-Beleg (ausgeliefertes Artefakt, nicht Quelltext)

Client (`/assets/*.js` des Deployments, `grep -aob -F`):
`billing-cInGelTj.js` (15 401 B, sha256 `bc59368e7909…`) enthält `cancelAtPeriodEnd` @1653 und
`billing_invoice_refunded` @3107/13980 `Refunded` @14035;
`index-BGvI77ZK.js` (610 896 B, sha256 `eb0d013232f8…`) enthält `Gekündigt – läuft bis %s` @425967,
`Erstattet` @428254, `Canceled – active until %s` @518012.

Server-Bundle `.vercel/output/functions/render.func/index.mjs` (4 623 121 B,
sha256 `46fad5459353…`, identischer `build-vercel.sh`-Lauf wie die Client-Chunks):
`cancel_at_period_end` @2011646/3138783, `cancel_at` @2011695, `amount_refunded` @3137329,
`cancelAtPeriodEnd` @2011623, `billing_status_cancelled_until` @2246754, `Erstattet` @2249308,
`Refunded` @2351902, `charge.refunded` @4615815, `credit_note.created` @4615887.

**Prod-DB-Init live belegt:** Runtime-Logs des neuen Deployments (`vercel logs site-ldwh1brsq-growimo…`)
zeigen `[db] Schema initialized successfully.` (2×) im Fenster meiner eigenen Probe-Requests
(`GET /` → 200 auf `domain: site-ldwh1brsq-growimo.vercel.app`), **0×** `Schema initialization failed`,
**0×** `column … does not exist`, **0** Webhook-Fehler. Da `initDb()` alle Statements in **einer**
Transaktion ausführt, belegt der Erfolg, dass beide `ALTER TABLE … IF NOT EXISTS` auf der Prod-DB liefen.

## 4) Was bewusst NICHT angefasst wurde (Grenze eingehalten)

`git show --stat c49bceb` = genau die 10 oben genannten Dateien.
**Unverändert:** `src/stripe/checkout.ts` (BETA50/Coupon-Fallback), `src/stripe/portal.ts`,
`src/lib/usage-guard.ts` (Quota/Free-5/Pro-200/Owner-Override), die Verarbeitung von
`checkout.session.completed` und `invoice.paid`, `mapSubscriptionStatus`, `mapSubscriptionRow.planTier`,
das `usage_monthly`-Increment. Der Upsert ändert nur **additiv** zwei Spalten; `cancel_at_period_end`
wird von keiner Tarif-/Quota-Abfrage gelesen (Suite-Check [4]).

Prod-Zustand der Owner-Zeile nach dem Deploy (read-only, unverändert):
`sub_1UNtUMCc…` · `pro` · `active` · `period_end 2026-11-07T11:57:13.000Z` ·
`cancel_at_period_end=false` · `cancel_at=null` · `updated_at 2026-10-07T11:58:30.884Z` (kein Write durch diesen Auftrag).

## 5) Ehrliche Restlücken

1. **Live-Refund-Beweis (Rechnung `83SWNKUD-0001`) nicht direkt geführt.** Produktions-Secrets sind
   über die Shell nicht lesbar (`vercel env pull` liefert für `STRIPE_SECRET_KEY`/`DATABASE_URL`
   nur `[SENSITIVE]`), damit ist kein Live-`Stripe.invoices`-Read möglich; eine Owner-Session lässt
   sich mit dem Shell-Clerk-Key nicht minten (andere Clerk-Instanz — bereits am 2026-10-07 dokumentiert).
   Belegt ist: Mapping-Code (Fixture-Test), Live-Bundle (Marker `amount_refunded` im Server-Bundle),
   Stripe-Semantik (`status` bleibt `paid`, nur `amount_refunded` unterscheidet). **Nicht** belegt ist
   der gerenderte Live-Wert für genau diese Rechnung — siehe Owner-Klick-Pfad unten.
2. **Kündigungs-Live-Zustellung:** Die Prod-DB-Zeile des Owners steht weiter auf
   `cancel_at_period_end=false`/`updated_at 11:58:30.884Z` — es ist bislang **kein**
   `customer.subscription.updated`-Event für die Kündigung zugestellt worden (bekannter Befund).
   Die UI ist davon **nicht** abhängig: `getBillingOverview` liest den Kündigungszustand live aus
   Stripe. Der Webhook-Pfad ist deterministisch getestet (Suite [1]/[3]), die Live-Zustellung
   erfordert eine Owner-Aktion (unten).
3. Kündigungs-/Ablauf-Automatik (z. B. Mail bei `cancel_at`) ist nicht Teil des Auftrags.

## 6) Owner-Klick-Pfad für den Live-Nachweis (NICHT vom Team ausgeführt)

1. `www.growimo.app/app/billing` öffnen → **„Abonnement verwalten"** (Stripe-Kundenportal).
2. Im Portal die Kündigung **einmal zurücknehmen** („Don't cancel"/„Kündigung zurücknehmen") und
   **erneut kündigen** („Cancel subscription" → „at the end of the current period").
   Jede dieser Aktionen erzeugt ein echtes `customer.subscription.updated`-Event an
   `https://www.growimo.app/api/stripe-webhook`.
3. Zurück in Growimo auf **„Status aktualisieren"** klicken. Erwartet:
   - Badge bernstein: **„Gekündigt – läuft bis 07.11.2026"** (englisch: „Canceled – active until …")
   - darunter der Hinweis „Dein Abo bleibt bis zum Ende des laufenden Zeitraums aktiv …"
   - Plan bleibt **Pro** mit **200 Generierungen** (unverändert)
4. Im Abschnitt **„Abrechnungsverlauf"** muss die Rechnung **83SWNKUD-0001** jetzt
   **„Erstattet"** zeigen, darunter **„9,50 € erstattet"** (statt „Bezahlt").
   Gegenprobe in der DB (`subscriptions`): `cancel_at_period_end=true`, `cancel_at=2026-11-07…`.
5. Falls das Portal die Kündigung nicht erneut auslöst: die Anzeige folgt Stripe live — ein
   „Status aktualisieren" nach der Kündigung genügt bereits für Punkt 3.

## 7) Hygiene

Keine Secrets in dieser Datei. Keine DB-Writes außer Migration + Handler-Pfad (Suite-Cleanup
entfernt alle synthetischen Zeilen; Prod-Zeilen unverändert, `updated_at` der Owner-Zeile
nachweislich gleich). Kein `checkout.ts`/`usage-guard`-Diff. Evidence-Datei bleibt (wie üblich)
untracked.
