# Stripe Live-Gegentest nach Owner-Env-Update (2026-10-06, 12:22–12:26 UTC)

**Auftrag:** frischer Production-Redeploy + Verifikation, ob Production jetzt das **LIVE**-Webhook-Secret lädt.
**Gegentest-Werkzeug:** die Werte, die die Arbeits-Shell hält (`/etc/profile.d/cto-env-vars.sh`) = dokumentiert der **alte TEST-Wert**.
**Regeln eingehalten:** keine echte Zahlung, **kein Stripe-Objekt angelegt/geändert/storniert** (read-only `GET /v1/balance`,
`GET /v1/webhook_endpoints`, `GET /v1/balance`); keine Secret-Werte in dieser Datei.

## ERGEBNIS VORWEG (ehrlich)

> **Live-Secret aktiv: NEIN — KRITISCH.**
> Der Gegen-Test ist **nicht** grün: die mit dem Shell-**TEST**-Secret signierte Anfrage beantwortet Production
> weiterhin mit **200 `{"received":true}`** — auf **beiden** frischen Wegen (www-Alias **und** unveränderliche
> Deployment-URL) und zusätzlich auf dem Deployment von 12:00. Ein neuer, frisch gebauter und deployter Stand
> verifiziert also **denselben Secret-String wie vor dem Owner-Update**.
> Es gibt **keinen** Hinweis darauf, dass in Production ein neuer (Live-)Wert geladen ist.

## 1. ENV-Vorprüfung (read-only, ohne Werte)

`GET https://api.vercel.com/v9/projects/prj_XfoabrMefjEd4bU8QL69FHvTLOh5/env?decrypt=false`
(Projekt-ID read-only aus `.vercel/project.json` = `growimo/site`, orgId `team_mV78EDkAD0yoHyrdpERHnWCD` — **dasselbe Projekt,
das das geprüfte Deployment ausliefert**, per `vercel logs`-Header `prj_XfoabrMefjEd4bU8QL69FHvTLOh5` gegengeprüft):

| Variable | vorhanden | type | target | createdAt (UTC) | **updatedAt (UTC)** | value_returned |
|---|---|---|---|---|---|---|
| `STRIPE_WEBHOOK_SECRET` | ja | sensitive | production | 2026-09-16 10:01:37Z | **2026-10-06 11:53:35Z (heute)** | False |
| `STRIPE_SECRET_KEY` | ja | sensitive | production | 2026-09-13 15:46:51Z | **2026-10-06 11:12:22Z (heute)** | False |

* Genau **ein** Eintrag je Key (keine Dublette/Ziel-Kollision), beide `type=sensitive` → Werte sind lokal **unlesbar**
  (`env pull` → `[SENSITIVE]`, `?decrypt=true` → leer). Es wurde **kein** `vercel env pull` mit Decrypt versucht.
* Der Vorgänger-Smoke (12:00) hat dieselben `updatedAt`-Werte gesehen → das Owner-Update **ist vor beiden Deployments** angekommen.
* Hinweis: `whsec_`-Strings tragen **keine** Modus-Markierung; Test- und Live-Signatur-Secrets sind von außen nicht unterscheidbar.

## 2. Deployment

| Punkt | Ergebnis |
|---|---|
| Befehl | `bash build-vercel.sh && bunx vercel deploy --prebuilt --prod --yes` |
| Build | exit 0 (vite client+ssr) |
| Deploy | exit 0, **erster Versuch** (kein „Not authorized"-Retry nötig) |
| Deployment-URL | `https://site-qgs6gks7h-growimo.vercel.app` (id `3AEdE9eUXdjS6yfyB3GeBh3f1sCt`) |
| created | 2026-10-06 **12:22:38 UTC** (3 min alt beim Test) |
| Alias | `https://www.growimo.app` („▲ Aliased", plus growimo.app, site-six-sage-17, site-growimo) |
| `GET https://www.growimo.app` | **200** |
| `GET https://site-qgs6gks7h-growimo.vercel.app` | **200** |

Kein Env-Wert ist ins Build eingebacken: `process.env.STRIPE_WEBHOOK_SECRET` steht als Runtime-Zugriff im Bundle
(`.vercel/output/functions/render.func/index.mjs`), kein `whsec_`-Literal außer den Stripe-Lib-Strings, kein dotenv im Bundle.

## 3. Gegentest-Matrix gegen `/api/stripe-webhook`

Body = synthetisches, harmloses Event (`type: "charge.refunded"`, `livemode: true`, id `evt_gegentest_<ts>`, data.object minimal)
— ein Typ, den der Handler nach Signaturprüfung 200-ignoriert. Signatur: `v1 = HMAC_SHA256(secret, "<t>.<rawBody>")`.

| # | Ziel | Methode / Header | HTTP | Body | Bewertung |
|---|---|---|---|---|---|
| a | www | `GET` | **405** | `{"error":"Method not allowed"}` | ok |
| b | www | `POST` ohne `stripe-signature` | **400** | `{"error":"Missing stripe-signature header"}` | 400 statt 500 = Secret geladen |
| **c** | www | `POST`, **signiert mit Shell-whsec** | **200** | `{"received":true}` | ❌ **KRITISCH** — erwartet war 400 |
| d | www | `POST`, bogus `v1=abab…` | **400** | `{"error":"Invalid signature"}` | ok (Verifikation läuft echt) |
| a′ | **Deployment-URL** | `GET` | **405** | `{"error":"Method not allowed"}` | ok |
| b′ | **Deployment-URL** | `POST` ohne Header | **400** | `{"error":"Missing stripe-signature header"}` | ok |
| **c′** | **Deployment-URL** | `POST`, **signiert mit Shell-whsec** | **200** | `{"received":true}` | ❌ **KRITISCH** (unabhängig vom Alias) |
| d′ | **Deployment-URL** | `POST`, bogus `v1` | **400** | `{"error":"Invalid signature"}` | ok |
| c″ | **altes Deployment 12:00** (`site-qw8ry16kj…`) | `POST`, signiert mit Shell-whsec | **200** | `{"received":true}` | gleiches Verhalten vor/nach Owner-Update |

Zeitmarken (UTC): c/b/d = 12:23:08 (www), c′/b′/d′ = 12:24:02 (Deployment-URL), c″ = 12:25:17 (altes Deployment).
Alle vier Anfragen mit dem Shell-Wert wurden akzeptiert; kein 500 (fail-closed ohne Secret) trat auf.

**Secret-Provenienz des Testwerts (ohne Wert):** `whsec_`, `len=38`, **byte-identisch** mit dem Wert, den die Arbeits-Shell
seit **vor** dem heutigen Owner-Update hält (Paar-Key `sk_test_…`, read-only `GET /v1/balance` → `livemode: false`;
Test-Endpoint `we_1UGFeaCcIt8AuaKqLEZ9rEHp` → `https://www.growimo.app/api/stripe-webhook`, 4 Events, `created` 13 s vor
`createdAt` der Vercel-Variable). Der Wert existiert auf der Maschine **nur** in der Shell-Datei (kein zweiter Fundort).

## 4. Log-Beweis (`bunx vercel logs site-qgs6gks7h-growimo.vercel.app --since 15m`)

```
12:24:02.60  site-qgs6gks7h-growimo.vercel.app  info   λ POST /api/stripe-webhook      <- c' 200
12:24:02.47  site-qgs6gks7h-growimo.vercel.app  error  λ POST /api/stripe-webhook      <- d' 400
   [stripe-webhook] signature verification failed: StripeSignatureVerificationError:
   No signatures found matching the expected signature for payload ...
   header: 't=1791289442,v1=abababab…'   (64 Hex, also gültiges Format, falscher Wert)
12:24:02.34  site-qgs6gks7h-growimo.vercel.app  info   λ POST /api/stripe-webhook      <- b' 400 ohne Header (kein error-Log)
12:23:08.75  www.growimo.app                    error  λ POST /api/stripe-webhook      <- d 400
   [stripe-webhook] signature verification failed: StripeSignatureVerificationError ... header: 't=1791289388,v1=abababab…'
12:23:08.75  www.growimo.app                    info   λ POST /api/stripe-webhook      <- c 200 (KEIN Fehler-Log!)
Fetched 12 logs for growimo/site
```

→ Verifikation läuft serverseitig real (Handler `index.mjs`), falsche Signatur → `signature verification failed` (400),
Shell-Signatur → **kein** Fehler-Log und 200. Genau dieser 200 für den Testwert ist der Befund.

## 5. Interpretation + Restunsicherheit (ehrlich)

1. **Fakt:** Der frische Production-Stand (12:22:38, beide URLs) akzeptiert eine Signatur, die mit dem Wert erzeugt wurde,
   den die Arbeits-Umgebung als **alten TEST-Wert** hält — genau wie vor dem Update (Deploy 12:00, Wert seit vor dem Update unverändert).
   Ein neuer, *anderer* Wert kann in diesem Deployment also nicht aktiv sein (dann müsste c = 400 sein).
2. **Damit ist der Live-Umstieg aus Anwendungssicht NICHT bestätigt.** Praktische Konsequenz, falls zutreffend:
   echte Zustellungen des **Live**-Endpoints würden mit **400 „Invalid signature"** abgewiesen → **keine echten Zahlungen möglich**.
3. **Restunsicherheit (maximal ehrlich):** Vercel-`sensitive`-Werte sind für uns unlesbar; `whsec_`-Strings zeigen ihren Modus nicht.
   Formal nicht 100 % ausschließbar ist der Fall, dass der Owner in *Vercel* **und** im Plattform-Secret-Store **denselben** String
   hinterlegt hat und dieser String der Live-Wert ist. Dagegen spricht die dokumentierte Provenienz des Shell-Werts
   (Paar-Key ist `sk_test_`, Wert auf der Maschine nur in der seit dem Computer-Tausch aus dem Cache regenerierten Shell-Datei,
   Präfix unverändert gegenüber vor dem Update). Bewertung für den Lead: **nach Brief-Kriterium KRITISCH** (c=200), nicht „grün".
4. **Nächster, entscheidender Schritt (Owner, 2 Minuten — ohne uns Werte zu zeigen):**
   Stripe Dashboard → Entwickler → Webhooks → **Live-Modus** → Endpoint `https://www.growimo.app/api/stripe-webhook` →
   Signing-Secret **reveal** und mit dem in Vercel Production gespeicherten `STRIPE_WEBHOOK_SECRET` vergleichen
   (bzw. Wert in Vercel noch einmal frisch setzen → wir deployen erneut und fahren dieselbe Matrix);
   alternativ im Live-Modus „Send test webhook" → ein **200** in den Vercel-Logs beweist die Live-Paarung.
   Der Gegen-Test hier ist in ~2 Minuten wiederholbar (`/tmp/gegentest.py`-Muster).

## 6. Was gemacht wurde / was nicht

- ✅ Frischer Build + Deploy Production (12:22:38), www 200, Deployment-URL 200, Alias korrekt
- ✅ Env-Vorprüfung read-only (nur Booleans/Zeitstempel, keine Werte, kein Decrypt-Pull)
- ✅ Gegenmatrix a/b/c/d + a′/b′/c′/d′ + c″ (altes Deployment), Log-Beweis
- ❌ **Gegen-Test nicht bestanden**: c = 200 (erwartet 400) → Live-Secret aktiv: **NEIN (KRITISCH)**
- ✅ **Kein** Stripe-Objekt angelegt/geändert/storniert; keine Zahlung; kein Checkout/Kunde/Abo; keine Stripe-Schreib-API benutzt
- ✅ Keine Secret-Werte in dieser Datei; Log-Auszug gekürzt (nur Header-Hash + Fehlertext)
- ⚠️ **Transparenz:** ein `set -x`-Debug in meiner eigenen Shell hat den **Vercel-CLI-Token** (kein Stripe-Secret) einmal in meine
  Terminal-Session und in `/tmp/env_pre.out` geschrieben; `/tmp/env_pre.out` wurde gelöscht. Der Token liegt ohnehin lokal in
  `~/.local/share/com.vercel.cli/auth.json`. Kein Stripe-Wert war davon betroffen, nichts davon in dieser Datei.
