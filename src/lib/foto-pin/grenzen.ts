// ─────────────────────────────────────────────────────────────────────────────
// Foto-zu-Pin-Verwandler — Grenzen und reine Text-Hilfen
// ─────────────────────────────────────────────────────────────────────────────
// Dieses Modul ist ABSICHTLICH frei von Server-Importen (kein `sharp`, kein
// `node:fs`, keine DB): es wird auch von der Startseiten-Komponente geladen.
// Die Zahlen stehen hier EINMAL und werden von Oberfläche und Server benutzt —
// so kann die Box nicht „8 MB" versprechen, während der Server 4 MB prüft.
// ─────────────────────────────────────────────────────────────────────────────

/** Obergrenze des Uploads (Owner-Vorgabe: max. 8 MB). */
export const FOTO_PIN_MAX_BYTES = 8_000_000;

/** Erlaubte Formate. Geprüft wird am Inhalt (sharp), nicht am Dateinamen. */
export const FOTO_PIN_MIME_TYPEN = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Kleinste erlaubte Bildkante — kleiner ist kein Produktfoto. */
export const FOTO_PIN_MIN_KANTE = 240;

/** Obergrenze der Bildpixel (Schutz vor Speicherlast beim Dekodieren). */
export const FOTO_PIN_MAX_PIXEL = 40_000_000;

/** Ein Gratis-Pin je IP UND Cookie in diesem Zeitraum. */
export const FOTO_PIN_SPERRE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Aufbewahrung von Foto und Bild (Übergabe ins Paket-Tool).
 * Owner-Auftrag 2027-01-01: 7 Tage (statt 24 h), damit die Anmeldung auch
 * später noch klappt — nach TTL wird die Zeile weiterhin gelöscht.
 */
export const FOTO_PIN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Globales Tageslimit (Kill-Switch) — Default, per Env änderbar. */
export const FOTO_PIN_TAGESLIMIT_DEFAULT = 100;

/** Name der Env-Variable des Tageslimits (ohne Deploy änderbar). */
export const FOTO_PIN_TAGESLIMIT_ENV = 'FOTO_PIN_TAGESLIMIT';

/** Kill-Switch der KI-Vorschau (Owner-Auftrag 2027-01-01), Default 100. */
export const FOTO_PIN_KI_TAGESLIMIT_ENV = 'FOTO_PIN_KI_TAGESLIMIT';
export const FOTO_PIN_KI_TAGESLIMIT_DEFAULT = 100;

/** Breite der Wasserzeichen-Vorschau ohne Anmeldung (Owner-Auftrag 2027-01-01). */
export const FOTO_PIN_KI_VORSCHAU_BREITE = 720;

/** Diagonales Wasserzeichen der öffentlichen Vorschau. */
export const FOTO_PIN_KI_WASSERZEICHEN = 'VORSCHAU · GROWIMO.APP';

/** Standard-Stil der KI-Vorschau („Warmes Zuhause"). */
export const FOTO_PIN_KI_STIL_DEFAULT = 'warmes-zuhause';

/** Seitenverhältnis des einen KI-Bildaufrufs je Vorschau. */
export const FOTO_PIN_KI_ASPECT = '2:3';

/** Signiertes Besucher-Cookie (HttpOnly, nicht auslesbar). */
export const FOTO_PIN_COOKIE = 'growimo_fp';

/** Obergrenze des Produktnamens (2–3 Wörter laut Auftrag). */
export const FOTO_PIN_NAME_MAX = 60;

/** Obergrenze der Überschrift auf dem Pin. */
export const FOTO_PIN_HEADLINE_MAX = 48;

/** Obergrenze der Unterzeile auf dem Pin. */
export const FOTO_PIN_UNTENZEILE_MAX = 52;

/** Schlüssel im Browser, über den das Token die Anmeldung übersteht. */
export const FOTO_PIN_TOKEN_STORAGE = 'growimo_fotopin';

/**
 * So viele der 13 Etsy-Tags zeigt die Gratis-Box ohne Konto als Kostprobe
 * (Owner-Auftrag 2026-12-24). Der Server schickt ohne Sitzung NIE mehr.
 */
export const FOTO_PIN_TAGS_FREI = 3;

/** Wasserzeichen — dezent am unteren Rand. */
export const FOTO_PIN_WASSERZEICHEN = 'growimo.app';

/**
 * Regel 2 der Komposition („keine leere Fläche über einem Schwellwert") für die
 * GRATIS-BOX. Die gemeinsame Vorgabe im Renderer sind 30 % (Paket-Pins, dort
 * bleibt es so). Typische freigestellte Etsy-Fotos haben viel ruhigen, hellen
 * Hintergrund und fielen mit 30 % regelmäßig durch — Owner-Freigabe 2026-12-12:
 * 45 % nur hier, zusammen mit dem Rand-Beschnitt unten.
 */
export const FOTO_PIN_MAX_EMPTY_SHARE = 0.45;

/**
 * Rand-Beschnitt vor dem Zuschnitt: `sharp.trim` entfernt den einfarbigen Rand
 * (weißes/freigestelltes Studio), damit das Motiv die Fläche füllt.
 * `FOTO_PIN_RAND_TRIM_SCHWELLE` ist die Farbtoleranz (0…255) des Trim.
 */
export const FOTO_PIN_RAND_TRIM_SCHWELLE = 12;

/**
 * Sicherheitsmarge um das Motiv (Anteil der längeren Motivseite, mind. 12 px).
 * 8 % ist kein Schönheitswert: die Motiv-Erkennung des Zuschnitts erweitert die
 * Box um 3 Zellen (30 px) und verlangt 20 px Abstand zum Ausschnittrand — bei
 * knapperem Beschnitt stünde das Motiv im Pin an der Kante und der Zuschnitt
 * würde fail-closed abbrechen.
 */
export const FOTO_PIN_RAND_TRIM_MARGE = 0.08;

/**
 * Fail-closed-Grenzen des Rand-Beschnitts: bleibt weniger als diese Kante bzw.
 * weniger als dieser Anteil der Originalfläche übrig, ist das Ergebnis
 * unbrauchbar (z. B. ein einzelner Fleck im Weiß) — dann gilt das Original.
 */
export const FOTO_PIN_RAND_TRIM_MIN_KANTE = 240;
export const FOTO_PIN_RAND_TRIM_MIN_ANTEIL = 0.15;

/** Was der Besucher im Browser sieht, wenn etwas nicht geht (Codes der API). */
export type FotoPinFehlerCode =
  | 'name'
  | 'datei'
  | 'zu_gross'
  | 'moderation'
  | 'foto_passt_nicht'
  | 'limit'
  | 'tageslimit'
  | 'nicht_verfuegbar'
  | 'server';

/**
 * Produktnamen normalisieren: Steuerzeichen und doppelte Leerzeichen weg,
 * Anführungszeichen/Escape-Reste entfernt (der Pin-Renderer verweigert sonst
 * das Zeichnen), auf {@link FOTO_PIN_NAME_MAX} gekürzt — nie mitten im Wort.
 */
export function normalisiereProduktName(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : '';
  const cleaned = text
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\\"'„“”‚‘’]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return kuerzeAufWort(cleaned, FOTO_PIN_NAME_MAX);
}

/**
 * Kürzt auf höchstens `max` Zeichen — an der letzten Wortgrenze, damit kein
 * halbes Wort auf dem Pin steht. Ein einzelnes überlanges Wort wird hart
 * gekürzt (sonst gäbe es gar keinen Text).
 */
export function kuerzeAufWort(text: string, max: number): string {
  const value = text.trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const space = cut.lastIndexOf(' ');
  const out = space > 0 ? cut.slice(0, space) : cut;
  return out.trim();
}

/**
 * Wie viele Wörter hat der Name? Der Auftrag verlangt 2–3 Wörter; mehr als
 * fünf werden abgeschnitten, damit die Überschrift auf dem Pin nicht überläuft.
 */
export function produktNameWoerter(raw: string): string {
  return raw.split(/\s+/).filter(Boolean).slice(0, 5).join(' ');
}
