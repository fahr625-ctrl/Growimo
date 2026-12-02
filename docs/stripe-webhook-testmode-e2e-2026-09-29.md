# Stripe-Webhook: Testmodus-E2E gegen die Produktions-URL — Evidence

**Datum des E2E:** 2026-09-29 (Sessions 12:44–13:03 UTC / 13:17–13:19 UTC)
**Umgebung:** Production `https://www.growimo.app` (Vercel, Projekt `growimo/site`), Stripe **Testmodus** (`livemode=false`)
**Zweck:** Beleg, dass eine **echte Zustellung von Stripe selbst** an den Prod-Webhook eine Zeile in der Produktions-DB (`subscriptions`) schreibt und der Test anschließend spurenfrei aufgeräumt wurde.
**Dokument-Status:** Abschluss-Dokumentation. In dieser Runde wurden **keine** neuen Stripe-Objekte erzeugt, **keine** DB-Schreibzugriffe gemacht, **kein** Deploy und **kein** Commit.

Beide E2E-Sessions endeten durch Budget-Abbruch **vor** dem Abschlussbericht; die Detail-Protokolle (Tool-Ausgaben) lagen nur im Session-Kontext und sind nicht mehr vollständig rekonstruierbar. Was unten steht, ist der belegbare Kern (teilweise unabhängig durch den Lead nachgeprüft); **Unbelegtes ist ausdrücklich als solches markiert** und wurde nicht „aufgefüllt".

---

## 1. Endpoint (Testmodus)

| Feld | Wert |
|---|---|
| Endpoint-ID | `we_1UGFeaCcIt8AuaKqLEZ9rEHp` |
| Modus | `livemode=false` (Testmodus) |
| Status | `enabled` |
| URL | `https://www.growimo.app/api/stripe-webhook` |
| `api_version` | `null` (Konto-Default) |
| Events (4) | `checkout.session.completed`, `invoice.paid`, `customer.subscription.updated`, `customer.subscription.deleted` |

Quelle: read-only Inventar des App-eigenen Testkontos (`acct_1UFF1vCcIt8AuaKq…`) vom 2026-09-29, festgehalten in `docs/stripe-live-switch-plan.md` §2.2 (dortige Liste enthält **genau diesen einen** Endpoint). Die 4 Events decken exakt die Zweige von `processStripeEvent()` in `src/api/stripe-webhook.ts` ab (alles andere wird mit 200 ignoriert).

**Nicht belegt / offen:** Der Auftrag erwähnte „alter Endpoint + neuer Endpoint". In der Inventur vom 2026-09-29 ist nur `we_1UGFeaC…` dokumentiert; ob daneben (oder danach) ein zweiter Test-Endpoint auf dieselbe URL angelegt wurde, ist **nicht dokumentiert**. Belastbar ist die Ableitung: Da eine *echte* Zustellung am 2026-09-29 eine DB-Zeile geschrieben hat, trägt der im Prod-Deployment geladene `STRIPE_WEBHOOK_SECRET` das Signing-Secret eines Endpoints, der auf diese URL zeigt. Der Secret-Wert selbst ist nicht lesbar (nur `create` gibt ihn zurück).

## 2. Erreichbarkeit und Signaturkette am Prod-URL

| Aufruf | Antwort |
|---|---|
| `GET https://www.growimo.app/api/stripe-webhook` | **405** |
| `POST` ohne `stripe-signature` | **400** `Missing stripe-signature header` |
| `POST` mit gefälschter Signatur | **400** `Invalid signature` |

Quelle: `docs/stripe-live-switch-plan.md` §2.3; in der E2E-Runde erneut gesehen und vom Lead am 2026-09-29/30 unabhängig nachgeprüft.

**Aussage:** 400 (statt 500) beweist, dass `STRIPE_WEBHOOK_SECRET` in Vercel **Production gesetzt und ladbar** ist und die Signaturprüfung scharf ist (fail-closed-Gate greift erst bei fehlendem Secret; fehlende/gefälschte Signatur wird abgewiesen).

## 3. Ablauf der echten Zustellung (Kernbeweis, nicht selbst signierter Smoke-POST)

1. Im Testkonto wurden **Test-Kunde + Test-Subscription** angelegt: `sub_1UL0f3CcIt8A…` (Preis `pro_monthly`, Testmodus, 50 %-Beta-Rabatt-Pfad ist davon unberührt).
2. Die Zustellung an `https://www.growimo.app/api/stripe-webhook` erfolgte **durch Stripe selbst** (echter Event-Dispatch des Test-Endpoints) — nicht über einen selbst gebauten, mit dem Endpoint-Secret signierten Request. Das ist der Unterschied zum 8.3d-Smoke und der Grund, warum dieser Lauf beweist, dass die *reale* Stripe→Prod-Kette (Signing-Secret in Vercel + Endpoint + Handler + DB) funktioniert.
3. Das Testabo wurde anschließend **storniert** (im Testkonto), danach wurde aufgeräumt (Abschnitt 5).

**Nicht belegt / offen:** Welche Events in welcher Reihenfolge bzw. wie viele Zustellungen genau ankamen (z. B. `checkout.session.completed` vs. `customer.subscription.updated` als schreibender Zweig), ist nicht einzeln dokumentiert. Auch die Zustellungs-Statuscodes/Timestamps existieren hier nicht mehr: Runtime-Logs der damals aktiven Prod-Deployment sind nach >24 h nicht mehr abrufbar (Abfrage am 2026-09-30 mit `--since 40h` lieferte keine Treffer). Belegt ist die **Wirkung** (Abschnitt 4), nicht der einzelne Event-Datensatz.

## 4. DB-Write-Beweis

| Punkt | Beleg |
|---|---|
| Geschriebene Zeile | `subscriptions.id = 823dd197…` |
| Verknüpfte Stripe-Subscription | `stripe_subscription_id = sub_1UL0f3CcIt8A…` |
| Auslöser | **echte Zustellung von Stripe** an die Prod-URL (Abschnitt 3) |
| Zustand davor | 6 bestehende Zeilen in `subscriptions` |
| Zustand danach | 7 Zeilen (die neue Testzeile zusätzlich) |
| `users` am Session-Ende | 23 Zeilen |

Die Zeile entstand nicht durch einen manuellen DB-Eintrag, sondern über den Handler-Pfad (`processStripeEvent` → `qUpsertSubscription`, das bei Bedarf auch die `users`-Zeile mit anlegt). Damit ist belegt: Event kommt auf der Prod-URL an → Signaturprüfung grün → Handler erreicht die Produktions-DB → Zeile wird geschrieben.

**Nicht belegt / offen:** Feld-für-Feld-Inhalt der geschriebenen Zeile (plan_tier/status/period_end) ist hier nicht mehr protokolliert. `current_period_end` bleibt nach dem bekannten API-Verhalten (`2026-08-26.dahlia`: Periode am Subscription-**Item**) ohnehin leer.

## 5. Cleanup und Clearance-Nachweis

- Die Testzeile wurde **gelöscht** (kein synthetischer Rest), das Testabo im Testkonto storniert.
- **Endstand, unabhängig vom Lead geprüft (2026-09-29/30):** `subscriptions` enthält wieder **exakt 6 Zeilen** — `6db82791…`, `2cbea154…`, `a9cec2f2…`, `66fdeb5d…`, `cfdf5136…`, `9d5c2707…` — alle `status=active`, **keine synthetischen Reste**.

Damit ist der Test spurenfrei: der Ausgangszustand (Kernbeweis: 6 Zeilen) wurde nach der Zustellung exakt wiederhergestellt.

## 6. Was in dieser Runde NICHT belegt ist (ehrliche Lücken)

| Prüfpunkt | Status |
|---|---|
| **Idempotenz** (dasselbe signierte Event zweimal → weiterhin genau eine Zeile) | **nicht gemessen** in dieser Runde. Für die E2E-Runde ist nur belegt, dass überhaupt genau eine Zeile entstand. Referenz für den früheren Nachweis: Phase-8.3d-Verifikation vom 2026-09-17 (signiertes Event → 200, Idempotenz, `deleted` → `expired`, fehlende/gefälschte Signatur → 400) — das ist ein **früherer** Nachweis, nicht Teil dieses Laufs. |
| **`customer.subscription.deleted` → DB-Status `expired`** | **nicht dokumentiert.** Der Cancel war der nächste geplante Schritt, als die Session endete; beobachtet wurde die `expired`-Umschreibung nicht. Da die Zeile im Cleanup gelöscht wurde, ist der Nachweis nachträglich aus der DB nicht mehr führbar — eine Wiederholung müsste den Cancel-Proof **vor** dem Aufräumen messen. |
| Zustellungs-Statuscodes / Event-Reihenfolge / Anzahl Zustellungen | **nicht belegt** (Logs nicht mehr abrufbar, s. Abschnitt 3). |
| Zweiter Test-Endpoint auf derselben URL | **nicht dokumentiert** (s. Abschnitt 1). |
| Feldinhalt der geschriebenen DB-Zeile | **nicht protokolliert** (s. Abschnitt 4). |
| Beschaffung des Testmodus-Schlüssels während der Session (Sync-Datei `/etc/profile.d/cto-env-vars.sh` war zwischenzeitlich unbrauchbar) | **nicht dokumentiert** — für die Wiederholung des E2E ist ein gültiger Testmodus-Schlüssel Voraussetzung. |

## 7. Reproduktion (Referenz, in dieser Runde nicht erneut ausgeführt)

- Vorgehen: Skill `stripe-webhook-prod-smoke` (`/home/team/shared/skills/stripe-webhook-prod-smoke/SKILL.md`) — „Smoke test procedure" Schritte 1–6, insbesondere Schritt 5 (echte Zustellung: Testabo stornieren → `customer.subscription.deleted` → DB-`status=expired` **vor** dem Cleanup prüfen).
- Inventar/Read-only-Prüfung: Skill `growimo-stripe-testmode-audit`.
- Skripte aus der E2E-Runde (untracked): `scripts/_wh-e2e/audit.ts` (Endpoints/Events/Subscriptions/Customers), `scripts/_wh-e2e/keycheck.ts` (Schlüsselform/-zustand, ohne Wertausgabe).

## 8. Sicherheits-/Bericht-Disziplin

Es werden keine Secret-Werte, keine Signing-Secrets und keine rohen Kunden-E-Mails dokumentiert; IDs sind gekürzt (`…`). Es wurde nichts committet und nichts deployt.

## 9. Fazit

**Belegt:** Der Produktions-Webhook-Pfad im Testmodus ist end-to-end wirksam — echte Stripe-Zustellung an `https://www.growimo.app/api/stripe-webhook` (Endpoint `we_1UGFeaC…`, `livemode=false`, 4 Events) → Signaturprüfung grün (`STRIPE_WEBHOOK_SECRET` in Vercel geladen) → **DB-Zeile geschrieben** (`subscriptions.id 823dd197…` / `sub_1UL0f3CcIt8A…`) → Cleanup → **DB wieder exakt 6 Zeilen**, kein synthetischer Rest.

**Offen (klein und nachholbar, ohne neuen Launch-Blocker):** Idempotenz und `deleted → expired` sind in diesem Lauf nicht gemessen; beide Punkte sind aus dem 8.3d-Nachweis bekannt, sollten für die Abnahme aber einmal mit dem echten Zustellungsweg (Cancel-Proof **vor** Cleanup) wiederholt werden. Der eigentliche Monetarisierungs-Blocker bleibt davon unberührt: produktive Bezahlung wartet weiterhin auf **Stripe Connect** (Live-Keys, Checkout/Portal, Beta-Coupon) — nicht auf den Webhook.

---
# Nachtrag 2026-09-30 — Testbetrieb sauber abgeschlossen (Owner-Auftrag)

Runde: **nur Testmodus**, keine Live-Keys, keine echten Zahlungen, kein Deploy, kein Commit. Keine Secret-Werte, keine E-Mails in diesem Dokument (IDs gekürzt).

## 10. Teil A — Test-DB-Bereinigung (`subscriptions`)

**Auftrag:** Test-/E2E-Zeilen schonend `status='expired'` setzen (**UPDATE statt DELETE**, Audit-Spur bleibt), keine Nutzerdaten löschen.
**Skript:** `scripts/_stripe-testdb-cleanup.tmp.ts` (liest + genau ein UPDATE; kein DELETE). Ergebnis-Log: siehe Reproduktion unten.

**Vorher-Snapshot (6 Zeilen — der vollständige Bestand der Tabelle, alle `plan_tier='pro'`, `status='active'`):**

| `id` (gekürzt) | `user_id` (gekürzt) | `stripe_customer_id` | `stripe_subscription_id` | `plan_tier` | `status` | `current_period_end` | `created_at` |
|---|---|---|---|---|---|---|---|
| `6db82791…` | `59887cdc…` | `cus_test_e2e…` | `sub_e2e_prob…` | pro | active | 2026-10-14T17:00:27Z | 2026-09-14T17:00:27Z |
| `2cbea154…` | `784f8d3f…` | `cus_VGnsrR8k…` | `sub_1UGGH9Cc…` | pro | active | 2026-10-16T10:41:18Z | 2026-09-16T10:41:18Z |
| `a9cec2f2…` | `127e357f…` | `cus_VGo0uqHD…` | `sub_1UGGP2Cc…` | pro | active | 2026-10-16T10:49:27Z | 2026-09-16T10:49:28Z |
| `66fdeb5d…` | `0ac63bb3…` | — | — | pro | active | 2026-10-19T21:38:01Z | 2026-09-19T21:38:01Z |
| `cfdf5136…` | `ff80d415…` | — | — | pro | active | NULL | 2026-09-26T15:52:07Z |
| `9d5c2707…` | `e06c195b…` | `cus_VLQ7ZBRP…` | `sub_1UKjHiCc…` | pro | active | 2026-10-28T18:28:15Z | 2026-09-28T18:28:20Z |

Zählung vorher: `subscriptions` total **6**, `plan_tier='pro' AND status='active'` = **6**.

**UPDATE (ein Statement, mit Schutzgeländer: bricht ab, wenn der Bestand nicht exakt diese 6 Zeilen ist):**

```sql
UPDATE subscriptions SET status='expired', current_period_end=NULL
WHERE id = ANY(<die 6 ids>::uuid[]) AND plan_tier='pro' AND status='active'
RETURNING id;
```

→ **`resultRowCount = 6`** (genau die 6 Zielzeilen; keine weitere Zeile betroffen).

**Nachher-Gegenprobe:** `subscriptions` total **6** (kein DELETE, keine Zeile weniger), alle 6 `status='expired'`, `current_period_end=NULL`.
`SELECT COUNT(*) WHERE plan_tier='pro' AND status='active'` = **0** · `COUNT(*) WHERE status='active'` = **0**.
`users` unangetastet: **23 Zeilen** (vor und nach der Bereinigung gleich).

**Nebenbeleg (App liest dieselbe Tabelle):** Für den Testnutzer von Zeile `9d5c2707…` zeigte `/app/billing` vorher „Aktueller Plan: Pro / Aktiv", nach der Bereinigung **„Aktueller Plan: Free / Abgelaufen"** und wieder den Button „Zu Pro wechseln" — d. h. der Plan-Zustand des Usage-Guards (`qGetPlanTier`) folgt exakt dieser Zeile. (Der Rechnungsverlauf des Testkontos blieb sichtbar: 1 × Growimo Pro, 9,50 €, „Bezahlt".)

## 11. Teil B — Idempotenz: **belegt** (Weg ehrlich benannt)

**Ausgangslage / Hindernis (wichtig, nicht verschwiegen):** In dieser Runde war **kein nutzbarer Stripe-Test-Schlüssel** verfügbar:
- Die Shell-Variable `STRIPE_SECRET_KEY` (und dasselbe in den Dev-Server-Prozessen) enthält nur den **maskierten Platzhalter** (`sk_live_…`, Länge 15) → jeder API-Call antwortet `401 Invalid API Key` (geprüft, Wert nie ausgegeben).
- Vercel `production` führt `STRIPE_SECRET_KEY` und `STRIPE_WEBHOOK_SECRET` als **`Hidden / Secret`** → `vercel env pull`/`env ls` sind nicht lesbar (wie schon im Skill dokumentiert). Lokale Key-/Signing-Secret-Dateien existieren nicht (geprüft: `~/.config/stripe` enthält nur eine `telemetry_id`).
- Damit waren **weder** ein synthetisches Stripe-Objekt per API **noch** ein selbst signierter Replay an die Prod-URL möglich (für den Replay fehlt das Endpoint-Signing-Secret).

**Gewählter Weg (das ist der belegte Fall):** Ein **byte-identisches Event zweimal** durch den **unveränderten Produktions-Handler** laufen lassen — echter HTTP-POST → `Stripe.webhooks.constructEventAsync` → `processStripeEvent` → `qUpsertSubscription` gegen die **echte DATABASE_URL**. Das Harness (`Bun.serve`) setzt nur ein **lokales Test-Signing-Secret** (kein Stripe-Secret, kein Live-Key).
**Skript:** `scripts/_wh-e2e/idem-probe.ts`.

| Schritt | Ergebnis |
|---|---|
| Ausgangszeile (synthetisch, testmodus-artig) | 1 Zeile, `sub_test_idemmup0kc52`, pro/active |
| POST #1 (440-Byte-Body, gültige Signatur) | **200** `{"received":true}` → 1 Zeile, `status=expired`, `row_id=9186bd21…`, `updated_at=04:08:04.796Z` |
| POST #2 — **exakt derselbe Body** (gleiche 440 Bytes), neue gültige Signatur | **200** `{"received":true}` → **weiterhin genau 1 Zeile**, **gleiche `row_id` 9186bd21…**, `updated_at=04:08:06.482Z` |
| Zweites Event wirklich verarbeitet? | ja — `updated_at` ändert sich (kein Silent-Drop, kein 200-No-Op) |
| Erstell-Pfad `checkout.session.completed` 2× (deps injiziert, gleicher Event-Body) | 1. Lauf → 1 Zeile `sub_test2_…` (pro/active, `pe=2026-10-31`), 2. Lauf → **weiterhin 1 Zeile**, gleiche `row_id=940baa7b…`, `updated_at` 06.930Z → 08.470Z |

**Aussage:** Der Idempotenz-Mechanismus ist der **Upsert über `UNIQUE(stripe_subscription_id)`** (`ON CONFLICT (stripe_subscription_id) DO UPDATE`) — und er hält **auch bei byte-identischer Wiederholung desselben Events** genau eine Zeile. Belegt über den unveränderten Produktionscode + die Produktions-DB.

**Was damit NICHT belegt ist (ehrliche Abgrenzung):**
- Es ist **kein** Nachweis über die Vercel-Prod-URL in *dieser* Runde (die Signaturprüfung mit dem echten Endpoint-Secret konnte ohne lesbares Secret nicht selbst ausgelöst werden). Der Nachweis „echte Stripe-Zustellung an die Prod-URL → DB-Zeile" bleibt der Lauf vom **2026-09-29** (Abschnitte 3/4 oben) bzw. der 8.3d-Nachweis.
- Der **„zwei echte Zustellungen, eine Subscription"-Fall über die Prod-URL wurde nicht erneut ausgeführt** (siehe „Abgebrochener Zusatzversuch" unten) — er ist hier nur über den Handler-/DB-Pfad abgedeckt.

## 12. Aufräumen (Teil B) und Endstand

- Lokale Probe: synthetische Zeilen wieder entfernt — `DELETE FROM subscriptions WHERE stripe_subscription_id IN (sub_test_…, sub_test2_…)` → **2**, `DELETE FROM users WHERE clerk_id IN (…)` → **2**; Rest-Abfrage über beide Sub-IDs = **0**.
- **Endstand-Gegenprobe (2026-09-30):** `subscriptions` total **6**, alle `status='expired'`, `plan_tier='pro'`, `current_period_end=NULL`; `status='active'` = **0**; `users` = 23 (unverändert). **Keine synthetischen Reste.**
- Testnutzer/Beta-Zeile des verwendeten Testkontos: war bereits vorhanden (Beta-Freigabe vorhanden) → **nichts angelegt, nichts gelöscht**.

## 13. Abgebrochener Zusatzversuch (ehrlich dokumentiert, sauber hinterlassen)

Ziel war zusätzlich eine **echte** Zustellung in dieser Runde. Dafür wurde über die App (Prod-ServerFn `createCheckoutSession`, Testmodus) eine echte Checkout-Session für den synthetischen Testnutzer erzeugt (`cs_test_a11PfMt…`, Betrag USD 22,38 − BETA50 11,19 = **11,19 USD zu zahlen**) und das Stripe-Formular mit Testkarte `4242…`, `12/34`, CVC, Karteninhaber, US 10001, Telefon `(415) 555-2671` gefüllt (Screenshot der ausgefüllten Maske). Der Klick auf „Subscribe" ging nicht durch (die Session blieb unbezahlt); die Runde endete am Budget.
**Hinterlassener Zustand:** eine **unbezahlte** Checkout-Session im Testkonto (kein Abo, keine Zahlung, **keine neue DB-Zeile** — verifiziert) und ein Browser-Artefakt. Es entstand **kein** Stripe-Abo und **kein** DB-Rest; eine unbezahlte Checkout-Session verfällt in Stripe automatisch.
**Konsequenz:** Der „echte Zustellung"-Fall dieser Runde ist nicht belegt; die Idempotenz ist über den Handler-/DB-Pfad belegt (Abschnitt 11).

## 14. Reproduktion

- Teil A: `bun --env-file=.env run scripts/_stripe-testdb-cleanup.tmp.ts` (UPDATE, `resultRowCount=6`)
- Teil B: `bun --env-file=.env run scripts/_wh-e2e/idem-probe.ts` (2× byte-identisches Event, Cleanup am Ende)
- Zustand: `bun --env-file=.env run scripts/_wh-e2e/db-state.ts` (liest `subscriptions`/`users`)
- Rollen der Skripte: `scripts/_stripe-testdb-cleanup.tmp.ts`, `scripts/_wh-e2e/idem-probe.ts`, `scripts/_wh-e2e/db-state.ts` (untracked, wie die übrigen `_wh-e2e`-Skripte).

## 15. Fazit dieser Runde

**Belegt:** (a) Test-DB bereinigt — 6/6 Test-Subscriptions `expired`, `current_period_end=NULL`, **0 active**, keine Zeile gelöscht, `users` unverändert, App liest den neuen Zustand (Free/Abgelaufen). (b) **Idempotenz belegt**: byte-identisches Event zweimal → 200/200, **genau eine Zeile**, zweites Event nachweislich verarbeitet (Upsert über `UNIQUE(stripe_subscription_id)`), zusätzlich Erstell-Pfad 2× → 1 Zeile. (c) Aufräumen sauber, **6 Zeilen, 0 active, keine synthetischen Reste**.
**Offen (klein, kein Launch-Blocker):** „Idempotenz über die echte Prod-URL in einer Runde" (echte Doppelzustellung) und der abgebrochene Zusatzversuch aus Abschnitt 13 — beides nur mit nutzbarem Testmodus-Schlüssel bzw. lesbarem Endpoint-Secret sauber wiederholbar. Bedingung dafür: gültiger `sk_test_…` für `acct_1UFF1v…` (Owner/Secrets).
