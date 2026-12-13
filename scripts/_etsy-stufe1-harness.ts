// Harness: Etsy Stufe 1 — zwei Titel + Tags ohne Titel-Wiederholung.
// Prüft beide Modell-Schreibweisen und die alte Ein-Titel-Form (Regression).
import { parseEtsyErgebnis, etsyTitelAusBody } from '../src/lib/etsy-ergebnis';
import { etsyTagsOhneTitelWiederholung, etsyTagStehtImTitel, areEtsyTagsUsable } from '../src/lib/etsy-tags';
import { runRules } from '../src/ai/scoring/rules';

let fehler = 0;
function pruefe(name: string, ist: unknown, soll: unknown): void {
  const ok = JSON.stringify(ist) === JSON.stringify(soll);
  if (!ok) fehler++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : `\n     ist:  ${JSON.stringify(ist)}\n     soll: ${JSON.stringify(soll)}`}`);
}

const TAGS = 'sojawachskerze, duftkerze, herbstdeko, geschenk fuer sie, wohnzimmer, kerze handgemacht, aromakerze, geschenkidee, herbstabend, sojawachs, deko herbst, gemuetlich, wachskerze';

// ── 1) Neue Form: Unterzeilen in Sektion 1 ───────────────────────────────────
const neuUnterzeilen = `1. SEO-Titel
1a) Fokus Anlass/Geschenk: Sojawachskerze | Geschenk für sie | Herbstabend | Duftkerze
1b) Fokus Stil/Material/Nutzen: Sojawachskerze | handgegossen | Sojawachs | Baumwolldocht

2. Kurzbeschreibung
Eine Kerze für den Herbstabend.

3. Vollständige Etsy-Beschreibung
Handgegossen aus Sojawachs.

4. 13 Etsy-Tags
${TAGS}

5. Fokus-Keywords
sojawachskerze, duftkerze, herbstdeko, wohnzimmer`;

const r1 = parseEtsyErgebnis({
  title: 'Sojawachskerze | Geschenk für sie | Herbstabend | Duftkerze',
  body: neuUnterzeilen,
  metadata: {
    focusKeywords: ['sojawachskerze', 'duftkerze', 'herbstdeko', 'wohnzimmer', 'aromakerze', 'geschenkidee', 'stimmungslicht'],
    category: 'Kerzen',
    style: 'Rustikal',
    longtailKeywords: ['duftkerze herbst', 'kerze als geschenk', 'sojawachs kerze', 'gemuetliche herbstdeko', 'aromakerze wohnzimmer'],
    tags: TAGS.split(', '),
    etsyTitelAnlass: 'Sojawachskerze | Geschenk für sie | Herbstabend | Duftkerze',
    etsyTitelStil: 'Sojawachskerze | handgegossen | Sojawachs | Baumwolldocht',
  },
});
pruefe('1 Titel 1 (Anlass)', r1.titel, 'Sojawachskerze | Geschenk für sie | Herbstabend | Duftkerze');
pruefe('1 Titel 2 (Stil)', r1.titelStil, 'Sojawachskerze | handgegossen | Sojawachs | Baumwolldocht');
pruefe('1 Beschreibung', r1.beschreibung, 'Handgegossen aus Sojawachs.');
pruefe('1 genau 13 Tags', r1.tags.length, 13);
pruefe('1 Tags gültig', areEtsyTagsUsable(r1.tags), true);
pruefe('1 kein Titel-Wort als Tag', r1.tags.filter((t) => etsyTagStehtImTitel(t, `${r1.titel} ${r1.titelStil}`)), []);

// ── 2) Neue Form: eigene Überschriften 1a./1b. ───────────────────────────────
const neuUeberschrift = `1a. SEO-Titel – Fokus Anlass/Geschenk
Sojawachskerze | Geschenk für sie | Herbstabend
1b. SEO-Titel – Fokus Stil/Material/Nutzen
Sojawachskerze | handgegossen | Sojawachs

2. Kurzbeschreibung
Kurz.

3. Vollständige Etsy-Beschreibung
Beschreibung.

4. 13 Etsy-Tags
${TAGS}`;
const ausBody2 = etsyTitelAusBody(neuUeberschrift);
pruefe('2 Titel aus Überschriften', ausBody2, {
  anlass: 'Sojawachskerze | Geschenk für sie | Herbstabend',
  stil: 'Sojawachskerze | handgegossen | Sojawachs',
  plain: '',
});

// ── 3) Regression: alte Ein-Titel-Form (Bestand + Paket-Pfad) ────────────────
const alt = `1. SEO-Titel
Sojawachskerze | Geschenk für sie | Herbstabend

2. Kurzbeschreibung
Kurz.

3. Vollständige Etsy-Beschreibung
Beschreibung.

4. 13 Etsy-Tags
${TAGS}`;
const r3 = parseEtsyErgebnis({ body: alt, metadata: {} });
pruefe('3 alter Titel', r3.titel, 'Sojawachskerze | Geschenk für sie | Herbstabend');
pruefe('3 kein zweiter Titel', r3.titelStil, '');
pruefe('3 genau 13 Tags', r3.tags.length, 13);

// ── 4) Tags: Titel-Wiederholung wird ersetzt, harte Grenzen bleiben ──────────
const titel = 'Sojawachskerze | Geschenk für sie';
const ersetzt = etsyTagsOhneTitelWiederholung(
  ['sojawachskerze', 'geschenk fuer sie', 'duftkerze', 'herbstdeko', 'wohnzimmer', 'aroma kerze', 'deko herbst', 'gemuetlich', 'wachskerze', 'kerzen geschenk', 'handgegossen', 'sojawachs', 'baumwolldocht'],
  titel,
  { focusKeywords: ['duftkerze', 'herbstdeko', 'wohnzimmer', 'aroma kerze', 'deko herbst', 'gemuetlich', 'wachskerze', 'handgegossen', 'sojawachs', 'baumwolldocht', 'raumbeduftung', 'stimmungslicht', 'herbstlicht'], style: 'Rustikal' },
);
pruefe('4 Länge 13', ersetzt.length, 13);
pruefe('4 kein Titel-Wort', ersetzt.filter((t) => etsyTagStehtImTitel(t, titel)), []);
pruefe('4 max 20 Zeichen', ersetzt.every((t) => t.length <= 20), true);
pruefe('4 keine Duplikate', new Set(ersetzt.map((t) => t.toLowerCase())).size, ersetzt.length);

// ── 5) Scoring: beide Titel gegen 140 Zeichen / Hauptkeyword vorn ────────────
const zuLang = 'x'.repeat(150);
const score = runRules({
  contentType: 'etsy_listing',
  title: 'Sojawachskerze | Geschenk für sie',
  body: alt,
  metadata: {
    tags: TAGS.split(', '),
    focusKeywords: ['sojawachskerze', 'duftkerze', 'herbstdeko', 'wohnzimmer', 'aroma'],
    etsyTitelStil: `Duftkerze ${zuLang}`,
  },
} as never);
const titelFehler = score.issues.filter((i) => i.category === 'title' && i.message.includes('zu lang'));
pruefe('5 zweiter Titel wird geprüft', titelFehler.length >= 1, true);

console.log(fehler === 0 ? '\nALLE PRÜFUNGEN GRÜN' : `\n${fehler} PRÜFUNG(EN) ROT`);
process.exit(fehler === 0 ? 0 : 1);
