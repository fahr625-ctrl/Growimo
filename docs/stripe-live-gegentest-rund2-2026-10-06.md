# Stripe Live-Gegentest RUNDE 2 nach Owner-Save des frisch generierten Live-Signing-Secrets (2026-10-06, 14:21–14:23 UTC)

**Auftrag:** frisches Production-Deployment erzeugen und verifizieren, dass Production jetzt das **NEUE**
Webhook-Secret lädt (Owner hat das Signing-Secret am Live-Webhook neu generiert und als
`STRIPE_WEBHOOK_SECRET` in Vercel Production gespeichert).
**Vorgehen:** nur synthetische, selbst signierte HTTP-Events an den **eigenen** Endpoint.
**Regeln eingehalten:** keine echte Zahlung, **kein Stripe-Objekt angelegt/geändert/storniert**
(ein einziger read-only `GET /v1/balance`); in dieser Datei steht **kein** Secret-Wert.

---

## ERGEBNIS VORWEG (ehrlich)

> **Live-Secret aktiv: JA.**
> Der Gegen-Test ist **grün**: die mit dem **Shell-TEST-`whsec`** signierte Anfrage beantwortet Production
> jetzt mit **400 `{"error":"Invalid signature"}`** — auf **beiden** Wegen (www-Alias **und** unveränderliche
> Deployment-URL) und in den Vercel-Runtime-Logs als
> `[stripe-webhook] signature verification failed: StripeSignatureVerificationError` belegt.
> In Runde 1 (12:22) lieferte exakt dieselbe Signatur noch **200 `{"received":true}`**.
> **Differential-Beweis:** das **alte** Deployment (12:22, `site-qgs6gks7h…`) akzeptiert das Shell-Secret
> weiterhin mit **200** — das **neue** Deployment (14:21, `site-84753zczw…`) lehnt es mit **400** ab.
> Der Unterschied entsteht also **durch das neue Deployment**, d. h. dieses hat einen **anderen Env-Wert geladen**.

**Grenze der Aussage (ehrlich, unverändert gültig):** `whsec_`-Strings tragen **keine** Modus-Markierung.
Sicher belegbar ist „Production verifiziert **einen String, der NICHT der alte Shell-Test-Wert ist**", und
zusammen mit dem frischen Owner-Save (`updatedAt` 14:13:29 UTC, live-Endpoint „charming-legacy") die
Aussage „das neu gespeicherte Live-Secret ist aktiv". Ein Byte-Vergleich mit dem Live-Secret ist ohne
Dashboard-Zugriff oder `sk_live` technisch unmöglich (Vercel `sensitive`-Werte sind unlesbar).

---

## 1. ENV-Vorprüfung (read-only, ohne Werte)

`GET https://api.vercel.com/v9/projects/prj_XfoabrMefjEd4bU8QL69FHvTLOh5/env?decrypt=false&teamId=team_mV78EDkAD0yoHyrdpERHnWCD`
(Projekt-/Team-ID read-only aus `.vercel/project.json`; Gegengeprüft über `vercel logs`-Header
`Fetching project "prj_XfoabrMefjEd4bU8QL69FHvTLOh5"` → **dasselbe Projekt liefert das geprüfte Deployment aus**).
Gelesen um **14:21:23 UTC**.

| Variable | vorhanden | type | target | createdAt (UTC) | **updatedAt (UTC)** | value_returned |
|---|---|---|---|---|---|---|
| `STRIPE_WEBHOOK_SECRET` | ja | sensitive | production | 2026-09-16 10:01:37Z | **2026-10-06 14:13:29Z (heute, ~8 min vor dem Deploy)** | leer (`""`) → **nicht lesbar** |
| `STRIPE_SECRET_KEY` | ja | sensitive | production | 2026-09-13 15:46:51Z | 2026-10-06 11:12:22Z | leer (`""`) → nicht lesbar |

* Genau **ein** Eintrag für `STRIPE_WEBHOOK_SECRET` (env-Id `OoUci4Tqn5QPwehP`) auf `production` — keine Dublette/Ziel-Kollision.
  Insgesamt 7 Env-Variablen im Projekt.
* `updatedAt` = 2026-10-06 **14:13:29 UTC** deckt sich **exakt** mit dem vom Lead unabhängig verifizierten
  Owner-Save-Zeitstempel → der Save ist in **diesem** Projekt/Production gelandet.
* **Kein** `vercel env pull`/Decrypt-Versuch; Werte wurden nie ausgegeben (auch nicht maskiert).

## 2. Deployment (Pflicht: frisch, damit neue Env-Vars greifen)

| Punkt | Ergebnis |
|---|---|
| Build | `bash build-vercel.sh` → **exit 0** (`✓ built in 7.50s` client + ssr, `.vercel/output` ready) |
| Deploy | `bunx vercel deploy --prebuilt --prod --yes` → **exit 0, erster Versuch** (kein „Not authorized"-Retry nötig), Start 14:21:41Z, `✓ Ready in 12s` (14:21:53Z) |
| **Deployment-URL** | `https://site-84753zczw-growimo.vercel.app` (`dpl_5SADfM1ND64j4urrvegfZzPjQAVz`, `createdAt` 14:21:42Z, `readyState=READY`, `target=production`) |
| Alias | `▲ Aliased https://www.growimo.app`; Alias-API bestätigt: `www.growimo.app` **und** `growimo.app` → `dpl_5SADfM1ND64j4urrvegfZzPjQAVz` (Projekt `prj_XfoabrMefjEd4bU8QL69FHvTLOh5`) → **kein Alias-Lag** |
| Vorgänger-Deployment (Runde 1) | `https://site-qgs6gks7h-growimo.vercel.app` (`dpl_3AEdE9eUXdjS6yfyB3GeBh3f1sCt`, 14:22:38, READY) — als **Differential-Kontrolle** mitgetestet |
| `GET https://www.growimo.app` | **200** (14:22:22Z) |
| `GET https://site-84753zczw-growimo.vercel.app` | **200** (14:22:22Z) |

## 3. Gegenmatrix (Body = synthetisches `charge.refunded`-Event, `livemode:true`, `evt_synth_rund2_…`;
der Handler 200-ignoriert diesen Typ nach der Signaturprüfung → **kein DB-Write**, kein Stripe-Objekt berührt)

Signiert mit `v1 = HMAC_SHA256(SHELL-TEST-whsec, "<t>.<rawBody>")`, Header `stripe-signature: t=…,v1=…`
(Shell-Wert: `whsec_…`, len 38 — der dokumentierte **alte TEST-Wert**, nicht der Produktionswert).

| Ziel | a) `GET` | b) `POST` ohne Header | **c) `POST` signiert mit Shell-TEST-whsec** | d) `POST` bogus `v1` |
|---|---|---|---|---|
| **`https://www.growimo.app` (Alias)** | **405** `{"error":"Method not allowed"}` | **400** `{"error":"Missing stripe-signature header"}` | **400 `{"error":"Invalid signature"}`** ✅ | **400** `{"error":"Invalid signature"}` |
| **`https://site-84753zczw-growimo.vercel.app` (neu, 14:21)** | **405** | **400** | **400 `{"error":"Invalid signature"}`** ✅ | **400** |
| `https://site-qgs6gks7h-growimo.vercel.app` (alt, 12:22) — **Differential** | 405 | 400 | **200 `{"received":true}`** ⚠️ (=alter Env-Snapshot) | 400 |

* Zeitstempel: www-Matrix 14:22:15.9–14:22:16.6Z · neu-Deployment 14:22:16.6Z · alt-Deployment 14:22:41.2Z.
* **c ist der entscheidende Gegentest** und liefert auf **beiden** neuen Wegen **400** (in Runde 1: **200**).
* 400 statt 500 bei (b) beweist zusätzlich, dass das Secret geladen ist (bei fehlendem Secret wäre es 500 „Webhook not configured").
* (d) bogus-Signatur → 400 = **Positivkontrolle**: der Endpoint lehnt auch andere falsche Signaturen ab, ist also nicht einfach „alles blockieren".

## 4. LOG-BEWEIS (Vercel-Runtime-Logs, gekürzt)

`bunx vercel logs https://site-84753zczw-growimo.vercel.app --since 15m` →
`Resolving deployment "site-84753zczw-growimo.vercel.app"` · `Fetching project "prj_XfoabrMefjEd4bU8QL69FHvTLOh5"`:

| TIME (UTC) | HOST | LEVEL | Zeile (gekürzt) |
|---|---|---|---|
| 14:22:16.91 | site-84753zczw-growimo.vercel.app | error | `[stripe-webhook] signature verification failed: StripeSignatureVerificationError: No signatures found matching the expected signature for payload. … at async handleStripeWebhookApi (…/index.mjs:100025:25)` |
| 14:22:16.81 | site-84753zczw-growimo.vercel.app | error | dito (bogus-`v1`-Fall) |
| 14:22:16.48 | www.growimo.app | error | dito (Alias, signierte Anfrage) |
| 14:22:16.26 | www.growimo.app | error | dito (bogus-Fall) |
| 14:22:16.71 / 14:22:16.17 | beide Hosts | info | `λ POST /api/stripe-webhook` (die 400 „Missing header"-Fälle — erwartungsgemäß **ohne** error-Log) |
| 14:22:16.62 / 14:22:15.93 | beide Hosts | info | `λ GET /api/stripe-webhook` (405) |

→ Die **400er aus (c) und (d) sind serverseitig als Signatur-Fehler belegt**, d. h. der Handler hat sie
tatsächlich verarbeitet und verworfen (nicht nur ein Edge-/Proxy-400). Keine Secrets in den Logs;
die geloggte `v1`-Hex ist die **selbst erzeugte** Signatur (nicht der Secret-Wert).

## 5. Zusatz-Kontrolle: Provenienz des Gegentest-Werkzeugs (read-only)

`GET https://api.stripe.com/v1/balance` mit dem Shell-`STRIPE_SECRET_KEY` (prefix `sk_test_`, len 107):
**HTTP 200, `livemode: false`** → der Shell-Wert ist ein **Testmodus**-Paar; das Shell-`whsec` ist damit
plausibel der alte **Test**-Endpoint-Secret (wie dokumentiert). Kein Schreibzugriff, kein Objekt gelesen außer dem Balance-Objekt.

## 6. Fazit

| Frage | Antwort |
|---|---|
| Neues Deployment live, www 200? | **JA** (`site-84753zczw-growimo.vercel.app`, `www.growimo.app`/`growimo.app` → `dpl_5SADfM1ND64j4urrvegfZzPjQAVz`) |
| Lädt Production das **neue** Secret (nicht mehr den alten Shell-Test-Wert)? | **JA** — Runde 1: 200 · Runde 2: **400** auf Alias **und** Deployment-URL, per Log als Signaturfehler bestätigt |
| **Live-Secret aktiv?** | **JA** (mit der in der Vorbemerkung genannten Restunsicherheit: `whsec_`-Strings sind modus-indistinkt; belegt ist „Production verifiziert einen neuen, nicht mehr den alten Wert", konsistent mit dem frischen Owner-Save 14:13:29 UTC des live-„charming-legacy"-Secrets) |
| Stripe-Objekt angefasst? | **NEIN** (nur read-only `GET /v1/balance`; Events waren selbst signierte HTTP-POSTs an den eigenen Endpoint, Typ `charge.refunded` wird 200-ignoriert) |
| Werte ausgegeben? | **NEIN** (nur `updatedAt`, Booleans, `len`/`prefix`) |

## 7. Offener Nebenbefund (nicht blockierend) + Empfehlung

* Das **alte** Deployment `site-qgs6gks7h…` (12:22) ist weiterhin öffentlich erreichbar und verifiziert
  weiterhin das **alte** Secret (200 in Zeile 3 der Matrix). Es ist an denselben Prod-`DATABASE_URL` gebunden —
  wer den alten (rotieren gelassenen) Secret-Wert kennt, könnte über diese **alte URL** weiterhin
  `subscriptions`-Zeilen schreiben, obwohl Stripe selbst nicht mehr mit dem alten Secret signiert.
  → **Empfehlung:** alte Production-Deployments nach einem Secret-Rotate löschen/deaktivieren
  (Vercel-Projekt → Deployments), oder im Handler zusätzlich auf „aktuelle Rotation" prüfen.
* Die Live-Zustellung eines echten Live-Events (End-to-End inkl. Modus) lässt sich ohne Live-Zahlung nicht
  erzeugen; der Owner-seitige Check bleibt: Stripe Dashboard → **Live**-Webhooks → Endpoint `…/api/stripe-webhook`
  → „Send test webhook" → muss in den Vercel-Prod-Logs einen 200 ohne Signaturfehler erzeugen.

## Reproduktion

```bash
# Env-Provenienz (read-only, keine Werte)
python3 scripts/_envprecheck.rund2.py
# Deploy
bash build-vercel.sh && bunx vercel deploy --prebuilt --prod --yes
# Matrix (Alias + Deployment-URL + altes Deployment)
bun --env-file=/dev/null run scripts/_stripe-gegentest-rund2.ts https://www.growimo.app https://site-84753zczw-growimo.vercel.app
bun --env-file=/dev/null run scripts/_stripe-gegentest-rund2.ts https://site-qgs6gks7h-growimo.vercel.app
# Logs
bunx vercel logs https://site-84753zczw-growimo.vercel.app --since 15m
```
Hilfsskripte (untracked, nicht committet): `scripts/_envprecheck.rund2.py`,
`scripts/_stripe-gegentest-rund2.ts`, `scripts/_shellkey-mode-rund2.ts`, `scripts/_aliascheck.rund2.py`.
