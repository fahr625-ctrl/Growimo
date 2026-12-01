// ─────────────────────────────────────────────────────────────────────────────
// Phase 2 — Kampagne: fünf Pin-Entwürfe aus EINEM Foto
// ─────────────────────────────────────────────────────────────────────────────
// Fünf Designs × fünf Botschaften. Beides wird AUSSCHLIESSLICH aus den
// Nutzerangaben gebildet (Produkt, Zielgruppe, Kernbotschaft) — es gibt keine
// KI im Spiel und es wird nichts erfunden: keine Größen, Formate, Materialien,
// keine Versprechen. Neutrale Verbindungswörter („Für", „Gedacht für") sind
// Sprache, keine Behauptung über das Produkt.
//
// 2026-11-30 (§4): Die Kampagne nutzt die fünf vorhandenen DESIGNS (Editorial,
// Galerie, Atelier, Signal, Kontrast) und fünf kurze, verschiedene Botschaften
// (Anlass · Nutzen · Detail/Material · Geschenk · Stil) statt fünfmal derselben
// langen Zeile auf fünf alten Layouts.
//
// Jeder Entwurf ist im UI einzeln bearbeitbar (Overlay-Text, Position, Farbe,
// Titel, Beschreibung) — die hier erzeugten Werte sind der Startpunkt.
// ─────────────────────────────────────────────────────────────────────────────

import {
  designDefaults,
  isPinLayoutId,
  layoutCrop,
  normalizeCrop,
  PIN_DESIGN_IDS,
  safeHexColor,
  type PinAlign,
  type PinCrop,
  type PinLayoutId,
} from './pin-render';
import { isPinFontId, type PinFontId } from './pin-fonts';

/** Pinterest-Grenzen (belegt 2026-11-11): Titel 100, Beschreibung 800. */
export const PIN_TITLE_MAX = 100;
export const PIN_DESCRIPTION_MAX = 800;
export const PIN_HEADLINE_MAX = 90;
export const PIN_SUBLINE_MAX = 120;

/** Relevante Keywords je Pin (Modul 2, 2026-12-01): höchstens 8, je ≤ 40 Zeichen. */
export const PIN_KEYWORDS_MAX = 8;
export const PIN_KEYWORD_MAX = 40;

/** Rohliste → geprüfte Keyword-Liste (ohne Duplikate, ohne Erfindung). */
function keywordList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const kw = clean(item).slice(0, PIN_KEYWORD_MAX).trim();
    if (!kw) continue;
    const key = kw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(kw);
    if (out.length >= PIN_KEYWORDS_MAX) break;
  }
  return out;
}

export interface PinDraft {
  /** Stabile Kennung ('pin-1' … 'pin-5'). */
  id: string;
  layout: PinLayoutId;
  /** Overlay-Haupttext. */
  headline: string;
  /** Overlay-Untertext (darf leer sein). */
  subline: string;
  /** Textfarbe des Overlays (Hex). */
  textColor: string;
  /** Ausrichtung des Overlays. */
  align: PinAlign;
  /** Vertikale Verschiebung (−0.35 … 0.35 der Pin-Höhe). */
  offsetY: number;
  /**
   * Schriftwahl des Nutzers (2026-11-23): `''`/fehlt = Schriftpaar des Designs.
   * Ändert nur die Zeichnung — kein KI-Aufruf, keine Einheit.
   */
  fontId?: PinFontId | null;
  /** Flächenfarbe (Hex) — leer = Markenfarbe, sonst Farbe des Designs. */
  panelColor?: string | null;
  /** Akzentfarbe (Hex) — leer = Markenfarbe, sonst Farbe des Designs. */
  accentColor?: string | null;
  /** Pinterest-Titel (≤ 100 Zeichen). */
  title: string;
  /** Pinterest-Beschreibung (≤ 800 Zeichen). */
  description: string;
  /**
   * Relevante Keywords (Modul 2, 2026-12-01): höchstens 8, je ≤ 40 Zeichen.
   * Fehlt/leer = keine Keywords (Alt-Entwürfe bleiben unverändert).
   */
  keywords?: string[];
  /**
   * Eigener Bildausschnitt (2026-11-17). `null`/fehlt = der Zuschnitt des
   * Layouts (`PIN_LAYOUT_CROPS`) gilt. So sind die fünf Pins von sich aus
   * verschieden, und der Nutzer kann je Pin nachjustieren.
   */
  crop?: PinCrop | null;
}

export interface PinSource {
  product: string;
  audience: string;
  message: string;
}

export function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

/** Wörter, die am Ende nichts mehr aussagen — nach dem Kürzen entfernen. */
const DANGLING = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'einen', 'einem',
  'und', 'oder', 'aber', 'für', 'mit', 'ohne', 'in', 'im', 'am', 'an', 'auf', 'aus',
  'bei', 'zu', 'zum', 'zur', 'von', 'vom', 'ist', 'sind', 'wird', 'werden', 'sich',
  'the', 'a', 'an', 'and', 'or', 'for', 'with', 'of', 'to', 'in', 'on', 'at', 'is',
]);

/** Hängende Füllwörter/Satzzeichen am Ende entfernen. */
function trimDangling(text: string): string {
  let parts = clean(text).replace(/[,;:\-–—]+$/, '').split(' ').filter(Boolean);
  while (parts.length > 1) {
    const last = parts[parts.length - 1].toLowerCase().replace(/[,;:]+$/, '');
    if (DANGLING.has(last)) parts = parts.slice(0, -1);
    else break;
  }
  return parts.join(' ').replace(/[,;:\-–—]+$/, '');
}

/** Auf `max` Zeichen kürzen — an Wortgrenzen, ohne hängende Füllwörter. */
export function clip(text: string, max: number): string {
  const v = clean(text);
  if (v.length <= max) return trimDangling(v);
  const cut = v.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  // Kein brauchbarer Schnittpunkt ⇒ das (lange) Wort bleibt ganz.
  const base = lastSpace > 0 ? cut.slice(0, lastSpace) : cut;
  return trimDangling(base);
}

/** Satzende garantieren (vermeidet „….." wenn der Nutzer schon punktet). */
export function sentence(text: string): string {
  const v = clean(text);
  if (!v) return '';
  return /[.!?]$/.test(v) ? v : `${v}.`;
}

// ── Vollständige Gedanken statt Zeichenfenster (2026-11-15) ──────────────────
// Owner-Befund: „Für Menschen mit kleinem Bad, die klare Typografie" stand als
// Pin-Überschrift — die Zielgruppenbeschreibung UND ein halber Satz. Ursache war
// ein Zeichenfenster (`clip`), das mitten im Gedanken schneidet. Deshalb gibt es
// für Pin-Texte jetzt zwei Bausteine, die nur an SINNGRENZEN schneiden:
//   • `clauseClip`   — ganze Teilstücke (Komma/Semikolon/Gedankenstrich),
//   • `sentenceClip` — ganze Sätze, immer mit Satzzeichen abgeschlossen.
// Reicht schon das erste Teilstück nicht, wird es TROTZDEM ganz genommen: ein
// langer vollständiger Gedanke ist besser als ein kurzer halber. Der Renderer
// bricht um und verkleinert, statt zu kürzen.

/** Grenzen zwischen Teilstücken eines Satzes. */
const CLAUSE_SEP = /\s*[,;:–—]\s*/;

/** Zerlegt in Teilstücke an Komma, Semikolon, Doppelpunkt, Gedankenstrich. */
function splitClauses(text: string): string[] {
  return clean(text)
    .split(CLAUSE_SEP)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Der längste Anfang aus VOLLSTÄNDIGEN Teilstücken, der in `max` Zeichen passt.
 * Nie ein halbes Teilstück — notfalls das erste Teilstück ganz.
 */
export function clauseClip(text: string, max: number): string {
  const v = clean(text);
  if (!v) return '';
  if (v.length <= max) return trimDangling(v);
  const parts = splitClauses(v);
  let out = '';
  for (const part of parts) {
    const candidate = out ? `${out}, ${part}` : part;
    if (candidate.length > max) break;
    out = candidate;
  }
  return out || parts[0] || trimDangling(v);
}

/**
 * Ganze Sätze, die in `max` Zeichen passen — immer mit Satzzeichen am Ende.
 * `keepPeriod: false` für Überschriften (dort steht kein Schlusspunkt).
 * Passt kein ganzer Satz, bleibt der erste Satz vollständig stehen.
 */
export function sentenceClip(text: string, max: number, keepPeriod = true): string {
  const v = clean(text);
  if (!v) return '';
  const full = /[.!?]$/.test(v) ? v : `${v}.`;
  const take = (s: string) => (keepPeriod ? s : s.replace(/[.!?]+$/, ''));
  if (full.length <= max) return take(full);
  const sentences = full.match(/[^.!?]+[.!?]+/g)?.map((s) => s.trim()).filter(Boolean) ?? [full];
  let out = '';
  for (const s of sentences) {
    const candidate = out ? `${out} ${s}` : s;
    if (candidate.length > max) break;
    out = candidate;
  }
  return take(out || sentences[0]);
}

// ── Fünf Blickwinkel, fünf kurze Botschaften (2026-11-30, §4) ────────────────
// BEFUND bis 30.11.: Die Kampagne zeigte fünfmal denselben langen Text (Produkt-
// zeile oder Kernbotschaft, mehrfach identisch) auf fünf ALTEN Layouts. Der
// Owner will fünf KURZE, verschiedene Botschaften und die fünf vorhandenen
// Designs.
//
// Regel seither: jede Botschaft ist ein zusammenhängendes Stück NUTZERTEXT
// (kein Zeichenfenster, keine Umformulierung) — höchstens 5 Wörter in der
// Überschrift, höchstens 8 in der Unterzeile. Welches Stück ein Entwurf nimmt,
// entscheidet sein Blickwinkel (Anlass · Nutzen · Detail/Material · Geschenk ·
// Stil). Fehlt ein Blickwinkel im Nutzertext, nimmt der Entwurf das nächste noch
// freie Stück — er behauptet NIE ein Geschenk, ein Material oder einen Anlass,
// den der Nutzer nicht genannt hat.
// Keine Formulierung steht in zwei Entwürfen: ein Stück, das einen bereits
// verwendeten Text ganz oder teilweise enthält, ist gesperrt.

/** Blickwinkel der fünf Entwürfe — Reihenfolge = Reihenfolge der Entwürfe. */
export type PinDraftAngle = 'anlass' | 'nutzen' | 'detail' | 'geschenk' | 'stil';

const DRAFT_ANGLES: PinDraftAngle[] = ['anlass', 'nutzen', 'detail', 'geschenk', 'stil'];

/** Höchstlängen der Kampagnen-Botschaften (Owner-Vorgabe 2026-11-30). */
export const PIN_HEADLINE_MAX_WORDS = 5;
export const PIN_SUBLINE_MAX_WORDS = 8;

/**
 * Wortlisten der Blickwinkel. Sie dienen AUSSCHLIESSLICH der Auswahl aus dem
 * Nutzertext — kein Wort daraus wird je gesetzt.
 */
const ANGLE_WORDS: Record<PinDraftAngle, string[]> = {
  anlass: [
    'anlass', 'abend', 'morgen', 'nacht', 'weihnacht', 'advent', 'ostern', 'geburtstag',
    'hochzeit', 'fest', 'feier', 'frühling', 'sommer', 'herbst', 'winter', 'jahreszeit',
    'saison', 'halloween', 'valentin', 'muttertag', 'einzug', 'umzug', 'dunkel', 'spät',
    'occasion', 'evening', 'morning', 'night', 'christmas', 'birthday', 'wedding',
    'holiday', 'season', 'spring', 'summer', 'autumn', 'fall', 'winter',
  ],
  nutzen: [
    'licht', 'wärme', 'warm', 'gemütlich', 'ruhe', 'entspann', 'duft', 'freude', 'lächeln',
    'spaß', 'spass', 'wohlfühl', 'geborgen', 'stimmung', 'atmo', 'lebendig', 'wohlig',
    'light', 'warm', 'cosy', 'cozy', 'calm', 'relax', 'scent', 'joy', 'smile', 'mood',
    'comfort', 'glow', 'zimt', 'orange', 'vanille', 'lavendel', 'rose', 'duftnote',
  ],
  detail: [
    'sojawachs', 'wachs', 'glas', 'holz', 'keramik', 'baumwolle', 'leinen', 'papier',
    'metall', 'gold', 'silber', 'handgegossen', 'handgemacht', 'gedruckt', 'typografie',
    'schwarz', 'weiß', 'weiss', 'natur', 'material', 'deckel', 'docht', 'etikett',
    'wax', 'glass', 'wood', 'ceramic', 'cotton', 'linen', 'paper', 'metal', 'handmade',
    'printed', 'typography',
  ],
  geschenk: ['geschenk', 'schenk', 'mitbringsel', 'überraschung', 'gift', 'present', 'giveaway'],
  stil: [
    'stil', 'design', 'minimalistisch', 'skandinavisch', 'modern', 'klassisch', 'vintage',
    'schlicht', 'elegant', 'reduziert', 'edel', 'schön', 'style', 'minimal',
    'scandinavian', 'classic',
  ],
};

/**
 * Wörter, mit denen ein Teilstück NICHT beginnen oder enden darf: ein Fragment
 * „aus Sojawachs" oder „wenn es draußen" ist kein Satz und keine Botschaft.
 */
const STOP_WORDS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'einen', 'einem', 'eines',
  'und', 'oder', 'aber', 'sondern', 'sowie', 'für', 'mit', 'ohne', 'aus', 'in', 'im', 'am',
  'an', 'auf', 'bei', 'zu', 'zum', 'zur', 'von', 'vom', 'über', 'unter', 'vor', 'nach',
  'seit', 'bis', 'gegen', 'um', 'ist', 'sind', 'war', 'waren', 'wird', 'werden', 'wurde',
  'wurden', 'hat', 'haben', 'hatte', 'hatten', 'kann', 'können', 'soll', 'sollen', 'muss',
  'müssen', 'darf', 'dürfen', 'mag', 'mögen', 'es', 'sich', 'sie', 'er', 'wir', 'ich', 'du',
  'ihr', 'man', 'dieser', 'diese', 'dieses', 'dass', 'wenn', 'weil', 'damit', 'als', 'auch',
  'sehr', 'mehr', 'noch', 'nur', 'schon', 'so', 'wie', 'the', 'a', 'an', 'and', 'or', 'for',
  'with', 'of', 'to', 'on', 'at', 'is', 'are', 'was', 'were', 'be', 'it', 'this', 'that',
  'your', 'you',
]);

interface DraftSpan {
  text: string;
  words: number;
  source: 'product' | 'message' | 'audience';
  /** Das Stück endet am Ende seines Teilstücks (dort darf auch ein Verb stehen). */
  endsClause: boolean;
}

/** Normalform für den Wiederholungs-Vergleich (Kleinschreibung, ohne Satzzeichen). */
function normWords(text: string): string {
  return clean(text).toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

/** Wie viele Wörter enthält der Text? */
function countWords(text: string): number {
  return clean(text).split(' ').filter(Boolean).length;
}

/** Erster Buchstabe groß — reine Rechtschreibung, kein neuer Inhalt. */
function capitalize(text: string): string {
  const v = clean(text);
  return v ? v.charAt(0).toUpperCase() + v.slice(1) : v;
}

/** Teilstücke eines Textes: getrennt an Komma, Semikolon, Doppelpunkt, Satzende, Strich. */
function clauseList(text: string): string[] {
  return clean(text)
    .split(/[,;:–—.!?]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Einleitungen, die einen Nebensatz beginnen — nur GANZ (bis zum Teilstück-Ende). */
const CLAUSE_OPENERS = new Set(['wenn', 'weil', 'damit', 'dass', 'als', 'ob', 'sobald', 'während']);

/**
 * Wörter, mit denen eine ÜBERSCHRIFT nicht beginnen darf (Artikel, Pronomen,
 * Präpositionen, Hilfsverben, Konjunktionen). Adverbien wie „Auch" sind erlaubt —
 * „Auch ein schönes Geschenk" ist eine Aussage.
 */
const HEADLINE_STOP_START = new Set([
  ...STOP_WORDS,
  'auch', 'nur', 'sehr', 'mehr', 'noch', 'schon', 'so', 'wie',
]);

/** Präpositionen: sie beginnen im Deutschen einen neuen Satzteil. */
const PREPOSITIONS = new Set([
  'aus', 'für', 'mit', 'ohne', 'im', 'in', 'am', 'an', 'auf', 'von', 'vom', 'bei', 'zu', 'zum',
  'zur', 'über', 'unter', 'vor', 'nach', 'seit', 'zwischen', 'gegen', 'um', 'durch', 'trotz',
  'with', 'for', 'from', 'of', 'in', 'on', 'at', 'by', 'about',
]);

/**
 * Alle brauchbaren Teilstücke der Nutzerangaben. Ein Teilstück ist ein GANZES
 * Satzstück oder eine Folge ganzer Satzstücke — geschnitten wird nur an
 * Präpositionen („Handgegossene Duftkerze | aus Sojawachs | im Glas"), nie
 * mitten in einer Wortgruppe. Deshalb entstehen keine halben Sätze wie
 * „Auch ein schönes". Zusätzlich gilt: höchstens `PIN_SUBLINE_MAX_WORDS`
 * Wörter, kein Füllwort am Ende, ein Nebensatz-Einleiter nur als GANZES
 * Teilstück, keine doppelten Stücke.
 * Reihenfolge: Kernbotschaft, Produkt, Zielgruppe — die Kernbotschaft trägt die
 * Aussage.
 */
function buildSpans(source: PinSource): DraftSpan[] {
  const order: { src: DraftSpan['source']; text: string }[] = [
    { src: 'message', text: clean(source.message) },
    { src: 'product', text: clean(source.product) },
    { src: 'audience', text: clean(source.audience) },
  ];
  const seen = new Set<string>();
  const out: DraftSpan[] = [];
  const push = (words: string[], src: DraftSpan['source'], endsClause: boolean) => {
    if (words.length === 0 || words.length > PIN_SUBLINE_MAX_WORDS) return;
    const first = normWords(words[0]);
    const last = normWords(words[words.length - 1]);
    if (!first || !last) return;
    if (!endsClause && STOP_WORDS.has(last)) return;
    if (CLAUSE_OPENERS.has(first) && !endsClause) return;
    const text = words.join(' ');
    const key = normWords(text);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ text, words: words.length, source: src, endsClause });
  };

  for (const { src, text } of order) {
    // Die Zielgruppen-Angabe ist EIN Satz: „Menschen, die gemütliche Abende
    // lieben" zerfällt am Komma sonst in „Menschen" + „die gemütliche Abende
    // lieben" — und daraus wurde früher „Für die gemütliche Abende lieben".
    const clauses = src === 'audience' ? [clean(text).replace(/[,;:]+/g, '')] : clauseList(text);
    for (const clause of clauses) {
      const words = clause.split(' ').filter(Boolean);
      // Satzstück-Grenzen: Anfang, jede Präposition, Ende.
      const cuts: number[] = [0];
      for (let i = 1; i < words.length; i++) {
        if (PREPOSITIONS.has(normWords(words[i]))) cuts.push(i);
      }
      cuts.push(words.length);
      // Ganzes Teilstück.
      push(words, src, true);
      // Einzelne Inhaltswörter — die schwächste Stufe, damit ein Entwurf nie
      // ohne Unterzeile dasteht (Füllwörter bleiben draußen).
      for (const word of words) {
        if (!STOP_WORDS.has(normWords(word))) push([word], src, false);
      }
      // Anfang aus ganzen Satzstücken …
      for (let c = 1; c < cuts.length - 1; c++) push(words.slice(0, cuts[c]), src, false);
      // … und Ende aus ganzen Satzstücken.
      for (let c = 1; c < cuts.length - 1; c++) push(words.slice(cuts[c]), src, true);
    }
  }
  return out;
}

/** Enthält ein bereits verwendeter Text diesen Text ganz oder umgekehrt? */
function repeats(text: string, used: string[]): boolean {
  const c = normWords(text);
  if (!c) return true;
  return used.some((u) => u === c || u.includes(c) || c.includes(u));
}

/** Wie viele Wörter des Stücks gehören zu diesem Blickwinkel? */
function angleHits(text: string, angle: PinDraftAngle): number {
  let hits = 0;
  for (const token of normWords(text).split(' ').filter(Boolean)) {
    if (ANGLE_WORDS[angle].some((term) => token.includes(term))) hits++;
  }
  return hits;
}

/**
 * Das beste noch freie Teilstück für einen Blickwinkel. Reihenfolge der
 * Entscheidung: die meisten Wörter des eigenen Blickwinkels, dann ein
 * GROSSGESCHRIEBENER Anfang (so beginnt im Nutzertext ein Satz), dann ein
 * Stück, das an einem Satzende endet, dann die Nähe zu drei Wörtern — kurz
 * genug für die Textfläche, lang genug für eine Aussage.
 * Für Überschriften wird eine führende Präposition abgeschnitten
 * („für lange Herbstabende" → „lange Herbstabende"); eine Überschrift beginnt
 * nie mit einem Füllwort.
 */
function pickSpan(
  spans: DraftSpan[],
  angle: PinDraftAngle,
  used: string[],
  maxWords: number,
  opts: { headline?: boolean; target?: number } = {},
): DraftSpan | null {
  const target = opts.target ?? 3;
  let best: {
    span: DraftSpan;
    text: string;
    words: number;
    hits: number;
    multi: number;
    cap: number;
    complete: number;
    dist: number;
  } | null = null;
  for (const span of spans) {
    let text = span.text;
    if (opts.headline) {
      const parts = text.split(' ');
      if (HEADLINE_STOP_START.has(normWords(parts[0] ?? ''))) {
        if (parts.length < 2) continue;
        text = parts.slice(1).join(' ');
      }
    }
    const words = countWords(text);
    if (words > maxWords || words < 1) continue;
    if (repeats(text, used)) continue;
    const hits = angleHits(text, angle);
    // Ein Einzelwort („Geschenk") ist die schwächste Fassung: es verliert gegen
    // jede Wortgruppe mit gleich vielen Treffern.
    const multi = words >= 2 ? 1 : 0;
    const cap = /^[A-ZÄÖÜ]/.test(text) ? 1 : 0;
    const complete = span.endsClause ? 1 : 0;
    const dist = Math.abs(words - target);
    const better =
      !best ||
      hits > best.hits ||
      (hits === best.hits &&
        (multi > best.multi ||
          (multi === best.multi &&
            (cap > best.cap ||
              (cap === best.cap &&
                (complete > best.complete ||
                  (complete === best.complete &&
                    (dist < best.dist || (dist === best.dist && words < best.words)))))))));
    if (better) best = { span, text, words, hits, multi, cap, complete, dist };
  }
  if (!best) return null;
  return { ...best.span, text: best.text, words: best.words };
}

/**
 * Fünf Entwürfe aus EINEM Foto: die fünf vorhandenen Designs (Editorial,
 * Galerie, Atelier, Signal, Kontrast) und fünf verschiedene kurze Botschaften
 * (Anlass · Nutzen · Detail/Material · Geschenk · Stil). Grundlage sind
 * ausschließlich die Nutzerangaben — es wird nichts erfunden und nichts
 * umformuliert.
 */
export function buildPinDrafts(source: PinSource): PinDraft[] {
  const P = clean(source.product);
  const A = clean(source.audience);
  const M = clean(source.message);
  const spans = buildSpans(source);
  const used: string[] = [];

  // Rückfall, wenn ein Blickwinkel im Nutzertext nicht vorkommt: das Produkt
  // ist die Aussage, die immer da ist.
  const fallbacks = [clauseClip(P, 44), clauseClip(M, 44), clauseClip(M, 44)].filter(Boolean);
  const audienceLine = A ? clauseClip(A, 60) : '';

  // ZWEI Durchgänge: erst alle fünf Überschriften, dann alle fünf Unterzeilen.
  // So bekommt jeder Blickwinkel seine beste Aussage, statt dass der erste
  // Entwurf dem zweiten den Text wegnimmt.
  const headlines = DRAFT_ANGLES.map((angle) => {
    const span = pickSpan(spans, angle, used, PIN_HEADLINE_MAX_WORDS, { headline: true });
    const text =
      span?.text ?? fallbacks.find((candidate) => !repeats(candidate, used)) ?? clauseClip(P, 44) ?? P;
    const headline = capitalize(text);
    if (headline) used.push(normWords(headline));
    return headline;
  });

  const sublines = DRAFT_ANGLES.map((angle) => {
    const span = pickSpan(spans, angle, used, PIN_SUBLINE_MAX_WORDS, { target: 5 });
    // Ein Stück aus der Zielgruppen-Angabe bekommt das neutrale „Für" davor —
    // Sprache, keine Behauptung über das Produkt.
    let text = span ? (span.source === 'audience' ? `Für ${span.text}` : span.text) : '';
    // Letzte Stufe: ein einzelnes Inhaltswort, das noch in keinem Entwurf
    // steht. Eine leere Unterzeile wäre ein stiller Abbruch.
    if (!text) {
      const single = spans.find(
        (candidate) => candidate.words === 1 && !repeats(candidate.text, used),
      );
      if (single) text = single.text;
    }
    if (!text && audienceLine) {
      const candidate = `Für ${audienceLine}`;
      if (!repeats(candidate, used) && countWords(candidate) <= PIN_SUBLINE_MAX_WORDS) text = candidate;
    }
    const subline = capitalize(text);
    if (subline) used.push(normWords(subline));
    return subline;
  });

  const titleFor = (headline: string): string => {
    const h = normWords(headline);
    const p = normWords(clauseClip(P, 50));
    const sameProduct = h && p && (p.includes(h) || h.includes(p.slice(0, Math.min(14, p.length))));
    return clauseClip(sameProduct ? headline : [headline, clauseClip(P, 50)].filter(Boolean).join(' – '), PIN_TITLE_MAX);
  };

  const descriptionFor = (subline: string): string =>
    clip(
      [sentence(P), subline ? sentence(subline) : '', sentence(M), A ? `Für ${sentence(A)}` : '']
        .filter(Boolean)
        .join(' '),
      PIN_DESCRIPTION_MAX,
    );

  return DRAFT_ANGLES.map((_angle, index) => {
    const layout = PIN_DESIGN_IDS[index] ?? 'editorial-serif';
    const design = designDefaults(layout);
    const headline = headlines[index] ?? clauseClip(P, 44) ?? '';
    const subline = sublines[index] ?? '';
    return {
      id: `pin-${index + 1}`,
      layout,
      headline,
      subline,
      // Farben und Ausrichtung kommen vom Design — so sieht der Entwurf aus wie
      // dasselbe Design im Einzelbild.
      textColor: design.textColor,
      align: design.align,
      offsetY: 0,
      title: titleFor(headline),
      description: descriptionFor(subline),
    };
  });
}

function clampOffset(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-0.35, Math.min(0.35, Math.round(n * 100) / 100));
}

export function sanitizePinDrafts(input: unknown, source?: PinSource): PinDraft[] {
  if (!Array.isArray(input)) return [];
  const fallback = source ? buildPinDrafts(source) : [];
  const out: PinDraft[] = [];
  for (let i = 0; i < input.length && i < 5; i++) {
    const raw = (input[i] ?? {}) as Partial<PinDraft>;
    const base = fallback[i];
    const layout: PinLayoutId = isPinLayoutId(raw.layout)
      ? raw.layout
      : (base?.layout ?? 'bottom-left');
    const align: PinAlign =
      raw.align === 'center'
        ? 'center'
        : raw.align === 'right'
          ? 'right'
          : raw.align === 'left'
            ? 'left'
            : (base?.align ?? 'left');
    out.push({
      id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 24) : `pin-${i + 1}`,
      layout,
      headline: clip(typeof raw.headline === 'string' ? raw.headline : (base?.headline ?? ''), PIN_HEADLINE_MAX),
      subline: clip(typeof raw.subline === 'string' ? raw.subline : (base?.subline ?? ''), PIN_SUBLINE_MAX),
      textColor: safeHexColor(typeof raw.textColor === 'string' ? raw.textColor : null, '#ffffff'),
      align,
      offsetY: clampOffset(raw.offsetY),
      // Schriftwahl und Farben (2026-11-23): nur geprüfte Werte, nichts geraten.
      // Unbekannte Schrift ⇒ keine Wahl ⇒ das Schriftpaar des Designs gilt.
      fontId: isPinFontId(raw.fontId) ? raw.fontId : null,
      panelColor: safeHexColor(typeof raw.panelColor === 'string' ? raw.panelColor : null, '') || null,
      accentColor: safeHexColor(typeof raw.accentColor === 'string' ? raw.accentColor : null, '') || null,
      title: clip(typeof raw.title === 'string' ? raw.title : (base?.title ?? ''), PIN_TITLE_MAX),
      description: clip(
        typeof raw.description === 'string' ? raw.description : (base?.description ?? ''),
        PIN_DESCRIPTION_MAX,
      ),
      // Zuschnitt: nur prüfen, nie erfinden. Fehlt/ungültig ⇒ null ⇒ der
      // Zuschnitt des (ggf. neu gewählten) Layouts gilt.
      crop: raw.crop ? normalizeCrop(raw.crop, layoutCrop(layout)) : null,
      // Keywords (Modul 2): nur geprüfte Zeichenketten, keine Erfindung.
      keywords: keywordList(raw.keywords),
    });
  }
  return out;
}
