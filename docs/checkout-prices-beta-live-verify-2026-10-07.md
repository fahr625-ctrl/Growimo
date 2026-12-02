# Checkout-Preise + BETA50 serverseitig LIVE verifiziert — 2026-10-07

**Status: ABGESCHLOSSEN.** Beide Preise (`pro_monthly`, `pro_yearly`) werden von der Live-App im
Konto des Owners gefunden, und der Beta-Rabatt-Pfad (`BETA50`) wird von Stripe im Live-Modus
akzeptiert.

**Keine Zahlung, kein Abo, kein Kunde, kein Kundenkonto, keine Code-Änderung.** Es wurden ausschließlich
drei **unbezahlte** Checkout-Sessions erzeugt (das ist kein Zahlungsfluss; sie verfallen von selbst).
Die zurückgegebenen Checkout-URLs wurden **nicht** geöffnet. Kein Commit, kein Push, Code-Freeze
eingehalten (0 modifizierte tracked Dateien).

## 1) Route

`createCheckoutSession` aus `src/stripe/checkout.ts` (POST-ServerFn), aufgerufen über echtes HTTPS
gegen die Live-Domain:

```
POST https://www.growimo.app/_serverFn/a4b324efe2ab35926848c9344b3c872eabb6dc48d1b0f7e38cb26ff946fade3f
Headers: x-tsr-serverFn: true · origin: https://www.growimo.app · referer: https://www.growimo.app/app/pricing
         content-type: application/json · accept: application/x-tss-framed, application/x-ndjson, application/json
         cookie: __session=<Clerk-Session-Token des jeweiligen Test-Users>  (Wert nicht dokumentiert)
Body: seroval-serialisiert, { data: { userId, priceLookupKey } }
```

fn-id gelesen aus dem Live-Bundle `assets/checkout-BuIhi0gt.js` (identisch in
`.vercel/output/static/assets/`). Deployment: `https://site-2f9qzkrhe-growimo.vercel.app`
(`dpl_7LW8rFLRG3ffdVdWZV8knYUQHFMz`, HEAD `df1b028`, www-Alias). ServerFn-ID-Beweis vorab: ein
Kontroll-Aufruf mit `priceLookupKey:"bogus_key"` antwortete HTTP 200 mit
`Unknown price lookup key: bogus_key` (Validator, **kein** Stripe-Aufruf) → Route + Transport korrekt.

## 2) Test-User

Read-only aus der DB (`beta_signups` / `users`) gewählt:

| Rolle | clerk_id (gekürzt) | E-Mail-Muster | Beta-Pfad |
|---|---|---|---|
| Beta | `…EveW7hPR` | synthetischer Stripe-CT-Testnutzer `@ctomail.io`, in `beta_signups approved=true` **und** in `users` | ja |
| Nicht-Beta | `…wGNJiG6A` | synthetischer `anon-…@growimo.local`, in `users`, **nicht** in `beta_signups` | nein |

Sessions per `POST /v1/sessions/<id>/tokens` gemintet und nach dem Lauf per
`POST /v1/sessions/<id>/revoke` widerrufen (beide **HTTP 200**). Keine DB-Schreiboperation.

## 3) Ergebnisse je Aufruf

| # | User | priceLookupKey | HTTP | Antwort | isBeta |
|---|---|---|---|---|---|
| A1 | Beta | `pro_monthly` | 200 | `https://checkout.stripe.com/c/pay/cs_live_***` (Länge 443) | **true** |
| A2 | Beta | `pro_yearly` | 200 | `https://checkout.stripe.com/c/pay/cs_live_***` (Länge 443) | **true** |
| B1 | Nicht-Beta | `pro_monthly` | 200 | `https://checkout.stripe.com/c/pay/cs_live_***` (Länge 443) | **false** |

- Alle drei Antworten enthielten ein Session-Objekt mit genau `url` + `isBeta` — kein Fehler-Envelope
  (kein `error`, kein `No Stripe price found…`).
- A1/A2 liefen **mit** `discounts:[{coupon:'BETA50'}]` (`isBeta=true`, Promo-Code-Liste leer →
  Coupon-Fallback greift). Eine nicht existierende Coupon-ID würde von Stripe die Session-Erzeugung
  ablehnen; dass die Session entstand, belegt den Coupon im Live-Konto.
- B1 lief **ohne** `discounts` (isBeta=false, fail-closed) und war ebenfalls erfolgreich.
- Die vollständigen Session-URLs wurden bewusst **nicht** dokumentiert und **nicht** aufgerufen
  (keine Session-Parameter, keine Zahlungsseite geöffnet).

## 4) Vercel-Runtime-Logs (Deployment `site-2f9qzkrhe…`, `--json`)

4 Log-Einträge `POST /_serverFn/a4b324…fade3f` (3 Verifikations-Aufrufe + 1 Kontroll-Aufruf),
**alle `level: info`, `responseStatusCode: 200`**. Die `logs[]`-Felder enthalten ausschließlich
`"[db] Schema initialized successfully."`.

Grep über die vollständige Log-Antwort: **0 Treffer** für `Stripe`, `StripeAuthenticationError`,
`StripeInvalidRequestError`, `No such coupon`, `No Stripe price`. Keine Stripe-Auth-Fehler, kein
„No such coupon"-Hinweis.

## 5) Aussagen

- **`pro_monthly` gefunden (Live-Konto des Owners): JA** — Session-URL `checkout.stripe.com` erzeugt.
- **`pro_yearly` gefunden (Live-Konto des Owners): JA** — Session-URL `checkout.stripe.com` erzeugt.
- **`BETA50` akzeptiert (Beta-Pfad): JA** — Beta-Nutzer erhielt Session mit `isBeta:true` und
  `discounts:[{coupon:'BETA50'}]` serverseitig angewendet, Stripe nahm die Session an (HTTP 200);
  Nicht-Beta-Nutzer erhielt `isBeta:false` ohne Rabatt.
- **Zahlung/Abo/Kunde: NEIN.** Nur unbezahlte Checkout-Sessions (3), keine Stripe-Schreiboperation
  sonst, keine Session-URL aufgerufen.
- **Code-Freeze: eingehalten** — 0 modifizierte tracked Dateien, kein Commit/Push.

## 6) Grenzen dieser Verifikation (ehrlich)

- Die Rabattwirkung ist über Stripe-Objekte **nicht** nachgeprüft (der Live-Key liegt nur in Vercel
  Production; das plattformverbundene Stripe-Konto sieht diesen Katalog nicht). Der Beleg ist die
  erfolgreiche Session-Erzeugung **mit** Discount-Parameter — nicht ein ausgelesener `amount_total`.
- Der produktive Klickdurchlauf mit einer echten Mini-Zahlung (Owner-Freigabe) bleibt der letzte
  offene Schritt (Phase 8.3/8.1) und wird hier nicht vorweggenommen.
