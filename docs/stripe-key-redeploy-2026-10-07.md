# Stripe-Key-Re-Deploy + Key-Gültigkeitsbeweis OHNE Zahlung — 2026-10-07

**Status: ABGESCHLOSSEN.** Neues Deployment live, www 200 + /app/pricing 200, Stripe-Key in der
Production-Laufzeit von Stripe **akzeptiert** (belegt über einen lesenden ServerFn-Call).
**Keine Zahlung, keine Checkout-Session, keine Billing-Portal-Session, kein Stripe-Objekt
erzeugt/geändert/gelöscht, keine Code-Änderung, kein Commit, kein Push.**

## 1) Re-Deploy (identisch, Code-Freeze eingehalten)

- Arbeitsbaum vor dem Build unverändert: `HEAD df1b028` (`origin/master`), 0 modifizierte tracked-Dateien.
- `bash build-vercel.sh` → **EXIT=0** (`done -> .vercel/output ready for: bunx vercel deploy --prebuilt`)
- `bunx vercel deploy --prebuilt --prod --yes` → **EXIT=0**, Log wörtlich:
  - `Production      https://site-2f9qzkrhe-growimo.vercel.app`
  - `▲ Aliased         https://www.growimo.app`
  - `✓ Ready in 9s`
- **Deployment-URL:** `https://site-2f9qzkrhe-growimo.vercel.app`
  (Deployment-ID `dpl_7LW8rFLRG3ffdVdWZV8knYUQHFMz`,
  Inspect `https://vercel.com/growimo/site/7LW8rFLRG3ffdVdWZV8knYUQHFMz`)
- Live-Checks danach:
  - `GET https://www.growimo.app/` → **200**
  - `GET https://www.growimo.app/app/pricing` → **200**

## 2) Key-Gültigkeitsbeweis über echtes HTTP (ohne Zahlung)

**Aufgerufene Route:** TanStack-ServerFn direkt über echtes HTTPS:

```
GET https://www.growimo.app/_serverFn/1e32769b9f4187e7b22465c258f554db13a58a39fbc0e57c4c67176f2f276ebd
Headers: x-tsr-serverFn: true
         origin: https://www.growimo.app
         referer: https://www.growimo.app/app/billing
         accept: application/x-tss-framed, application/x-ndjson, application/json
         cookie: __session=<Clerk-Session-Token des synthetischen Test-Users …3EveW7hPR>   (Wert nicht dokumentiert)
```

Das ist `getBillingOverview` aus `src/stripe/invoices.ts` — die ServerFn, die `/app/billing` aufruft.
Die fn-id wurde aus dem Live-Bundle `assets/billing-CRO_f7Te.js` gelesen (stabil über Builds).
Sie ist der **einzige Nicht-Schreib-Stripe-Pfad** der App: `stripe.invoices.list({customer})` und
`stripe.subscriptions.retrieve(id)` — beide lesend, kein Objekt wird angelegt. (`checkout.ts`,
`portal.ts` und der Webhook wurden bewusst **nicht** benutzt.)

Sitzung: Clerk-Session-Token (`POST /v1/sessions/<id>/tokens`) für einen synthetischen, bereits
vorhandenen Test-Nutzer, der eine `subscriptions`-Zeile mit Stripe-IDs besitzt — **keine DB-Schreib-
operation, keine Testdaten angelegt**.

**Ergebnis a) — ohne Cookie (nur Transport-/Env-Beweis):** HTTP **200**, `signedIn:false`,
`stripeConfigured:true` → die ServerFn ist live erreichbar und die Env-Variable `STRIPE_SECRET_KEY`
ist in der Production-Laufzeit gesetzt.

**Ergebnis b) — mit Cookie (authentifiziert):** HTTP **200**, Body (Seroval-Envelope, wörtlich, Felder
zusammengefasst):

```json
{"t":10,"i":0,"p":{"k":["result","error","context"],"v":[{"t":10,"i":1,"p":{"k":["signedIn",
"stripeConfigured","stripeCustomerId","stripeSubscriptionId","currentPeriodEnd","invoices","error"],
"v":[{"t":2,"s":2},{"t":2,"s":2},{"t":1,"s":"cus_VLQ7ZBRPoDKm9C"},
{"t":1,"s":"sub_1UKjHiCcIt8AuaKqtAp2445d"},{"t":2,"s":0},{"t":9,"i":2,"a":[],"o":0},
{"t":1,"s":"invoice_fetch_failed"}]},"o":0},{"t":2,"s":1},{"t":11,"i":3,"p":{"k":[],"v":[]},"o":0}]},"o":0}
```

Dekodiert:

| Feld | Wert |
|---|---|
| `signedIn` | `true` (Clerk-JWT akzeptiert) |
| `stripeConfigured` | `true` |
| `stripeCustomerId` | `cus_VLQ7ZBRPoDKm9C` |
| `stripeSubscriptionId` | `sub_1UKjHiCcIt8AuaKqtAp2445d` |
| `currentPeriodEnd` | `null` |
| `invoices` | `[]` — echte leere Liste (`{"t":9,…,"a":[]}`), nicht „Feld fehlt" |
| `error` | `"invoice_fetch_failed"` |

**`error:"invoice_fetch_failed"` ist NICHT der Auth-Fall** — der Runtime-Log der Laufzeit beweist es.
`bunx vercel logs https://site-2f9qzkrhe-growimo.vercel.app --json` (Deployment
`dpl_7LW8rFLRG3ffdVdWZV8knYUQHFMz`) enthält die `console.error`-Zeilen dieses Requests:

```
[invoices] fetch failed: StripeInvalidRequestError: No such customer: 'cus_VLQ7ZBRPoDKm9C';
a similar object exists in test mode, but a live mode key was used to make this request.
   (type: 'StripeInvalidRequestError', code: 'resource_missing')

[invoices] live period-end lookup failed: StripeInvalidRequestError: No such subscription:
'sub_1UKjHiCcIt8AuaKqtAp2445d'; a similar object exists in test mode, but a live mode key was used
to make this request.
```

→ Stripe hat die Anfrage **authentifiziert** und mitgeteilt, dass ein **Live-Mode-Key** verwendet
wurde. Der Fehler ist ein **Ressourcen**-Fehler (`resource_missing`), **kein** Authentifizierungsfehler,
und es gibt **keinen 500** und keinen `[invoices] billing overview failed`-Eintrag.

**Kontrollprobe zum Diskriminator** (unabhängig, read-only `GET https://api.stripe.com/v1/invoices?limit=1`
mit einem absichtlich ungültigen Live-Format-Key): HTTP **401** mit

```json
{"error":{"message":"Invalid API Key provided: sk_live_**************************0000",
          "type":"invalid_request_error"}}
```

→ Der Fall „Key nicht akzeptiert" sieht nachweislich **anders** aus (401 + `Invalid API Key provided`)
und ist in Production **nicht** aufgetreten.

**Warum die Rechnungsliste (noch) leer ist — kein Widerspruch:** alle 6 Zeilen der Tabelle
`subscriptions` stammen aus der **Testmodus-Phase vor dem Live-Umstieg**; ihre `cus_…`/`sub_…`-IDs
existieren nur im Testmodus. Ein **Live-Kunde existiert noch nicht** (der frühere Owner-Klick auf
„Zu Pro wechseln" scheiterte am alten Key, bevor ein Kunde angelegt werden konnte). Ein
`error: null` + gefüllte Rechnungsliste ist daher erst **nach der ersten echten Live-Zahlung**
darstellbar — mit dieser Route aber dann ohne weitere Code-Änderung nachweisbar.

## 3) Aussage

**Stripe-API-Key von Stripe akzeptiert: JA.**

Belege: HTTP 200 aus dem ServerFn; `stripeConfigured: true`; Stripe-Fehler mit
`a live mode key was used to make this request` (= authentifizierte Live-Anfrage, Key erkannt);
kein `StripeAuthenticationError`, kein `Invalid API Key provided`, kein 500 im Runtime-Log.
Damit ist die Ursache des früheren Checkout-Fehlers („Invalid API Key provided: sk_live_…", alter Key)
für die **neue** Key-Version in der Production-Laufzeit ausgeräumt. Der verbleibende Nachweis
„echte Zahlung läuft durch" ist der Checkout-Live-E2E (Owner-Freigabe, außerhalb dieses Auftrags).

## 4) Rahmen eingehalten (Selbstauskunft)

- KEINE Zahlung, KEINE Checkout-Session, KEINE Billing-Portal-Session, keine Stripe-Objekte erzeugt,
  geändert oder gelöscht (ausschließlich lesende Calls `invoices.list`, `subscriptions.retrieve`).
- KEINE Code-Änderung, kein Commit, kein Push. `git status`: `HEAD df1b028`,
  **0 modifizierte tracked-Dateien**; untracked sind nur Evidence-/Hilfsdateien (diese Datei und die
  bereits vorher vorhandenen Evidence-/Skript-Dateien). Zwei temporäre Hilfsskripte
  (`scripts/_qsub.tmp.ts`, `scripts/_q2.tmp.ts`) wurden nach Gebrauch entfernt.
- Keine Secrets in diesem Dokument: Weder der Session-Token-Wert noch Key-Werte wurden notiert
  (Stripe-Objekte nur als IDs).
