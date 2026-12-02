# Stripe-Refund 9,50 € — Verifikation in Growimo (read-only)

**Datum:** 2026-10-07 · **Fenster:** 13:10–13:17 UTC · **HEAD:** `df1b028` · **Read-only:** 0 DB-Writes,
0 Stripe-Writes, kein Commit/Push, 0 Tracked-Dateien verändert (nur diese neue, untracked Evidence-Datei).
Nur SELECTs, Vercel-Logs, Lesezugriffe auf Prod-Endpunkte.

**Auftrag:** Ist der Refund-Status (Owner hat 9,50 € im Stripe-Dashboard „Growimo" vollständig
zurückerstattet) in Growimo/Rechnungsverlauf und Logs sichtbar?

## Kurzantwort

| Frage | Antwort | Kernbeleg |
|---|---|---|
| Refund-Status in **Growimo** (Billing/Rechnungsverlauf) sichtbar? | **NEIN** | `InvoiceSummary` kennt nur `amountPaid` + `status`; i18n kennt nur „Bezahlt/Offen/Storniert"; Stripe lässt `invoice.status` nach einem Refund auf `paid` → App zeigt weiter „Bezahlt 9,50 €" |
| Refund-Event im **Vercel-Runtime-Log** sichtbar? | **NEIN** | 0× `POST /api/stripe-webhook` im Fenster 12:19:11→13:14:47 (Liveliness-Beleg, s. u.) |
| Refund-Spur in der **App-DB**? | **NEIN** (by design) | keine `invoices`-Tabelle; `subscriptions.updated_at` unverändert `11:58:30.884Z` (2 Reads, 4 min Abstand) |
| Refund in **Stripe** wirksam? | **JA** (Owner-Angabe/Dashboard) | nicht aus Growimo heraus prüfbar — Zahlung/Kunde liegen im persönlichen Konto `acct_1UFF1vCcIt8AuaKq`, plattformverbundenes Konto sieht sie nicht |

**Einordnung:** Der Refund ist funktional wirksam (Geld zurück), aber die App bildet Refunds
**modellbedingt nicht ab** — weder in der Anzeige noch im Log noch in der DB. Das ist **keine**
Fehlfunktion des Refunds, sondern eine bekannte Modellgrenze (s. u.). Kein Fix ohne Owner.

## 1) Code-Befund (Quelle der Modellgrenze)

`src/api/stripe-webhook.ts` → `processStripeEvent()` behandelt **genau 4 Event-Typen**:

| Event | Wirkung |
|---|---|
| `checkout.session.completed` | Zeile anlegen/aktualisieren |
| `invoice.paid` | Status `active`, Periodenende |
| `customer.subscription.updated` | Status/Periodenende |
| `customer.subscription.deleted` | Status `expired` |
| **alles andere** (inkl. aller refund-bezogenen Events) | **200-ignorieren, kein DB-Zugriff, keine UI-Wirkung** |

- **`grep -ri "refund" src/` → 0 Treffer** (kein `charge.refunded`, kein `amount_refunded`,
  kein `payment_intent.refunded`, kein `credit_note.*`, kein `invoice.updated`).
- `src/stripe/invoices.ts` → `InvoiceSummary` mappt aus `stripe.invoices.list()` **nur** `amount_paid`
  und `status` (plus Nummer/Datum/PDF) — es gibt **kein** Refund-Feld im Response-Typ.
- `src/routes/app/billing.tsx:194` → `invoiceStatusLabel()` kennt genau drei Zustände
  (`billing_invoice_paid` „Bezahlt" · `billing_invoice_open` „Offen" · `billing_invoice_void` „Storniert",
  `src/i18n/de.ts:578`) — **kein** „Zurückerstattet".
- Stripe-Semantik: Eine Erstattung erzeugt `charge.refunded` / Credit Note; sie setzt `invoice.status`
  **nicht** auf einen Refund-Zustand (bleibt `paid`) und `amount_paid` bleibt stehen. Selbst mit
  Zustellung würde die App also weiter „Bezahlt" rendern — es fehlt zusätzlich die Handler-Seite.

→ **Refunds sind in Growimo nirgends modelliert** (Handler, Response-Typ, UI/i18n, DB).

## 2) Vercel-Runtime-Log (read-only)

`bunx vercel logs https://www.growimo.app --json`, 3 Fetches (13:11–13:16 UTC).

| Messwert | Wert |
|---|---|
| Fenster (Fusion der Fetches) | **12:19:11.864Z → 13:14:47.038Z**, 16 Einträge |
| `POST /api/stripe-webhook` im Fenster | **0** |
| `refund`/`charge.refunded`/`credit_note` in Request ODER Console-`logs[]` | **0 Treffer** |
| Status-Histogramm | 200 ×14 · 404 ×2 (nur Bot-Scans `/xmlrpc.php`, `/favicon.ico`) |
| 400 (Signatur) / 500 (Verarbeitung) | **0** |
| Console-`stripe`/`webhook`/`error`-Zeilen | **0** |

**Liveliness-Beleg (negativ-Beweis abgesichert):** die Fenster bewegten sich mit meiner eigenen
Aktivität — sichtbar sind `13:11:42 GET /` und `13:12:51 GET /app` (meine Sonden),
`13:13:31 GET /` (Liveliness-Probe) sowie meine 5 lesenden
`GET /_serverFn/1e32769b…`-Aufrufe 13:14:09–13:14:47. Das Fenster reicht also bis 13:14:47Z und
enthält meine Requests ⇒ **die Abwesenheit einer Refund-Zustellung ist ein echter Negativbeleg**,
kein Log-Fenster-Artefakt. (Das Fenster beginnt 12:19:11Z; die Checkout-Zustellungen 11:58:29.779Z /
11:58:30.604Z sind aus der Voruntersuchung `stripe-kuendigung-verify-2026-10-07.md` belegt, danach 0.)

**Aussage:** Über den gesamten Zeitraum Kündigung (~12:08) **und** Refund (Owner, ~12:2x–12:4x)
ist **kein einziges Event** an `/api/stripe-webhook` zugestellt worden — weder refund-bezogen noch
anderes. Offen bleibt, welche Events der Endpoint im Owner-Konto abonniert hat (nicht lesbar);
für Growimo ist es irrelevant, weil der Handler refund-bezogene Typen ohnehin nur 200-ignoriert.

## 3) App-Anzeige (Live-ServerFn) — diesmal **nicht** verifizierbar (ehrlicher Vorbehalt)

Der Auftrag sah einen frischen, lesenden `getBillingOverview`-Aufruf mit kurzlebiger Owner-Session vor.
Das gelang **nicht**, read-only nicht umgehbar:

| Versuch | Ergebnis |
|---|---|
| `POST api.clerk.com/v1/sessions {user_id: user_3H2tr…}` mit `CLERK_SECRET_KEY` aus `.env` | **404** `No user was found with id …` (Key ist `sk_test_`, 50 Zeichen) |
| `GET /v1/users/user_3H2tr…` (derselbe Key) | **404** — die Owner-Identität liegt in einer anderen Clerk-Instanz als der lokale Key |
| vorhandenes Session-JWT aus der Voruntersuchung (`/tmp/sess.jwt`, 09:30Z) | `GET /_serverFn/1e32769b…` → **byte-identisch** zur Antwort **ohne** Cookie (jeweils 200, 380 B, `x-vercel-cache: MISS`) ⇒ JWT abgelaufen/abgelehnt, `invoices:[]` |
| Prod-Live-Key aus Vercel | nur `[SENSITIVE]` (`vercel env pull`), nicht lesbar |

⇒ Es ist **kein** frischer Blick des Owners auf `/app/billing` erzeugt worden. Stattdessen die
**Basismessung vor dem Refund** (dieselbe Rechnung, gestern/heute belegt in
`docs/checkout-live-e2e-verifikation-2026-10-07.md`): `amountPaid 950 / eur`, `status paid`,
Nummer `83SWNKUD-0001`, `error:null` — genau die Felder, die der Code heute noch liest und die
Stripe nach einem Refund unverändert lässt. Die Anzeige-Aussage „weiterhin Bezahlt 9,50 €" stützt
sich daher auf **Code + Stripe-Semantik + unveränderte Felder**, nicht auf einen neuen Live-Read.
Wer einen frischen Live-Beweis will, braucht eine Owner-Session (Owner-Aktion) — kein Fix nötig.

## 4) App-DB (read-only)

- Tabellenliste (bekannt, bestätigt): **keine** `invoices`-Tabelle → Rechnungen kommen live aus Stripe,
  es gibt keinen Ort für einen „refunded"-Status.
- `subscriptions` des Owners (`sub_1UNtUMCcIt8AuaKq0nSDylRi`, `cus_VOgqXAMdozrKwF`):
  `status='active'`, `plan_tier='pro'`, `current_period_end=2026-11-07T11:57:13.000Z`,
  **`updated_at=2026-10-07T11:58:30.884Z`** — zweimal gelesen (13:11:5x und 13:15:24Z) **unverändert**,
  d. h. kein Event (Kündigung/Refund) hat die Zeile angefasst.
- Keine `usage_monthly`-Änderung, kein Zugriffs-/Geld-Effekt durch den Refund (Abo lief weiter ab 07.11.).

## 5) JA/NEIN-Tabelle

| Behauptung | Ergebnis | Belegwert |
|---|---|---|
| Refund-Status in Growimo/Rechnungsverlauf sichtbar | **NEIN** | kein Refund-Feld in `InvoiceSummary`; i18n nur Bezahlt/Offen/Storniert (`de.ts:578`); `grep -ri refund src/` = 0 |
| Webhook-Event zum Refund angekommen | **NEIN** | 0× `POST /api/stripe-webhook` in 12:19:11→13:14:47Z (live-Fenster, eigene Requests sichtbar) |
| Handler könnte Refund überhaupt verarbeiten | **NEIN** | `stripe-webhook.ts` behandelt 4 Event-Typen, alle anderen → 200-ignorieren ohne Wirkung |
| Refund in App-DB gespeichert | **NEIN** | keine `invoices`-Tabelle; `subscriptions.updated_at` 11:58:30.884Z unverändert |
| Anzeige der Rechnung 83SWNKUD-0001 | **weiterhin „Bezahlt" / 9,50 €** (code-/semantikbasiert) | Felder `status`/`amount_paid` bleiben nach Refund unverändert; Live-Read post-Refund nicht möglich (Clerk-Zugang fehlt) |
| Signatur-/Verarbeitungsfehler im Fenster | **NEIN** | 0× 400, 0× 500, 0 Console-Fehler |
| Refund in Stripe selbst wirksam | **JA** (Owner-Dashboard) | außerhalb Growimos; Konto `acct_1UFF1vCcIt8AuaKq` nicht über die Plattform lesbar |

## 6) Hygiene

- **0** modifizierte getrackte Dateien (`git status --porcelain | grep -v '^??'` → 0), kein Commit/Push.
- **0** DB-Writes (nur `SELECT`), **0** Stripe-Writes, kein Checkout-/Portal-/Refund-Aufruf.
- Clerk: `POST /v1/sessions` schlug fehl (404) ⇒ **keine** Session angelegt ⇒ nichts zu widerrufen;
  keine fremden Owner-Sessions angefasst.
- Temp-Skripte lagen ausschließlich unter `/tmp` (`rf_*.ts`, `rf_*.out`, `rf_logs*.json`) und wurden gelöscht.
- Keine Secrets in dieser Datei (nur ID-Präfixe).

## 7) Empfehlung für den Abschlussbericht an den Owner

1. Der Refund ist **funktional wirksam** — in Growimo selbst gibt es aber **keine** Anzeige dafür:
   unter `/app/billing` steht die Rechnung weiter als **„Bezahlt · 9,50 €"**, das Abo weiter `active`
   mit Zugriff bis 07.11.2026 (Kündigungs- und Refund-Status sind in der App nicht modelliert).
2. Für einen sichtbaren Refund-Status bräuchte Growimo (a) die Handler-Seite für
   `charge.refunded`/`credit_note.created` (bzw. `invoice.updated`), (b) ein Refund-Feld im
   `InvoiceSummary`/`invoices.list`-Mapping und (c) einen UI-/i18n-Zustand „Zurückerstattet" —
   **bewusst nicht umgesetzt** (Code-Freeze, kein Owner-Auftrag). Owner-Entscheidung nötig.
3. Der Checkout-Live-E2E ist damit abschließbar: Zahlung 9,50 € geflossen → voll erstattet;
   einziger Restpunkt bleibt die bewusst offene Kündigungs-/Refund-Abbildung in der App.
