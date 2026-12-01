// ─────────────────────────────────────────────────────────────────────────────
// Modul 3 (2026-12-01) — Export des Kampagnen-Pakets: ZIP und Pinterest-CSV
// ─────────────────────────────────────────────────────────────────────────────
// Owner-Entscheid 01.12.: Die Pinterest-Planungsdatei kommt ZUERST mit LEERER
// Media URL plus ehrlichem Hinweis. Growimo hostet keine Bilder (kein neuer
// Fixkostenposten) — Pinterest verlangt in dieser Spalte aber eine öffentlich
// erreichbare Bild-URL. Deshalb: CSV ohne erfundene URL, die Pin-Dateien kommen
// aus dem ZIP, die URL trägt der Nutzer bei Pinterest selbst ein.
//
// Die Spalten und ihre Reihenfolge sind Pinterests Bulk-Upload-Vorgabe und
// dürfen nicht verändert werden (auch nicht die Schreibweise „Media URL").
// ─────────────────────────────────────────────────────────────────────────────

/** Pinterests Bulk-Upload-Spalten — Reihenfolge und Schreibweise sind Vorgabe. */
export const PINTEREST_CSV_SPALTEN = [
  'Title',
  'Media URL',
  'Pinterest board',
  'Thumbnail',
  'Description',
  'Link',
  'Publish date',
  'Keywords',
] as const;

/** Kopfzeile — exakt diese acht Spalten in dieser Reihenfolge. */
export const PINTEREST_CSV_KOPFZEILE = PINTEREST_CSV_SPALTEN.join(',');

/** Eine Zeile = ein Pin. Was Growimo nicht hat (URL, Board, Link), bleibt leer. */
export interface PinterestZeile {
  titel: string;
  beschreibung: string;
  keywords: string[];
}

/**
 * Ein Feld für CSV maskieren (RFC 4180): nur wenn nötig in Anführungszeichen,
 * innere Anführungszeichen verdoppelt. Zeilenumbrüche werden zu einem Leerzeichen
 * — eine Beschreibung mit Umbruch würde sonst in manchen Tabellen-Programmen und
 * beim Import als neue Zeile gelesen.
 */
function feld(wert: string): string {
  const sauber = (wert ?? '').replace(/\r\n|\r|\n/g, ' ').trim();
  if (!/[",]/.test(sauber)) return sauber;
  return `"${sauber.replace(/"/g, '""')}"`;
}

/**
 * Baut die Planungsdatei. Media URL, Thumbnail, Board, Link und Publish date
 * bleiben ABSICHTLICH leer — keine erfundene URL, kein Platzhalter.
 */
export function buildPinterestCsv(zeilen: PinterestZeile[]): string {
  const kopf = PINTEREST_CSV_KOPFZEILE;
  const reihen = zeilen.map((zeile) =>
    [
      feld(zeile.titel),
      '', // Media URL — leer, siehe Hinweis in der Oberfläche
      '', // Pinterest board
      '', // Thumbnail
      feld(zeile.beschreibung),
      '', // Link
      '', // Publish date
      feld(zeile.keywords.join(', ')),
    ].join(','),
  );
  // CRLF ist die Zeilenendung, die RFC 4180 und Pinterests Import erwarten.
  return [kopf, ...reihen].join('\r\n') + '\r\n';
}

/** Dateiname der Planungsdatei: `pinterest-planung-<slug>.csv`. */
export function pinterestCsvDateiname(name: string): string {
  return `pinterest-planung-${slug(name)}.csv`;
}

/** Dateiname des Archivs: `<slug>-paket.zip`. */
export function paketZipDateiname(name: string): string {
  return `${slug(name)}-paket.zip`;
}

/** Sonderzeichen raus, Umlaute ausgeschrieben, höchstens 60 Zeichen. */
function slug(name: string): string {
  const s = (name || '')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return s || 'growimo';
}
