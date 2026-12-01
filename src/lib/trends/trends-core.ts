// ─────────────────────────────────────────────────────────────────────────────
// Modul 4 (2026-12-01) — DACH-Trend-Sniper: reine Recheneinheit
// ─────────────────────────────────────────────────────────────────────────────
// Keine DB, kein Server-Modul, kein DOM: diese Datei wird vom Server (ServerFn)
// UND vom Widget im Browser importiert. Sie hält
//   · die fünf Start-Einträge aus dem Recherche-Dossier (Startwerte, keine
//     Erfindung — jede Zeile trägt Quelle, Messgröße und Abrufdatum),
//   · die Eingabeprüfung (ein Trend ohne Herkunft/Messgröße ist ungültig),
//   · die Umwandlung DB-Zeile → Anzeigeobjekt,
//   · die Sortierung (nächster Anlass zuerst).
//
// WAS HIER GEMESSEN WIRD (Dossier, 2026-12-01): tägliche Aufrufe des jeweiligen
// deutschsprachigen Wikipedia-Artikels über die Wikimedia-Analytics-API. Das ist
// ein Proxy für SUCHINTERESSE. KAUFINTERESSE ist für keinen der fünf Anlässe
// belegt — deshalb steht dieser Satz in jedem Eintrag (`hinweis`) und das Widget
// behauptet nichts anderes. Google Trends war am 2026-12-01 gesperrt (HTTP 429).
// ─────────────────────────────────────────────────────────────────────────────

/** Anzeige-/Speicherobjekt eines Trends (CamelCase für die Oberfläche). */
export interface TrendInput {
  anlass: string;
  /** Peak-Tag als `YYYY-MM-DD`. */
  peakDatum: string;
  /** true = gemessener Tag, false = aus der Wiederkehr abgeleitet (nicht gemessen). */
  peakBelegt: boolean;
  messgroesse: string;
  herkunft: string;
  quelleUrl: string;
  /** `YYYY-MM-DD` oder '' (unbekannt). */
  abrufdatum: string;
  gemessenerPeak: string;
  produktIdee: string;
  /** Komma-getrennte Keywords (Anzeige als Chips). */
  keywords: string;
  zielgruppe: string;
  hinweis: string;
  aktiv: boolean;
}

export interface TrendRecord extends TrendInput {
  id: number;
  /** Stabile Identität der Start-Einträge; `null` bei vom Owner angelegten Trends. */
  slug: string | null;
}

/** Start-Eintrag mit Slug (die Identität, über die nie ein Doppel entsteht). */
export interface StartTrend extends TrendInput {
  slug: string;
  sortierung: number;
}

export class TrendError extends Error {
  code: 'invalid_input' | 'db' | 'forbidden';
  errors?: string[];
  constructor(code: TrendError['code'], message: string, errors?: string[]) {
    super(message);
    this.name = 'TrendError';
    this.code = code;
    this.errors = errors;
  }
}

/** Einheitliche Messgröße aller fünf Start-Einträge (Dossier, Abschnitt „Methode"). */
export const TREND_MESSGROESSE =
  'Suchinteresse-Proxy: tägliche Aufrufe des deutschsprachigen Wikipedia-Artikels (de.wikipedia, all-access)';

/** Einheitliche Herkunft aller fünf Start-Einträge. */
export const TREND_HERKUNFT = 'Wikimedia Analytics API — Seitenaufrufe, kein Kaufinteresse';

/** Abrufdatum aller Quellen (Dossier-Kopf: 2026-12-01 UTC). */
export const TREND_ABRUFDATUM = '2026-12-01';

/**
 * Die fünf Start-Einträge. Werte wörtlich aus
 * `/home/team/shared/trends-dach-2026-12-01/TRENDS.md` — nichts ergänzt,
 * nichts gerundet. `peakBelegt: false` überall: der Peak IM ZEITRAUM
 * (24.12.2026 … 09.05.2027) ist aus drei Jahren Wiederkehr abgeleitet, gemessen
 * ist jeweils der Tag der letzten Saison (steht in `gemessenerPeak`).
 */
export const START_TRENDS: readonly StartTrend[] = [
  {
    slug: 'weihnachten-heiligabend',
    anlass: 'Weihnachten — Heiligabend',
    peakDatum: '2026-12-24',
    peakBelegt: false,
    messgroesse: TREND_MESSGROESSE,
    herkunft: TREND_HERKUNFT,
    quelleUrl:
      'https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/de.wikipedia/all-access/user/Weihnachten/daily/20251101/20260110',
    abrufdatum: TREND_ABRUFDATUM,
    gemessenerPeak:
      '24.12.2025: 15.116 Aufrufe, Fenstermedian 977 → 15,5-fach. Gleicher Tag 2023 (26.295) und 2024 (20.663).',
    produktIdee:
      'Wunschzettel- und Adventskalender-Printables zum Selbstausdrucken, digital personalisierbare Weihnachtskarten',
    keywords:
      'weihnachtsprintables, wunschzettel vorlage, adventskalender druckvorlage, weihnachtskarte digital',
    zielgruppe:
      'Familien mit Kindern, die Weihnachten selbst vorbereiten (28–50), DACH; sucht ab Ende November nach Vorlagen',
    hinweis:
      'Kaufinteresse nicht belegt. Der Peak am 24.12. liegt nach dem realistischen Verkaufsfenster — belegt ist Aufmerksamkeit, kein Verkaufszeitpunkt.',
    aktiv: true,
    sortierung: 10,
  },
  {
    slug: 'silvester-jahreswechsel',
    anlass: 'Silvester / Jahreswechsel',
    peakDatum: '2026-12-31',
    peakBelegt: false,
    messgroesse: TREND_MESSGROESSE,
    herkunft: TREND_HERKUNFT,
    quelleUrl:
      'https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/de.wikipedia/all-access/user/Silvester/daily/20251201/20260110',
    abrufdatum: TREND_ABRUFDATUM,
    gemessenerPeak:
      '31.12.2025: 34.289 Aufrufe, Fenstermedian 549 → 62,5-fach. Gleicher Tag 2023 (106.178) und 2024 (26.544) — der Tag ist stabil, die Höhe schwankt.',
    produktIdee:
      'Jahresrückblick- und Vorsatz-Journal zum Ausdrucken („Mein Jahr 2026"), Karten-Set für Neujahrsvorsätze, Tischkarten und Party-Printables für die Silvesternacht',
    keywords: 'jahresrückblick 2026, jahresvorsätze karten, neujahr journal, silvester printables',
    zielgruppe:
      'Erwachsene 25–45, die den Jahreswechsel bewusst gestalten; zweite Gruppe: Gastgeber kleiner Silvesterfeiern',
    hinweis:
      'Kaufinteresse nicht belegt. Der Jahresrückblick-Teil wird erfahrungsgemäß vor dem 31.12. gekauft — ein Beleg für diesen Vorlauf liegt nicht vor.',
    aktiv: true,
    sortierung: 20,
  },
  {
    slug: 'valentinstag',
    anlass: 'Valentinstag',
    peakDatum: '2027-02-14',
    peakBelegt: false,
    messgroesse: TREND_MESSGROESSE,
    herkunft: TREND_HERKUNFT,
    quelleUrl:
      'https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/de.wikipedia/all-access/user/Valentinstag/daily/20260115/20260225',
    abrufdatum: TREND_ABRUFDATUM,
    gemessenerPeak:
      '14.02.2026: 90.514 Aufrufe, Fenstermedian 942 → 96,1-fach (stärkster der fünf). Gleicher Tag 2024 (108.423) und 2025 (83.560).',
    produktIdee:
      'Valentinstag-Gutschein- und Liebesbrief-Karten zum Ausdrucken, personalisierbare Partner-Poster, „Date-Night"-Gutscheinheft als digitaler Download',
    keywords:
      'valentinstag karte, liebesbrief vorlage, gutschein valentinstag, valentinstag printable',
    zielgruppe:
      '20–40, vergeben, sucht ein letztes kleines Geschenk statt Blumen; kauft digital, weil es kurzfristig lieferbar ist',
    hinweis:
      'Kaufinteresse nicht belegt. Die Fallhöhe (96-fach) belegt Aufmerksamkeit, nicht Zahlungsbereitschaft.',
    aktiv: true,
    sortierung: 30,
  },
  {
    slug: 'ostern',
    anlass: 'Ostern (beweglicher Feiertag)',
    peakDatum: '2027-03-28',
    peakBelegt: false,
    messgroesse: TREND_MESSGROESSE,
    herkunft: TREND_HERKUNFT,
    quelleUrl:
      'https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/de.wikipedia/all-access/user/Ostern/daily/20260220/20260420',
    abrufdatum: TREND_ABRUFDATUM,
    gemessenerPeak:
      '05.04.2026 (= Ostersonntag 2026): 28.813 Aufrufe, Fenstermedian 903 → 31,9-fach. In allen drei Jahren exakt der Ostersonntag (31.03.2024: 36.241 · 20.04.2025: 38.041).',
    produktIdee:
      'Oster-Suchspiel und Ostereier-Bastelvorlagen für Kinder zum Ausdrucken, Tischdeko-Printables fürs Osterfrühstück',
    keywords: 'ostersuche kinder, osterprintables, ostereier vorlage, osterbasteln familie',
    zielgruppe:
      'Eltern und Großeltern mit Kindern bis ~10 Jahren, die das Osterwochenende zuhause gestalten',
    hinweis:
      'Kaufinteresse nicht belegt. Datum 28.03.2027 stammt aus der Osterdatum-Tabelle, nicht aus einer Messung.',
    aktiv: true,
    sortierung: 40,
  },
  {
    slug: 'muttertag',
    anlass: 'Muttertag',
    peakDatum: '2027-05-09',
    peakBelegt: false,
    messgroesse: TREND_MESSGROESSE,
    herkunft: TREND_HERKUNFT,
    quelleUrl:
      'https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/de.wikipedia/all-access/user/Muttertag/daily/20260420/20260525',
    abrufdatum: TREND_ABRUFDATUM,
    gemessenerPeak:
      '10.05.2026 (= Muttertag 2026): 49.568 Aufrufe, Fenstermedian 1.266 → 39,2-fach. 12.05.2024 (68.891) und 11.05.2025 (86.842).',
    produktIdee:
      'Muttertags-Gutscheinbuch und Karten zum Selbstausdrucken („10 Gutscheine von mir für dich"), personalisierbare Foto-Poster',
    keywords: 'muttertag karte, gutscheinbuch mama, muttertag printable, muttertag geschenk diy',
    zielgruppe:
      '25–45, kauft ein kleines persönliches Geschenk statt Blumenstrauß; hoher Anteil kurzfristiger Digitalkäufe',
    hinweis: 'Kaufinteresse nicht belegt.',
    aktiv: true,
    sortierung: 50,
  },
] as const;

/** `YYYY-MM-DD` und ein realer Kalendertag? */
export function isIsoDatum(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map((part) => Number(part));
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
  );
}

function kurz(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/**
 * Eingabeprüfung. Herkunft, Messgröße und Quelle sind PFLICHT: ein Trend ohne
 * Beleg darf nicht in die Liste (das Widget würde sonst eine Behauptung ohne
 * Deckung zeigen). Rückgabe: Feldnamen, leer = gültig.
 */
export function validateTrendInput(input: Partial<TrendInput>): string[] {
  const errors: string[] = [];
  if (!kurz(input.anlass)) errors.push('anlass');
  if (!isIsoDatum(input.peakDatum)) errors.push('peakDatum');
  if (!kurz(input.produktIdee)) errors.push('produktIdee');
  if (!kurz(input.messgroesse)) errors.push('messgroesse');
  if (!kurz(input.herkunft)) errors.push('herkunft');
  if (!kurz(input.quelleUrl)) errors.push('quelleUrl');
  if (input.abrufdatum && !isIsoDatum(input.abrufdatum)) errors.push('abrufdatum');
  return errors;
}

/** Normalisierte Fassung (getrimmt, Keywords ohne Leerzellen) für Speichern und Anzeige. */
export function normalizeTrendInput(input: Partial<TrendInput>): TrendInput {
  return {
    anlass: kurz(input.anlass),
    peakDatum: isIsoDatum(input.peakDatum) ? input.peakDatum : '',
    peakBelegt: input.peakBelegt === true,
    messgroesse: kurz(input.messgroesse),
    herkunft: kurz(input.herkunft),
    quelleUrl: kurz(input.quelleUrl),
    abrufdatum: isIsoDatum(input.abrufdatum) ? input.abrufdatum : '',
    gemessenerPeak: kurz(input.gemessenerPeak),
    produktIdee: kurz(input.produktIdee),
    keywords: kurz(input.keywords),
    zielgruppe: kurz(input.zielgruppe),
    hinweis: kurz(input.hinweis),
    aktiv: input.aktiv !== false,
  };
}

/** Keywords als Liste (Anzeige als Chips) — leere Zellen fallen weg. */
export function trendKeywords(keywords: string): string[] {
  return String(keywords ?? '')
    .split(',')
    .map((keyword) => keyword.trim())
    .filter(Boolean);
}

/** Datum robust nach `YYYY-MM-DD` (Treiber liefert Date ODER Text). */
export function isoDatumOf(value: unknown): string {
  if (typeof value === 'string') {
    if (isIsoDatum(value)) return value;
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
    return '';
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return '';
}

/** DB-Zeile → Anzeigeobjekt. */
export function trendRowToRecord(row: Record<string, unknown>): TrendRecord {
  const num = (value: unknown): number => {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
  };
  return {
    id: num(row.id),
    slug: typeof row.slug === 'string' && row.slug.length > 0 ? row.slug : null,
    anlass: kurz(row.anlass),
    peakDatum: isoDatumOf(row.peak_datum),
    peakBelegt: row.peak_belegt === true,
    messgroesse: kurz(row.messgroesse),
    herkunft: kurz(row.herkunft),
    quelleUrl: kurz(row.quelle_url),
    abrufdatum: isoDatumOf(row.abrufdatum),
    gemessenerPeak: kurz(row.gemessener_peak),
    produktIdee: kurz(row.produkt_idee),
    keywords: kurz(row.keywords),
    zielgruppe: kurz(row.zielgruppe),
    hinweis: kurz(row.hinweis),
    aktiv: row.aktiv !== false,
  };
}

/** Nächster Anlass zuerst (Peak-Datum aufsteigend, dann Sortierung, dann id). */
export function sortTrends(trends: readonly TrendRecord[]): TrendRecord[] {
  return [...trends].sort((a, b) => {
    if (a.peakDatum !== b.peakDatum) return a.peakDatum < b.peakDatum ? -1 : 1;
    return a.id - b.id;
  });
}

/** Ganze Tage von `heute` bis `peakDatum` (negativ = vorbei, null = unlesbar). */
export function tageBisPeak(peakDatum: string, heute: Date = new Date()): number | null {
  if (!isIsoDatum(peakDatum)) return null;
  const ziel = Date.parse(`${peakDatum}T00:00:00Z`);
  const start = Date.UTC(heute.getFullYear(), heute.getMonth(), heute.getDate());
  return Math.round((ziel - start) / 86_400_000);
}

/** `YYYY-MM-DD` als `TT.MM.JJJJ` (Anzeige, unabhängig von der Browser-Locale). */
export function trendDatumAnzeige(iso: string): string {
  if (!isIsoDatum(iso)) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}
