# Stripe Live-Umstieg — Redeploy + Webhook-Live-Smoke (2026-10-06)

**Auftrag:** Redeploy von www.growimo.app mit den vom Owner in Vercel Production aktualisierten
Stripe-Variablen + Live-Webhook-Smoke. **Keine echte Zahlung, kein Stripe-Objekt angelegt/geändert/
storniert** (kein Checkout, keine Subscription, kein Kunde). Nur synthetische, selbst-signierte
HTTP-Events an den eigenen Endpoint.

## 1. Deployment

| Punkt | Ergebnis |
|---|---|
| Befehl | `bash build-vercel.sh && bunx vercel deploy --prebuilt --prod --yes` |
| Build | exit 0 (vite 7.3.6 client+ssr, je ~7 s) |
| Deploy | exit 0, **erster Versuch** (kein „Not authorized"-Retry nötig) |
| Deployment-URL | `https://site-qw8ry16kj-growimo.vercel.app` |
| Alias | `https://www.growimo.app` (automatisch gesetzt, „▲ Aliased") |
| `GET https://www.growimo.app` | **200** |
| `GET https://site-qw8ry16kj-growimo.vercel.app` | **200** |

Zeitstempel: Build/Deploy 2026-10-06 11:59:35 – 12:00:00 UTC.

## 2. ENV-Vorprüfung (ohne Werte — nur Booleans/Längen)

`bunx vercel env pull --environment=production /tmp/vercel-prod.env --yes`

| Variable | vorhanden | lesbar (nicht `[SENSITIVE]`) | len | live? / test? |
|---|---|---|---|---|
| `STRIPE_SECRET_KEY` | ja | **nein** (`[SENSITIVE]`, len 11) | 11 (Platzhalter) | **nicht bestimmbar** (Wert unlesbar) |
| `STRIPE_WEBHOOK_SECRET` | ja | **nein** (`[SENSITIVE]`, len 11) | 11 (Platzhalter) | **nicht bestimmbar** (Wert unlesbar) |

Zusatzbeleg (read-only Vercel-API, `?decrypt=false` — keine Werte gelesen):

```
total env vars: 7   (alle type=sensitive, target=production)
STRIPE_WEBHOOK_SECRET  type=sensitive  created=2026-09-16 10:01:37Z  updated=2026-10-06 11:53:35Z  value_returned=False
STRIPE_SECRET_KEY      type=sensitive  created=2026-09-13 15:46:51Z  updated=2026-10-06 11:12:22Z  value_returned=False
```

→ **Beide Variablen wurden heute (2026-10-06) in Vercel Production aktualisiert** (11:12:22 bzw.
11:53:35 UTC). Der `vercel env ls`-Spalte „created 20d/23d ago" ist insofern irreführend (sie zeigt
`createdAt`, nicht `updatedAt`). Die Werte selbst sind `sensitive` und für uns **unlesbar** —
auch mit `?decrypt=true` nicht. `/tmp/vercel-prod.env` wurde direkt nach der Prüfung gelöscht.

## 3. Smoke-Matrix gegen `https://www.growimo.app/api/stripe-webhook`

Synthetisches Event (`type: "charge.refunded"`, `livemode: true`, id `evt_test_smoke_<ts>`) —
ein Typ, den der Handler nach erfolgreicher Signaturprüfung **200-ignoriert** (kein DB-Write).

| # | Methode / Header | HTTP | Body |
|---|---|---|---|
| a | `GET` | **405** | `{"error":"Method not allowed"}` |
| b | `POST`, **ohne** `stripe-signature` | **400** | `{"error":"Missing stripe-signature header"}` → 400 **statt 500** = Secret ist geladen, kein Fail-closed-500 |
| c | `POST`, `stripe-signature: t=<ts>,v1=deadbeef` | **400** | `{"error":"Invalid signature"}` |
| c2 | `POST`, `v1=<64 hex>` (gültiges Format, falscher Wert) | **400** | `{"error":"Invalid signature"}` |
| c3 | `POST`, `v1=` (leer) | **400** | `{"error":"Invalid signature"}` |
| **d** | `POST`, **korrekt signiert** (`v1 = HMAC_SHA256(secret, "<t>.<raw body>")`) | **200** | `{"received":true}` |
| d' | identisches Event **zweites Mal** | **200** | `{"received":true}` (Idempotenz bei ignorierten Events trivial; kein DB-Write) |

Signaturquelle für (d): der Wert, den die Arbeits-Umgebung nach dem Secrets-Sync hält
(`len=38`, Präfix `whsec_`) — er verifiziert **gegen das Live-Deployment**, d. h. der in Production
geladene Wert ist byte-identisch mit diesem Wert. Der Wert selbst wird hier nicht dokumentiert.

Ablauf-Marker (UTC): 12:00:06 (a,b), 12:00:06.83/07.08/07.32 (c/c2/c3), 12:00:17.70/17.82 (d/d').

### Server-Log-Beweis (`bunx vercel logs site-qw8ry16kj-growimo.vercel.app --since 45m`)

```
12:00:17.82  www.growimo.app  info   λ POST /api/stripe-webhook          <- d' 200
12:00:17.70  www.growimo.app  info   λ POST /api/stripe-webhook          <- d  200
12:00:07.32  www.growimo.app  error  λ POST /api/stripe-webhook
   [stripe-webhook] signature verification failed: Error: secureCompare must receive two arguments
12:00:07.08  www.growimo.app  error  λ POST /api/stripe-webhook
   [stripe-webhook] signature verification failed: StripeSignatureVerificationError:
   No signatures found matching the expected signature for payload ...
   header: 't=1791288006,v1=abababababababababababababababababababababababababababababababab'
12:00:06.83  www.growimo.app  error  λ POST /api/stripe-webhook
   [stripe-webhook] signature verification failed: StripeSignatureVerificationError ...
   header: 't=1791288006,v1=deadbeef'
12:00:06.59  www.growimo.app  info   λ POST /api/stripe-webhook          <- b (400 ohne Header, kein error-Log)
12:00:06.24  www.growimo.app  info   λ GET  /api/stripe-webhook          <- a (405)
Fetched 10 logs for growimo/site
```

→ Die Live-Verifikation läuft **serverseitig real gegen das geladene Secret**: falsche Signatur →
`signature verification failed` (400), korrekte Signatur → kein Fehler-Log und 200.

### Kein DB-Write durch den Smoke (Beleg)

`subscriptions`-Snapshot nach dem Smoke (read-only, `bun --env-file=.env`):
`{"n":6,"newest":"2026-09-28T18:28:20.177Z"}`; `users: {"n":28,...}`;
`subscriptions rows created in last 2h: 0` → **0 neue Zeilen** durch die ignorierten Events.

## 4. Restlücken / Warnhinweise (ehrlich)

1. **Live-Modus ist lokal NICHT beweisbar.** Beide Vercel-Werte sind `sensitive` (unlesbar). Der
   Smoke beweist: *Production lädt ein Secret und verifiziert HMAC korrekt* und *der von uns
   gehaltene Wert ist identisch mit dem Production-Wert*. Ob dieser Wert das Signing-Secret des
   **Live**-Endpoints oder des **Test**-Endpoints ist, lässt sich aus einem `whsec_`-String nicht
   ableiten.
2. **Auffälligkeit/Indiz:** In derselben (heute 11:59:09 UTC frisch geschriebenen) Arbeits-Umgebung
   liegt `STRIPE_SECRET_KEY` als **`sk_test`**-Key: read-only `GET https://api.stripe.com/v1/balance`
   → 200 mit `livemode=false`; der Key gehört zum Growimo-Konto `acct_1UFF1vCcIt8AuaKq`. Dieses
   Konto hat im Testmodus **genau einen** Endpoint:
   `we_1UGFeaCcIt8AuaKqLEZ9rEHp` → `https://www.growimo.app/api/stripe-webhook`, `status=enabled`,
   4 Events (read-only `GET /v1/webhook_endpoints`, Secret-Feld wird von list/retrieve nicht
   zurückgegeben → kein Vergleich möglich).
   Da beide Vercel-Werte heute aktualisiert wurden und der Webhook-Wert der Arbeits-Umgebung
   identisch mit dem Production-Wert ist, ist **nicht ausgeschlossen, dass Production weiterhin mit
   Testmodus-Werten (Test-Endpoint-Secret / `sk_test`) läuft**. Konsequenz, falls zutreffend:
   echte Live-Zustellungen des Live-Endpoints würden mit **400 „Invalid signature"** abgewiesen,
   und echte Zahlungen wären unmöglich.
3. **Owner-seitige Gegenprobe (das entscheidet es):**
   - Stripe Dashboard → Entwickler → Webhooks → **Live-Modus**: Signing-Secret des Endpoints
     `https://www.growimo.app/api/stripe-webhook` mit dem in Vercel/Settings→Secrets gespeicherten
     `STRIPE_WEBHOOK_SECRET` vergleichen.
   - Prüfen, ob `STRIPE_SECRET_KEY` wirklich mit `sk_live_` beginnt (nicht `sk_test_`).
   - Plan-Schritt A1 des Live-Plans (read-only `stripe.accounts.retrieve()` + `livemode=true`-
     Gegenprobe) ist noch nicht gelaufen und braucht einen `sk_live_`-Key, der uns nicht vorliegt.
   - Alternative ohne Secret-Offenlegung: im Stripe-Dashboard (Live-Modus) „Send test webhook" auf
     den Endpoint → ein 200 in den Vercel-Logs bestätigt die Live-Secret-Paarung.
4. **Hinweis zum Test-Endpoint:** Solange der Test-Endpoint (`we_1UGFeaC…`, `livemode=false`) auf
   dieselbe URL zeigt, gibt es weiterhin zwei Endpoints an einer URL (bekanntes Risiko R3 des
   Live-Plans).
5. **Transparenz (kein Secret in dieser Datei):** Beim Prüfen der Shell-Env hat eine fehlerhafte
   Maskierung (`sed`) die Werte von `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET` der Arbeits-Umgebung
   einmal vollständig in die Ausgabe meiner eigenen Terminal-Session geschrieben. Betroffen ist der
   **Testmodus-Key** (`sk_test_…`) bzw. das oben genannte Webhook-Secret. Es wurde **nicht** in diese
   Belegdatei, in einen Chat oder in ein Log außerhalb dieser Terminal-Session geschrieben. Bewertung
   für den Lead: falls dieser Test-Key/dieses Secret als schützenswert gilt, rotieren (Stripe →
   API-Schlüssel → Roll key / Endpoint-Secret neu erzeugen → Vercel aktualisieren → redeploy).

## 5. Was gemacht wurde / was nicht

- ✅ Redeploy Production inkl. www-200 und Deployment-URL-200
- ✅ Smoke-Matrix a/b/c/c2/c3 + korrekt signiertes Event (d/d') inkl. Server-Log-Beweis
- ✅ Kein Stripe-Objekt angelegt/geändert/storniert; keine Zahlung; kein Checkout; kein Kunde
- ✅ Kein DB-Write durch den Smoke (0 neue `subscriptions`-Zeilen)
- ✅ Keine Secrets in dieser Datei; Temp-Dateien (`/tmp/vercel-prod.env`, `/tmp/envcheck.py`) gelöscht
- ⚠️ Live-Modus der geladenen Production-Werte nicht lokal bewiesen (Werte `sensitive`) — siehe Punkt 4
