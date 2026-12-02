# Stripe Live-Umstieg — Vorbereitungsplan (Arbeitshypothese, NICHT umgesetzt)

**Stand:** 2026-09-29 · **Status:** reiner Ist-Zustands-Audit + Pfad. **Es wurde nichts geändert und nichts geschrieben** — keine Stripe-Schreiboperation, kein Deploy, keine Vercel-Env-Änderung, kein DB-Write, keine Checkout-Session.
**Alle Stripe-/DB-Lesezugriffe** liefen über das **Test-Konto** (`sk_test_…` aus der Shell-Env, Konto `acct_1UFF1vCcIt8AuaKq`, `country=DE`, `default_currency=eur`) bzw. reine `SELECT`s auf Neon.

> Dieses Dokument ist eine **Arbeitshypothese des Teams**, keine freigegebene Owner-Entscheidung. Alle Schritte in Teil 5 sind Vorschläge; Schreibschritte erst nach ausdrücklicher Owner-Freigabe.

---

## 1. Kurzfazit

1. Die App ist **modus-agnostisch gebaut**: der Key kommt ausschließlich aus `process.env.STRIPE_SECRET_KEY`, Preise werden per `lookup_key` aus Stripe geholt (`pro_monthly`, `pro_yearly`), Promo-Code per Code-String `BETA50`. **Für den Live-Betrieb ist damit KEINE Code-Änderung nötig** — nur Env-Werte plus Live-Objekte in Stripe.
2. **Kritischste Lücke:** die `subscriptions`-Tabelle hat **keinerlei Test/Live-Unterscheidung**. Stripe-IDs (`cus_`, `sub_`, `price_`) tragen in Test und Live **dasselbe Präfix** — die DB kann eine Test-Zeile nicht von einer Live-Zeile unterscheiden. Aktuell stehen **6 Zeilen, ALLE `plan_tier=pro` + `status=active`** in der Tabelle, die nach dem Umschalten als bezahlte Pro-Abos weiter gelten (je 200 Generierungen/Monat, dauerhaft, kostenlos).
3. **Der Webhook prüft `livemode` nicht.** Ein Event aus einem noch aktiven Test-Endpoint (oder ein Replay) würde auch nach dem Umschalten eine Pro-Zeile in die Produktions-DB schreiben.
4. Es gibt nur **einen** Env-Platz `STRIPE_WEBHOOK_SECRET`. Test- und Live-Endpoint können nicht gleichzeitig am gleichen URL verifiziert werden → der Test-Endpoint muss beim Cutover **deaktiviert/gelöscht** werden, sonst liefern Test-Zustellungen dauerhaft 400 (Retry-Rauschen), und wenn der Live-Secret falsch sitzt, zahlt ein Kunde und wird nie Pro.
5. Der Live-Betrieb ist heute **kein** Code-, sondern ein **Objekt- und Konfigurations-Umzug**: Live-Produkt/-Preise (19 €/190 €) + Live-Coupon/Promo `BETA50` + Live-Webhook-Endpoint + Live-Kundenportal-Konfiguration existieren noch nicht (im Testkonto: alles vorhanden, alles `livemode=false`).

---

## 2. Ist-Zustand TESTMODUS (Belege)

### 2.1 Stripe-Testkonto (read-only über `stripe.*.list/retrieve`)

| Objekt | Wert | livemode |
|---|---|---|
| Konto | `acct_1UFF1vCcIt8AuaKq…`, DE, eur, `charges_enabled=true`, `payouts_enabled=true` | – |
| Produkt | `prod_VG99bnlGJa0Kla` „Growimo Pro", `active=true`, `metadata.phase=8.3-e2e`, `tax_code=null`, kein `default_price` | **false** |
| Preis | `price_1UFcqo…IRIp4gf3` · 1900 eur / **month** · `lookup_key=pro_monthly` · `type=recurring`, `interval_count=1`, `usage_type=licensed`, `tax_behavior=unspecified`, `nickname=null` | **false** |
| Preis | `price_1UFcqp…ZyX348kt` · 19000 eur / **year** · `lookup_key=pro_yearly` · sonst identisch | **false** |
| Coupon (vom Promo genutzt) | **`BETA50`** · 50 % · `duration=forever` · `valid=true` · `applies_to=null` (⇒ gilt für **ALLE** Produkte/Preise, NICHT auf Pro beschränkt!) · `max_redemptions=null` · `times_redeemed=1` | **false** |
| Promo-Code | `promo_1UFdHL…odlSkHtD` · `code=BETA50` · `active=true` · `expires_at=null` · `max_redemptions=null` · `times_redeemed=1` · `promotion.coupon=BETA50` · `restrictions.first_time_transaction=false` | **false** |
| Zweiter Promo-Code | `promo_1UFd4j…RLbGzKZV` · `code=BETA50-1789404589` (Autoname, Rest einer Creation-Response), 0 Einlösungen | **false** |
| Zweiter Coupon | `uzZ3lNGb` · 50 % forever, ungenutzt (Duplikat) | **false** |

Belege für die 50 %: Die letzte echte Test-Session hat `amount_total=950 eur` statt 1900 → der Rabatt greift im Checkout-Pfad (`discounts:[{promotion_code: promo_…}]`).

**Wichtige API-Version-Details (dahlia `2026-08-26.dahlia`):** Der Promo-Code zeigt den Coupon **nicht** unter `coupon`, sondern unter `promotion: {type:'coupon', coupon:'…'}`. Der Checkout-Aufruf im Code erwartet weiterhin die **Promo-ID** (`promo_…`), nicht den Code-String — das passt.

### 2.2 Webhook-Endpoint (Test)

```
we_1UGFeaCcIt8AuaKqLEZ9rEHp  livemode=false  status=enabled  api_version=null
url = https://www.growimo.app/api/stripe-webhook
events(4) = checkout.session.completed, invoice.paid,
            customer.subscription.updated, customer.subscription.deleted
```
`api_version=null` = Konto-Default. Genau diese 4 Events deckt `processStripeEvent()` ab (alles andere → 200-ignore) — die Event-Liste aus dem Auftrag ist damit **verifiziert korrekt**.

### 2.3 Produktions-Erreichbarkeit des Endpoints (harmlos, kein Write)

| Aufruf | Antwort |
|---|---|
| `GET https://www.growimo.app/api/stripe-webhook` | **405** |
| `POST` ohne `stripe-signature` | **400** `Missing stripe-signature header` |
| `POST` mit gefälschter Signatur | **400** `Invalid signature` |

⇒ 400 statt 500 beweist: `STRIPE_WEBHOOK_SECRET` **ist in Production gesetzt und ladbar**, die Signaturkette ist live und scharf.

### 2.4 Billing-Portal-Konfiguration (Test)

`bpc_1UFdObCcIt8AuaKqyEu7OXon` · `active=true` · **`is_default=true`** · `livemode=false`.
Features: `customer_update` (name/email/address/phone), `invoice_history`, `payment_method_update`, `subscription_cancel` (Mode `at_period_end`), `subscription_pause=off`, `subscription_update=off`.
⇒ **Diese Konfiguration existiert nur im Testmodus.** Live hat per Default **keine** aktivierte Kundenportal-Konfiguration.

### 2.5 Test-Abos, Kunden, Sessions (Stripe)

- 8 Subscriptions im Testkonto (4 `active`, 4 `canceled`), alle auf `pro_monthly`; 3 `active` sind „echt" per Checkout entstanden (`sub_1UKjHi…` mit Discount `di_1UKjHf…` = Beta-50 %, `sub_1UGGP2…`, `sub_1UGGH9…`).
- 7 Kunden (Domains: `ctomail.io`, `growimo.test`, `example.com` — alles Test-/E2E-Identitäten).
- Letzte echte Test-Session: `status=complete`, `mode=subscription`, `payment_status=paid`, `amount_total=950 eur`, `success_url=https://www.growimo.app/app/billing?session_id={CHECKOUT_SESSION_ID}`, `cancel_url=…/app/pricing`, `client_reference_id=user_3JvPQaw88kW1uuNrD34EveW7hPR`.
  ⇒ Der `getOrigin()`-Fix (Commit `b03c1b1`) ist **prod-wirksam**: keine `localhost`-URLs mehr in neuen Sessions (nur die alten Sessions vom 15./27.09. tragen `localhost`/`127.0.0.1`).

### 2.6 DB (Neon) — `subscriptions`: **keine** Test/Live-Unterscheidung

Schema (real gelesen, `information_schema`):
```
id uuid PK · user_id uuid FK→users · stripe_customer_id text · stripe_subscription_id text
plan_tier text CHECK(free|pro) · status text CHECK(active|cancelled|expired)
current_period_end timestamptz · created_at · updated_at
Indizes: PK(id), idx(user_id), idx(stripe_customer_id),
         UNIQUE idx(stripe_subscription_id)
```
**Es gibt keine Spalte `livemode`, keinen Modus-Marker, keine Konvention.** Der Tarif wird *ausschließlich* aus dieser Tabelle gelesen:
`qGetPlanTier()` → `SELECT plan_tier FROM subscriptions WHERE user_id = … AND status='active' ORDER BY created_at DESC LIMIT 1` → `'pro'` sonst `'free'`.
`qGetSubscriptionForUser()` liefert analog die **neueste** Zeile (Billing-UI, Portal-Customer).

**Die 6 vorhandenen Zeilen (alle `pro`/`active`):**

| row | user (gekürzt) | stripe_customer_id | stripe_subscription_id | period_end | Herkunft |
|---|---|---|---|---|---|
| `6db82791…` | `user_3JKMIRGHp…` | `cus_test_e2e_probe` | `sub_e2e_probe` | 2026-10-14 | **E2E-Probe-Rest** (kein echtes Stripe-Objekt) |
| `2cbea154…` | `user_3JPGQxvcn…` | `cus_VGnsrR8kAH1WWO` | `sub_1UGGH9…` | 2026-10-16 | echtes **Test**-Abo |
| `a9cec2f2…` | `user_3JPHQZmaB…` | `cus_VGo0uqHD0btS4l` | `sub_1UGGP2…` | 2026-10-16 | echtes **Test**-Abo |
| `66fdeb5d…` | `user_3JZ1X21pN…` | **NULL** | **NULL** | 2026-10-19 | **kein Stripe-Bezug, trotzdem Pro** |
| `cfdf5136…` | `guard-test-mui…` | **NULL** | **NULL** | NULL | **kein Stripe-Bezug, trotzdem Pro** |
| `9d5c2707…` | `user_3JvPQaw88…` | `cus_VLQ7ZBRPoDKm9C` | `sub_1UKjHi…` | 2026-10-28 | echtes **Test**-Abo (Beta-50 %, Klickdurchlauf) |

Nebenbefunde: `users` = 23 Zeilen, alle E-Mail-Domains der Sub-Zeilen = `growimo.local` (synthetisch/Test). `usage_monthly` (user_id, period, count, updated_at) trägt **keinen** Tarif — der kommt nur aus `subscriptions`. `beta_signups`: **25 Zeilen, alle `approved=true`** (Domains u. a. `ctomail.io`, `web.de`, `gmail.com`, `test.com`, `example.com`).

**Antwort auf die Kernfrage des Auftrags:** Man kann Test- und Live-Zeile in der DB **nicht** unterscheiden. Stripe vergibt `cus_`/`sub_`/`price_` in beiden Modi mit identischem Präfix (kein `_test_` wie bei `cs_test_…`/`evt_test_…`). Unterscheidbar sind sie nur über **Stripe selbst** (`retrieve(id).livemode`) — nicht lokal.

### 2.7 Code — wo der Key herkommt, und was fehlt

| Datei | Key/Verhalten |
|---|---|
| `src/stripe/checkout.ts` | `process.env.STRIPE_SECRET_KEY` → `new Stripe(secretKey)` **ohne `apiVersion`** (SDK-Default). Preise per `prices.list({lookup_keys:[…]})`, Fallback-Fehlertext wenn leer. Beta-Rabatt serverseitig über `beta_signups (approved)` + `STRIPE_BETA_PROMO_CODE \|\| 'BETA50'` → `promotionCodes.list({code, active:true})` → `discounts:[{promotion_code: id}]`. Fehlt der Code → **kein Discount, kein Fehler** (bewusst fail-closed). |
| `src/stripe/portal.ts` | identischer Key-Bezug; `billingPortal.sessions.create({customer, return_url})` — **ohne `configuration`** ⇒ es greift die Konto-Default-Konfiguration (Test: `bpc_1UFdOb…`, Live: noch keine). |
| `src/stripe/invoices.ts` | Key-Bezug; `invoices.list({customer})` + `subscriptions.retrieve` für `current_period_end` (Item-Pfad dahlia). Kommentar „NUR Testmodus" (Zeile 6) ist **veraltet/irreführend**, technisch modus-agnostisch. |
| `src/stripe/subscription.ts` | `stripeConfigured = Boolean(process.env.STRIPE_SECRET_KEY)` — rein auf Existenz geprüft, **kein Modus-Check**. |
| `src/stripe/origin.ts` | `PUBLIC_SITE_URL` → Request-Origin → `https://www.growimo.app`. Nie localhost. |
| `src/api/stripe-webhook.ts` | `STRIPE_WEBHOOK_SECRET`-Gate (500 wenn leer, fail-closed), `constructEventAsync` über den **Rohbody**, dann `processStripeEvent`. **Kein `event.livemode`-Check, kein `events.declared`-Check, kein Modus-Vergleich mit dem Key.** |
| `src/db/schema.ts` | `subscriptions` **ohne** `livemode`. |
| `src/store/subscriptions.ts` | `isStripeConfigured()` liest `import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY` — **in Vercel Production nicht gesetzt** ⇒ clientseitig immer `false`; praktisch irrelevant, weil die ServerFn `stripeConfigured` (aus `STRIPE_SECRET_KEY`) Vorrang hat (`stripeConfigured ?? isStripeConfigured()` in `pricing.tsx`/`billing.tsx`). |

**Grep-Beleg:** `livemode` kommt im gesamten `src/` **kein einziges Mal** vor. Es gibt **keine** Live/Test-Erkennung.

### 2.8 Umgebung (Vercel Production + Computer)

`bunx vercel env ls production` (Projekt `growimo/site`, **nur Namen**, Werte „Hidden/Secret"):
`STRIPE_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY`, `ANALYTICS_SALT`, `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `OPENAI_API_KEY`, `DATABASE_URL`.

- `PUBLIC_SITE_URL` **fehlt** (unkritisch: `origin.ts` fängt es ab) · `STRIPE_BETA_PROMO_CODE` **fehlt** (Default `BETA50` greift im Code) · `VITE_STRIPE_PUBLISHABLE_KEY` **fehlt** (irrelevant, s. o.).
- Auf dem Computer: `/etc/profile.d/cto-env-vars.sh` enthält `export STRIPE_SECRET_KEY='sk_test_…'` (Testmodus, Wert hier nicht abgedruckt). **`STRIPE_WEBHOOK_SECRET` liegt dort NICHT** — nur in Vercel, Typ „Secret" ⇒ **nicht auslesbar**, auch nicht per `vercel env pull` (`[SENSITIVE]` / leere Werte).

### 2.9 Zusatzbefund mit direkter Monetarisierungs-Wirkung: Beta-Access-Gate

`src/routes/app.tsx` prüft **jede** `/app`-Seite (inkl. `/app/pricing`, `/app/billing`) gegen `/api/beta-access` → `beta_signups.approved=true`. Nicht-gelistete angemeldete Nutzer sehen den **`WaitlistScreen`** statt der App. Konsequenz für den Live-Start: kaufen können derzeit **nur die 25 freigeschalteten Beta-E-Mails**. Das ist für einen kontrollierten Live-Start sogar günstig (kleiner, bekannter Käuferkreis), **muss aber vor dem Public Launch weg** — sonst zahlt ein neuer Live-Kunde 19 € und landet im Wartelisten-Screen.

---

## 3. Test/Live-Vermischung — Analyse und Empfehlung (NUR Empfehlung, nichts geändert)

**Befund:** Nach dem Umschalten auf Live-Keys liest die App dieselbe `subscriptions`-Tabelle. Die 6 Pro-Zeilen bleiben wirksam:
- 3 Zeilen mit echten **Test**-Abo-IDs → Zugriff bleibt „bezahlt" (200/Monat) für Nutzer, die nie im Live-Modus gezahlt haben;
- 2 Zeilen **ohne** Stripe-Bezug (`NULL`/`cus_test_e2e_probe`) → Pro ohne jeden Zahlungsnachweis (die checkt kein Code pfad — solange `plan_tier='pro' AND status='active'` reicht es);
- `/app/billing` würde für eine Test-Zeile mit dem **Live**-Key `invoices.list({customer: cus_VLQ7…})` aufrufen → Stripe kennt den Kunden live nicht → `error='invoice_fetch_failed'` (fail-soft, aber sichtbarer Fehlerkasten beim Nutzer).

**Empfehlung (Owner-Entscheid, weil Datenlöschung):**
1. **Vor** dem Key-Wechsel die Test-Zeilen bereinigen: `status='expired'` + `current_period_end=NULL` (schonendste Variante, Audit-Spur bleibt) — oder die 2 Zeilen ohne Stripe-Bezug + die E2E-Probe-Zeile löschen. Danach `SELECT`-Gegenprobe, dass kein `plan_tier='pro' AND status='active'` ohne **Live**-Nachweis übrig ist.
2. **Additiv** (Code, separater Auftrag): Spalte `livemode boolean` (+ Backfill `false` für die Testphase) und im Webhook `event.livemode` mitschreiben/abgleichen, plus `qGetPlanTier` auf `livemode = <aktueller Modus>` filtern. Erst damit ist „Test/Live-Mix" strukturell ausgeschlossen statt nur einmalig aufgeräumt.
3. Die beiden Test-Subscriptions im Testkonto selbst **nicht** anfassen (sie bleiben Testmodus, stören Live nicht — Stripe trennt Modi serverseitig). Nur die DB-Zeilen sind das Problem.

---

## 4. Was Live fehlt, was Test schon hat

| Objekt | Test | Live |
|---|---|---|
| Produkt „Growimo Pro" | ✅ `prod_VG99bnl…` | ❌ muss angelegt werden |
| Preis `pro_monthly` 19 €/Monat | ✅ | ❌ |
| Preis `pro_yearly` 190 €/Jahr | ✅ | ❌ |
| Coupon 50 % `forever` + Promo-Code `BETA50` | ✅ (`times_redeemed=1`) | ❌ |
| Webhook-Endpoint `/api/stripe-webhook` mit 4 Events | ✅ `status=enabled` | ❌ (und der Test-Endpoint muss weg, s. Risiko R3) |
| Kundenportal-Konfiguration (`is_default`) | ✅ `bpc_1UFdOb…` | ❌ (Dashboard-Aktivierung nötig) |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` in Vercel Prod | ✅ (Testwerte) | ❌ (müssen ersetzt werden) |

---

## 5. Live-Umstiegspfad

### A) Schritte, die WIR mit einem Live-Secret-Key per Stripe-API selbst erledigen können
(Vorbereitet, **nicht ausgeführt** — braucht `sk_live_…`. Reihenfolge so, dass jeder Schritt idempotent/lesbar bleibt.)

1. **Modus-Assertion**: `stripe.accounts.retrieve()` + Gegenprobe, dass jede Liste `livemode=true` liefert. Abbruch, wenn `false` (dann ist der übergebene Key kein Live-Key).
2. **Live-Produkt** anlegen (Werte 1:1 wie Test, ohne das Test-Metadatum):
   `products.create({ name:'Growimo Pro', metadata:{ phase:'live-launch' } })` → `prod_live…` merken.
3. **Live-Preise** mit denselben `lookup_keys` (der Code sucht ausschließlich über sie):
   - `prices.create({ product: prod_live, unit_amount:1900, currency:'eur', recurring:{interval:'month'}, lookup_key:'pro_monthly' })`
   - `prices.create({ product: prod_live, unit_amount:19000, currency:'eur', recurring:{interval:'year'}, lookup_key:'pro_yearly' })`
   - `tax_behavior` bewusst auf `unspecified` lassen (Test-Parität) — **außer** der Owner entscheidet sich vorher für Stripe Tax; dann vorher klären (ändert den angezeigten Bruttobetrag, s. R6).
   - `lookup_key` ist **konto-global pro Modus eindeutig** — ein zweiter Lauf schlägt fehl, deshalb vorher `prices.list({lookup_keys:[…]})` prüfen (idempotenter Skip).
4. **Live-Coupon + Promo-Code** (Beta-Versprechen: 50 %, lebenslang, nur Pro):
   - `coupons.create({ id:'BETA50', percent_off:50, duration:'forever', name:'Beta 50 %', applies_to:{ products:[prod_live] } })`
     → Verbesserung gegenüber Test: mit `applies_to` auf Pro **begrenzt** (im Test gilt der Coupon für alles).
   - `promotionCodes.create({ coupon:'BETA50', code:'BETA50', active:true })`
   - **Der Code-String muss exakt `BETA50` sein** (oder `STRIPE_BETA_PROMO_CODE` in Vercel wird gesetzt) — sonst greift der Rabatt stillschweigend nicht (fail-closed ohne Fehlermeldung).
5. **Live-Webhook-Endpoint** per API, mit genau der aus dem Code verifizierten Event-Liste:
   `webhookEndpoints.create({ url:'https://www.growimo.app/api/stripe-webhook', enabled_events:['checkout.session.completed','invoice.paid','customer.subscription.updated','customer.subscription.deleted'], description:'Growimo Prod (live)' })`
   → Die **Create-Antwort enthält `secret` (`whsec_…`) genau einmal**. Sofort in eine 0600-Datei schreiben, **niemals** nach stdout/Chat, nur `prefix`/`len` loggen. `api_version` nicht setzen (Konto-Default = dahlia, identisch zum Testkonto).
6. **Kundenportal live aktivieren**: Dashboard → Einstellungen → Abrechnung → Kundenportal (Live-Modus) auf „aktiv" setzen und die gewünschten Funktionen wie im Test wählen. Alternativ per API: `billingPortal.configurations.create({ is_default:true, features:{…}, business_profile:{…} })` — Dashboard-Weg ist der verlässlichere, weil die Portal-Aktivierung im Live-Modus an zusätzlichen Bedingungen hängt (Geschäftsdaten/Konto).
7. **Verifikations-Skripte** (read-only, gleiche Struktur wie dieses Audit) für Live: Produkte/Preise/`lookup_keys`, Coupon/Promo, Endpoint (`livemode=true`), Portal-Konfiguration — als Belegdatei ablegen.

> Der Stripe-Client ist **API-version-kompatibel mit Live**: es wird kein `apiVersion` gepinnt, es gilt der Konto-Default — und die API-Version ist **konto-weit, nicht modus-spezifisch**, d. h. die dahlia-Eigenheiten (`invoice.parent.subscription_details.subscription`, `current_period_end` am Item, `promotion.coupon`) gelten im Live-Modus identisch. Der Handler deckt beide Formen ab.

### B) Owner-Aktionen (nur er kann das)
1. **Live-Secret-Key** aus dem Stripe-Dashboard holen: Entwickler → API-Schlüssel → Umschalter **„Testmodus" aus** → „Geheimer Schlüssel" → Reveal/„Roll key". (`sk_live_…`, nur einmal sichtbar.)
2. **Key-Übergabe** (Abschnitt C) wählen — **nicht** im Chat.
3. **Live-Webhook**: entweder uns den API-Weg machen lassen (A5, empfohlen) **oder** selbst im Dashboard: Entwickler → Webhooks → „Endpoint hinzufügen" → URL `https://www.growimo.app/api/stripe-webhook` → exakt die 4 Events → Signing-Secret kopieren.
4. **Test-Endpoint deaktivieren/löschen** (`we_1UGFeaC…`, `livemode=false`) — sonst zwei Endpoints, ein Secret-Slot (R3). Wenn der Testbetrieb parallel weiterlaufen soll: Test-Endpoint auf eine **andere URL** legen (z. B. Vercel-Preview) oder bewusst akzeptieren, dass Test-Zustellungen nach dem Secret-Tausch 400 liefern.
5. **Live-Kundenportal** aktivieren (A6).
6. **Freigabe für die Live-E2E-Prüfung** (Abschnitt E) — inkl. 0-€-Variante über 100-%-Coupon: dass der Owner eine Live-Subscription mit eigener Karte abschließt (0 € Belastung) und danach wieder kündigt.
7. **Entscheid über die Test-Zeilen** in der DB (Abschnitt 3): bereinigen ja/nein, Umfang, Zeitpunkt.
8. **Freigabe des Public-Launch-Gates**: heute nur 25 Beta-E-Mails können kaufen (2.9). Für kontrollierten Live-Start ggf. bewusst **so lassen** und erst nach der Live-E2E öffnen.
9. **Live-Steuer-/Geschäftsdaten** prüfen (USt/Stripe Tax, Rechnungsangaben, UID, Rechnungs-PDF-Sprache) — betrifft echte Rechnungen; wir können das nicht übernehmen (Test-Konto zeigt `tax.settings.updated`, `business_profile.name=undefined` in Test).

### C) Key-Übergabe OHNE Secret im Chat — geprüft, mit Empfehlung

**Was lesbar ist (geprüft):**
- ✅ **Owner-Secrets landen auf dem Engineer-Rechner als Env-Variablen.** Beleg: `/etc/profile.d/cto-env-vars.sh` enthält aktuell `export STRIPE_SECRET_KEY='sk_test_…'`. Wenn der Owner den **Live**-Key unter dem **gleichen Namen** auf Settings → Secrets speichert, kann der Engineer ihn lokal lesen und Live-Skripte fahren — der Wert geht **nie** durch den Chat.
- ❌ **Die Vercel-Werte sind nicht lesbar:** `bunx vercel env ls` zeigt nur Namen/Typ „Secret"; `vercel env pull` liefert `[SENSITIVE]`; die API mit `?decrypt=true` gibt einen leeren Wert. `STRIPE_WEBHOOK_SECRET` existiert **nur** dort.
- ❌ Eine „Secrets-Seite" selbst (Weboberfläche) ist für mich nicht aufrufbar — lesbar ist nur die daraus erzeugte Env-Datei auf dem Rechner.

**Empfohlener Weg (deterministisch, ohne Chat-Exposition):**
1. Owner speichert **`STRIPE_SECRET_KEY` = `sk_live_…`** auf Settings → Secrets. (Name exakt beibehalten — wir lesen ihn aus der Env, nicht aus dem Chat.)
2. Engineer führt A1–A7 mit diesem Key aus, holt aus der Create-Antwort das **Live-`whsec_…`** und schreibt es in eine 0600-Datei.
3. Engineer setzt **beide** Werte in **Vercel Production** per CLI aus der lokalen Env/Datei, ohne sie auszugeben (Muster wie beim dokumentierten Webhook-Secret-Recovery):
   ```
   bunx vercel env rm STRIPE_SECRET_KEY production --yes
   cat /tmp/stripe_live_key | bunx vercel env add STRIPE_SECRET_KEY production
   bunx vercel env rm STRIPE_WEBHOOK_SECRET production --yes
   cat /tmp/whsec.live | bunx vercel env add STRIPE_WEBHOOK_SECRET production
   ```
   danach **neu deployen** (`bash build-vercel.sh && bunx vercel deploy --prebuilt --prod --yes`) — ein Prebuilt-Deploy übernimmt neue Env-Werte **nicht**.
4. Temp-Dateien löschen (`shred -u`).

**Exakte Env-Namen:** `STRIPE_SECRET_KEY` (Live-Key, ersetzt den Testwert), `STRIPE_WEBHOOK_SECRET` (Signing-Secret des **Live**-Endpoints), optional `STRIPE_BETA_PROMO_CODE` (nur nötig, wenn der Live-Code **nicht** `BETA50` heißen soll). `PUBLIC_SITE_URL` ist optional (Fix greift), `VITE_STRIPE_PUBLISHABLE_KEY` bleibt unnötig.

**Fallback-Weg (Owner-only, ohne Live-Key auf dem Engineer-Rechner):** Owner setzt beide Namen direkt im Vercel-Dashboard (Projekt → Settings → Environment Variables → Production) und legt den Live-Webhook selbst an. Nachteil: Die Verifikation ist dann nur **indirekt** möglich (Endpoint-Antworten + DB-Zeile nach einer echten/0-€-Live-Zahlung), weil wir das Signing-Secret nicht kennen; ein signierter Smoke-Test wie im Testmodus entfällt.

### D) Cutover-Reihenfolge (Vorschlag, 1 Fenster mit <5 min Ausfall des Kauf-Wegs)
1. DB-Bereinigung der Test-Zeilen (nach Freigabe, Abschnitt 3).
2. Live-Objekte in Stripe anlegen: Produkt → Preise → Coupon/Promo `BETA50` → Portal aktivieren → **Webhook zuletzt** (Signing-Secret holen).
3. Test-Webhook-Endpoint deaktivieren.
4. Beide Env-Werte in Vercel Production setzen → **neu deployen**.
5. Verifikation E (unten). Erst danach Zahlungen bewerben.

### E) Verifikation nach dem Umschalten
1. **Webhook-Erreichbarkeit** (harmlos): `GET` → 405 · `POST` ohne Signatur → 400 `Missing stripe-signature header` (400 statt 500 = Secret geladen) · `POST` mit falscher `v1` → 400 `Invalid signature`.
2. **Signierter Live-Test** ist ohne Live-Secret lokal nicht möglich; wenn der Weg C gewählt wird, kann ein synthetischer Event **mit dem Live-Secret** signiert und gegen die URL gespielt werden (Vorsicht: der Live-Handler prüft `livemode` nicht, ein synthetischer Event **schreibt** in die Prod-DB — nur mit Aufräumen/`DATABASE_URL=bogus`-Harness wie im Skill).
3. **Kontrollierter echter Live-Kauf = 0 €**: Live-Coupon 100 % (`duration:'once'`), promo-code-gebunden, Test-Subscription des Owners auf `pro_monthly` → `amount_total=0` → echte Live-Event-Kette (checkout.session.completed → invoice.paid → customer.subscription.updated) → DB-Zeile `pro/active` → danach kündigen + Coupon/Promo löschen. Kein echter Zahlungsfluss, volle Beweiskraft. **Braucht ausdrückliche Owner-Freigabe.**
4. **Portal**: `/app/billing` → „Abo verwalten" muss eine **Live**-Portal-Session öffnen (kein `No configuration provided`-Fehler).
5. **Beta-Rabatt**: Checkout-Seite des Test-/Owner-Accounts zeigt 9,50 € statt 19 € (Rabatt greift live).

### F) Rollback
Testwert in `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET` zurücksetzen + `vercel env rm/add` + Redeploy; Test-Endpoint wieder aktivieren. Der Rollback ist jederzeit möglich, weil im Code **nichts** geändert wird (nur Env + Stripe-Objekte). Einzige irreversible Aktion ist die DB-Bereinigung → vorher `pg_dump`-Sicherung der `subscriptions`-Tabelle.

---

## 6. Risiken und Lücken

**R1 — Test-Abos werden nach dem Umschalten zu kostenlosen Live-Pro-Abos (kritisch).**
6 DB-Zeilen `pro/active`, 5 davon ohne jeden Live-Zahlungsbezug (2 sogar ohne Stripe-ID); die DB kennt keinen Modus, `qGetPlanTier` schaut nur auf `plan_tier`+`status`. Wirkung: dauerhaft 200 Generierungen/Monat gratis, `usage_monthly`-Schutz ausgehebelt; `/app/billing` zeigt zusätzlich `invoice_fetch_failed` (Test-`cus_` gegen Live-Key). → Abschnitt 3.

**R2 — Der Webhook prüft `livemode` nicht (kritisch).**
`processStripeEvent` schreibt unabhängig vom Modus. Ein Test-Event (alter Endpoint, Replay, manueller `Stripe CLI`-Trigger gegen die Prod-URL) erzeugt eine Pro-Zeile in der Produktions-DB. → Empfehlung: `event.livemode` gegen den Key-Modus prüfen (fail-closed) *und/oder* den Test-Endpoint deaktivieren; mittelfristig `livemode`-Spalte.

**R3 — Nur EIN `STRIPE_WEBHOOK_SECRET`, aber zwei Endpoints auf derselben URL (kritisch für den Cutover).**
Solange der Test-Endpoint aktiv ist, liefert er nach dem Secret-Tausch 400 (Stripe-Retries, Log-Rauschen); umgekehrt gilt: sitzt das **Live**-Secret falsch, zahlt der Kunde live und bleibt `free` — der Handler antwortet 400/500, Stripe retried, aber der Nutzer merkt nichts. Deshalb: Test-Endpoint beim Cutover deaktivieren, Live-Secret **vor** der Kauf-Freigabe verifizieren (E1), und den Fehler nicht stillschweigend lassen.
*Sekundär (kleiner):* Die Signaturprüfung prüft die *Signatur*, nicht die *Zustellquelle* — bei einem geleakten Live-Secret wäre ein beliebiger Pro-Event einschleusbar (Standard-Stripe-Risiko, nur benannt).

**R4 — Beta-50-%-Versprechen bricht still, wenn der Live-Promo-Code fehlt (mittel).**
`checkout.ts` behandelt den fehlenden Code als „kein Discount, kein Fehler" (fail-closed). Ohne Live-Coupon/Promo zahlt ein Beta-Nutzer 19 € statt 9,50 € — öffentlich zugesagter lebenslanger Rabatt verletzt, ohne Fehlermeldung. Zusätzlich: `STRIPE_BETA_PROMO_CODE` ist in Vercel nicht gesetzt → der Live-Code **muss** `BETA50` heißen (oder die Env-Variable gesetzt werden). Und der Live-Coupon sollte per `applies_to` auf Pro begrenzt werden (der Testcoupon gilt für alles).

**R5 — Beta-Access-Gate blockiert neue zahlende Kunden (mittel, Monetarisierung).**
`/app/*` ist auf `beta_signups.approved=true` gegated → nach dem Live-Start können nur die 25 Beta-E-Mails kaufen/arbeiten; jeder neue Interessent landet statt im Checkout im Wartelisten-Screen. Für einen kontrollierten Start akzeptabel, **vor** Public Launch zwingend zu öffnen (Phase 10).

**R6 — Live-Steuer/Rechnungsstellung (mittel, Owner).** `tax_behavior=unspecified` in Test; sobald im Live-Modus Stripe Tax/Reverse-Charge aktiv wird, weicht der angezeigte Betrag (19 € netto vs. brutto) und die Rechnungspflichten ändern sich. `business_profile` ist im Test leer → Live-Geschäftsdaten/Rechnungsangaben prüfen. Nicht durch uns entscheidbar.

**R7 — Kleinere Lücken.** (a) Live-Kundenportal hat per Default keine aktive Konfiguration → `/app/billing` „Abo verwalten" kann fehlschlagen. (b) Fehlt der Live-Preis `pro_monthly`, ist Checkout fail-closed mit klarer Meldung (`No Stripe price found…`) — saubere Lücke, aber Kauf unmöglich. (c) Ein Prebuilt-Deploy übernimmt neue Env-Werte nicht → Redeploy zwingend. (d) `src/stripe/invoices.ts`-Kommentar „NUR Testmodus" und `isStripeConfigured()` (clientseitig immer `false`) sind Kosmetik, aber irreführend für den nächsten Leser.

---

## 7. Was in diesem Audit NICHT gemacht wurde (Abgrenzung)

- Keine Stripe-Schreiboperation (nur `list`/`retrieve`), keine Checkout-Session mit Zahlung, keine echte Zahlung.
- Kein Deploy, keine `vercel env`-Änderung (nur `env ls` = Namen), keine `env pull`-Werte.
- Keine DB-Writes (nur `SELECT` über `information_schema`/`pg_indexes`/Tabellen).
- Keine Wert-Wiedergabe von Secrets (nur Präfix/Länge/Mode; Test-IDs sind keine Secrets).
- Kein Commit, keine Repo-Änderung — diese Datei ist neu und **untracked**.
