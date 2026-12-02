# P2-Aufräumung: Alte Stripe-Secret-Deployments entfernt (2026-10-06)

## Anlass
Nach dem Stripe-Live-Umstieg (Secret-Rotate, Webhook-Live-Kette verifiziert, Evidence `stripe-live-gegentest-rund2-2026-10-06.md`)
verifizierten ältere Production-Deployments weiterhin das rotierte alte (Test-)Secret (Test-Signatur → 200)
und hingen am Prod-DATABASE_URL → Restrisiko für gefälschte Webhook-Events. Auftrag: alte Production-Deployments entfernen.

## Verifizierter Endzustand (Lead-Kontrolle, 14:40–14:45Z, nach gestoppter Delegation ohne Report)

### Deployment-Liste (Production, `bunx vercel ls site --prod`)
- **Nur noch EIN Deployment:** `site-84753zczw-growimo.vercel.app` — Status Ready/Production,
  das Stripe-Live-Deployment von 14:21Z (Live-Secret aktiv, 400 auf Test-Signatur).
- Die zuvor bekannten alten Deployments `site-qgs6gks7h-growimo.vercel.app` (12:22Z) und
  `site-qw8ry16kj-growimo.vercel.app` (12:00Z) sind **nicht mehr in der Liste** → entfernt.

### HTTP-Prüfung (alle Checks durch den Lead am 2026-10-06 ~14:44Z)
| Ziel | Ergebnis |
|---|---|
| `https://www.growimo.app/` | **200** |
| `https://growimo.app/` | **308** (Redirect → www, erwartet) |
| `https://site-qgs6gks7h-growimo.vercel.app/api/stripe-webhook` | **404** (Deployment entfernt; vorher 200 auf Test-Signatur) |
| `https://site-qw8ry16kj-growimo.vercel.app/api/stripe-webhook` | **404** (Deployment entfernt) |
| `https://site-84753zczw-growimo.vercel.app/` | **200** (aktuelles Deployment intakt) |

### Alias-Zuordnung (`bunx vercel alias ls`)
- `www.growimo.app` → `site-84753zczw-growimo.vercel.app` ✅
- `growimo.app` → `site-84753zczw-growimo.vercel.app` ✅
- (weitere Alias-Einträge auf dasselbe Deployment: site-growimo.vercel.app, site-six-sage-17.vercel.app)

## Fazit
Risiko geschlossen: Es existiert kein öffentlich erreichbares Production-Deployment mehr, das das
rotierte alte (Test-)Secret akzeptiert (404 auf beiden alten URLs) oder am Prod-DATABASE_URL hängt.
Aktuelles Deployment + Domain-Alias unverändert intakt. Keine Secrets in dieser Datei.

## Hinweis
Die Delegation (Session 036b2866) wurde vor Fertigstellung des Reports gestoppt; die Entfernung selbst
war zum Zeitpunkt der Kontrolle bereits vollständig wirksam (404 statt 200; nur noch 1 Deployment gelistet).
Keine Code-Änderung, nichts committet.