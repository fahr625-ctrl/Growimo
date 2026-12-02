# BEFUND — Pinterest-Fehlauf vom 11.11.2026, 14:53 UTC

Read-only Rekonstruktion aus der Produktions-Datenbank (Neon `neondb`), ausschließlich `SELECT`.
Abfragen: `abfragen.sql` in diesem Ordner. Messort: Produktions-DB, `now()` bei Ausführung
= 2026-11-11T20:18:57Z. Keine personenbezogenen Daten (keine E-Mail, keine Clerk-ID im Klartext).
Zeitangaben sind UTC; 14:53 UTC = 15:53 MEZ.

## 1) Das Projekt

| Feld | Wert |
|---|---|
| Projekt-ID | `65565afb-9bcd-4de6-b18b-879857a5f773` |
| `created_at` | 2026-11-11T14:53:14.987Z (= 15:53:14 MEZ) |
| `updated_at` | 2026-11-11T14:53:14.987Z (identisch — nach dem Anlegen nicht mehr angefasst) |
| `status` | **`completed`** |
| `content_types` | `["pinterest_pin", "social_post", "marketing_plan"]` |
| `title` | „Growimo ist eine KI-gestützte Marketing- und Conte…" (abgeschnitten, 60 Zeichen) |
| `product_idea` | 814 Zeichen, gespeichert vollständig (siehe unten) |
| `versions` | 1 Snapshot (enthält dieselben drei Texte) |
| Datensätze in `generated_content` | 3 |

Im Fenster 13:30–16:30 UTC existiert **genau dieses eine** Projekt — kein zweiter Kandidat,
kein zweiter Anlauf nach 15:08. Gespeicherte Produktbeschreibung (Anfang und Ende):

> „Growimo ist eine KI-gestützte Marketing- und Content-Plattform für Selbstständige, kleine
> Unternehmen, Online-Shops und Content Creator. … Ziel: Mehr Aufmerksamkeit für Growimo
> gewinnen, neue Nutzer zur kostenlosen Registrierung motivieren und langfristig zahlende
> Abonnenten gewinnen."

**Abweichung zum Auftrag, offen benannt:** Die im Auftrag zitierte Eingabe („…Content- und
Marketingplattform … Ziel ist die Erstellung professioneller Inhalte und die Gewinnung neuer
Nutzer.") steht so **nicht** in der DB. Gespeichert ist eine längere, anders formulierte Fassung
mit derselben Aussage. Zeitfenster, Thema und Kanäle passen eindeutig; es gibt keine zweite Zeile,
die besser passt. Ob der Owner die Beschreibung im Formular selbst so eingegeben oder ergänzt hat,
lässt sich aus der DB nicht entscheiden.

## 2) Was für Pinterest gespeichert wurde — wörtlich

`generated_content`, Zeile `21a4cfe6-cc02-414b-90bb-50467befa713`, `created_at`
2026-11-11T14:53:15.089Z:

- `content_type`: `pinterest_pin`
- `title`: **`Pin-Titel`** (Platzhaltertitel, nicht der Pin-Titel)
- `body_len`: **69** Zeichen
- `body` (vollständig, wörtlich):

  > **Es tut mir leid, aber ich kann diese Anfrage nicht weiter bearbeiten.**

- `metadata`: `{"hashtags": [], "keywords": []}` — beide Listen leer, also auch keine Keywords.

Bewertung: Der Datensatz ist **nicht leer und nicht abgeschnitten** — er enthält die Absage
vollständig (ein Satz, 69 Zeichen) plus Platzhaltertitel und leere Listen. Er ist **als Erfolg
gespeichert**: `projects.status = 'completed'`, die Absage steht als normaler Inhalt neben den
beiden brauchbaren Kanälen, und derselbe Text liegt zusätzlich im `versions`-Snapshot des
Projekts. Es gibt kein Feld, keine Spalte und keine Zeile, die diesen Datensatz als Fehler kennzeichnet.

Code-Beleg für dieselbe Stelle (nur zur Einordnung, nicht Teil der DB-Rekonstruktion):
`src/ai/providers/openai.ts:892-895` wirft nur bei **leerer** Antwort („OpenAI returned an empty
response"); eine Absage ist nicht leer, also Erfolg. Die Wörter `refusal` und `tut mir leid`
kommen in `src/` **0×** vor. Das grüne Badge „Ergebnisse generiert" in
`src/routes/app/new-project.tsx:1489-1503` hängt an keinem Inhaltskriterium.

## 3) Gegenprobe: die beiden anderen Kanäle

| Kanal | Länge | Zustand |
|---|---|---|
| `social_post` | 917 Zeichen | vollständig: Kampagnen-Titel + Instagram-, Facebook-, TikTok/Reels-Text + Emoji-Strategie, Hashtags vorhanden |
| `marketing_plan` | 6.633 Zeichen | vollständig: alle 8 Abschnitte (Zielgruppen-Steckbrief, USP, Kanal-Strategie, 4-Wochen-Launch-Plan, Content-Säulen, Budget, KPIs, Risiken & Fallback) |

Beide sind in derselben Sekunde entstanden (`14:53:15.191Z` bzw. `14:53:15.289Z`) wie der
Pinterest-Datensatz (`14:53:15.089Z`). Damit ist die Gegenprobe eindeutig: **derselbe Lauf, zwei
brauchbare Ergebnisse, ein Kanal mit Absage** — der Fehler ist kanalbezogen, nicht laufbezogen.

## 4) Kontingent — wurde berechnet?

**Nein, es wurde nichts berechnet.** Aber nicht wegen einer Rückgabe, sondern weil das Konto
gar nicht gezählt wird:

- Das Konto des Projekts ist das **Owner-Konto** (`clerk_id` = `OWNER_CLERK_ID`-Standardwert,
  Vergleich als Boolean: `ist_owner = true`, `ist_legacy_owner = false`). 58 Projekte auf diesem Konto.
- `usage_monthly`: **0 Zeilen** für dieses Konto — kein Zählerstand vorher, keiner nachher.
- `usage_events`: **0 Zeilen** für dieses Konto (DB-weit existieren nur 16 Zeilen). Es gibt also
  auch **keine Rückgabe-Spur** — es gab nichts zurückzugeben.
- DB-weit am 10.–12.11.: `usage_monthly` 0 Zeilen, `usage_events` 0 Zeilen.

Ursache im Code: `src/lib/usage-guard.ts:209-226` (`assertCanGenerate`) und `:235-245`
(`recordGeneration`) steigen beim Owner **vor** jedem Zählerzugriff aus — „kein Zähler-Increment,
bewusst AUCH KEIN Usage-Event". Ein `releaseGeneration` (`:274-279`) existiert, wird aber vom
`withGenerationGuard` nur im Ausnahme-Pfad aufgerufen; eine Absage ist keine Ausnahme.

**Folge, die aus dieser DB nicht beweisbar, aber aus dem Code ableitbar ist:** Bei einem normalen
Kunden wäre die Einheit verbraucht und **nicht** zurückgegeben worden. Ein Vorher/Nachher-Beleg
dafür existiert in der Produktions-DB nicht, weil dort kein Fall mit einem zählenden Konto
vorliegt (siehe Abschnitt 6: nur dieser eine Absage-Fall).

## 5) Wurde der Fehlschlag protokolliert?

**Nein.** `analytics_events` im Fenster 14:40–15:10 UTC (13 Zeilen):

| Zeit (UTC) | Event | Kanal | Status | Dauer |
|---|---|---|---|---|
| 14:47:12.772 | pageview `/app/admin-analytics` | – | – | – |
| 14:48:53.320 | pageview `/app/new-project` | – | – | – |
| 14:49:23.535 | pageview `/app/image-studio` | – | – | – |
| 14:49:42.129 | pageview `/app/tiktok` | – | – | – |
| 14:50:16.632 | pageview `/app/pricing` | – | – | – |
| 14:50:35.974 | pageview `/app/beta-signups` | – | – | – |
| 14:51:06.902 | pageview `/app` | – | – | – |
| 14:52:44.659 | `generation_started` | `pinterest_pin` | `started` | – |
| 14:52:44.671 | `generation_started` | `social_post` | `started` | – |
| 14:53:14.781 | `generation_finished` | `social_post` | **`done`** | 30.290 ms |
| 14:53:14.790 | `generation_finished` | `pinterest_pin` | **`done`** | 30.290 ms |
| 15:08:06.450 | pageview `/app/new-project` | – | – | – |
| 15:08:06.736 | pageview `/app/image-studio` | – | – | – |

Der Pinterest-Lauf ist als `status = 'done'` protokolliert, mit derselben Dauer wie der
Social-Lauf (30.290 ms, gemeinsamer Batch). **Für den 11.11. existieren null Zeilen mit
`status = 'error'` oder gesetztem `error_code`/`error_category`.** Der Fehlerkanal funktioniert
grundsätzlich (DB-weit 13 error-Zeilen, Zeitraum 2026-09-11 bis 2026-10-12) — er hat an diesem
Tag nur nichts zu sehen bekommen, weil die Absage nie als Fehler entsteht.

**Zusatzbefund (Protokollierungslücke, nicht die Ursache):** Für den Kanal `marketing_plan`
existiert **überhaupt kein** `generation_started`/`generation_finished` — obwohl der Text
gespeichert wurde. Ursache: `analyticsChannelForContentType` (`src/lib/analytics.ts:67-84`) hat
für `marketing_plan` keinen Fall und gibt `null` zurück; der Kanal fällt aus der Zählung.

## 6) Weitere Fälle derselben Absage

Textsuche über alle Ablagen (`body`, `title`, `metadata`, `projects.versions`) nach
„tut mir leid", „nicht weiter bearbeiten", „cannot assist", „can't assist":

| Ablage | Treffer |
|---|---|
| `generated_content.body` | **1** (genau dieser Fall) |
| `generated_content.title` | 0 |
| `generated_content.metadata` | 0 |
| `projects.versions` | **1** (derselbe Fall, im Snapshot) |

Zeitraum: **2026-11-11T14:53:15.089Z bis 2026-11-11T14:53:15.089Z** — also ein einziger
Zeitpunkt, kein weiterer Vorfall in der gesamten Datenbank (168 gespeicherte Inhalte, 92 Projekte).

Nebenbefund: Nur drei Pinterest-Datensätze sind kürzer als 200 Zeichen. Zwei davon
(`f33da975…`, `5b584c34…`, beide 2026-08-06, Body „Pin body") sind alte Platzhalter aus der
Aufbauzeit, keine Absagen; der dritte ist der Fall hier.

## Hergang (belegt)

1. 14:48:53 UTC: Aufruf `/app/new-project` (nach Sichtung von Admin-Analytics, Bildstudio,
   TikTok, Preise, Beta-Anmeldungen zwischen 14:47 und 14:51).
2. 14:52:44.659/671: `generation_started` für `pinterest_pin` und `social_post` — ein Batch,
   drei angeforderte Kanäle (`pinterest_pin`, `social_post`, `marketing_plan`).
3. 14:53:14.987: Projekt wird mit `status = 'completed'` angelegt; `versions`-Snapshot enthält
   alle drei Texte.
4. 14:53:15.089: Pinterest-Datensatz mit der Absage, Platzhaltertitel `Pin-Titel`, leeren
   Hashtags/Keywords — gespeichert wie ein Erfolg.
5. 14:53:15.191 / .289: Social-Post (917 Zeichen) und Marketing-Plan (6.633 Zeichen) vollständig.
6. 14:53:14.78/.79: beide `generation_finished` mit `status = 'done'`, Dauer 30.290 ms.
7. Kontingent: nicht belastet (Owner-Override, kein Zähler, kein Ledger-Eintrag). Keine
   Fehlerzeile, keine Rückgabe — es gab nichts zu protokollieren und nichts zurückzugeben.

## Was sich nicht mehr rekonstruieren lässt

- **Die Anbieter-Antwort selbst.** Gespeichert ist nur der extrahierte `body` (69 Zeichen).
  Nicht rekonstruierbar: ob OpenAI eine echte Refusal-Nachricht (`finish_reason`,
  `refusal`-Feld) geliefert hat oder einen abgeschnittenen/abweichenden Text, welches Modell
  geantwortet hat, welche `request-id`, welcher Prompt und welche Token-/Kostenzahl. Vercel-Logs
  sind nach ~30 Minuten weg; die DB speichert keine Rohantwort.
- **Warum genau Pinterest abgelehnt wurde.** Kein Prompt, kein Kontext, kein Sicherheitsgrund
  in der DB. Belegt ist nur: derselbe Kontext erzeugte für die anderen beiden Kanäle brauchbare
  Texte.
- **Kosten des Fehlversuchs.** Kein Token-/Kostenfeld in der DB; ohne Rohantwort nicht
  bestimmbar.
- **Ein Vorher/Nachher des Kontingents für einen echten Kunden.** Der Fall lief auf dem
  Owner-Konto ohne Zähler. Dass ein normaler Kunde die Einheit verloren hätte, folgt aus dem
  Code (`withGenerationGuard` gibt nur im Ausnahme-Pfad zurück), ist aber in dieser DB nicht
  durch einen zweiten Fall belegbar — es gibt keinen.
- **Der UI-Zustand zum Zeitpunkt.** Kein Screenshot, keine Client-Telemetrie des Badges. Das
  grüne „Generiert" ist aus `projects.status = 'completed'`, der `done`-Protokollierung und dem
  Code erschlossen, nicht als Bild belegt.
- **Ein etwaiger zweiter Anlauf.** Um 15:08:06 wurde `/app/new-project` erneut geöffnet, aber es
  existiert kein weiteres Projekt und keine weitere `generation_started`-Zeile — ob dort etwas
  eingegeben und abgebrochen wurde, ist nicht rekonstruierbar.
