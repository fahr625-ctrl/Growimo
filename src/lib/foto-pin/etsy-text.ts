// ─────────────────────────────────────────────────────────────────────────────
// Foto-zu-Pin → Etsy-Texte: 13 Tags + Beschreibung (Owner-Auftrag 2026-12-24)
// ─────────────────────────────────────────────────────────────────────────────
// NUR serverseitig. EIN günstiger Textmodell-Aufruf (kein Bildmodell, keine
// Einheit) liefert zu demselben Produktnamen, aus dem auch Überschrift und
// Unterzeile entstehen:
//   · genau 13 Etsy-Tags à max. 20 Zeichen, ohne Wiederholungen — die harten
//     Grenzen setzt `sanitizeEtsyTags` (src/lib/etsy-tags.ts) durch, nicht der
//     Prompt,
//   · eine Etsy-Beschreibung mit Anlass/Geschenk und Kauf-Aufruf.
// Jeder Ausfall (kein Schlüssel, Netzfehler, Timeout, unlesbares JSON) fällt
// wie der bestehende Textaufruf in `kern.ts` auf Begriffe aus dem Produktnamen
// zurück — die Box steht NIE ohne Pin und ohne Text da.
// ─────────────────────────────────────────────────────────────────────────────

import { ETSY_TAG_COUNT, sanitizeEtsyTags } from '../etsy-tags';
import { FOTO_PIN_TEXT_MODELL } from './kern';

export interface FotoPinEtsyTexte {
  /** So viele gültige Tags wie möglich — im Normalfall genau 13. */
  tags: string[];
  beschreibung: string;
  /** true = der Textaufruf ist ausgefallen, die Texte kommen aus dem Produktnamen. */
  rueckfall: boolean;
}

/** Obergrenze der gespeicherten Beschreibung (Etsy erlaubt deutlich mehr). */
export const FOTO_PIN_ETSY_BESCHREIBUNG_MAX = 1200;

const ETSY_SYSTEM = `Du schreibst für ein kleines Handarbeits- oder Handwerksprodukt die Etsy-Listing-Texte: 13 Tags und eine Beschreibung.
Antworte AUSSCHLIESSLICH mit JSON in dieser Form: {"tags": ["...", "..."], "beschreibung": "..."}
Regeln:
- Sprache: Deutsch, mit korrekten Umlauten und ß.
- tags: GENAU 13 Einträge, jeder höchstens 20 Zeichen (inkl. Leerzeichen), klein geschrieben, keine Wiederholungen, keine Hashtags, keine Anführungszeichen, keine Nummerierung. Nenne Suchbegriffe, die eine Käuferin bei Etsy eintippen würde (Produktart, Anlass, Stil, Geschenk-Idee).
- beschreibung: 350 bis 700 Zeichen, Fließtext ohne Aufzählung. Beginne mit einem Satz, der das Produkt und den Anlass (Geschenk, Deko, Feier) nennt, und endet mit einem freundlichen Kauf-Aufruf.
- Erfinde NICHTS über Material, Herstellung, Herkunft, Maße, Preise oder Zahlen. Nur, was aus dem genannten Produktnamen ableitbar ist.
- Keine Markennamen, keine Superlative, keine Garantien. Höchstens ein Emoji am Ende.`;

/** Wörter, die im Produktnamen stehen, aber kein Suchbegriff sind. */
const STOPPWOERTER = new Set([
  'im', 'in', 'mit', 'und', 'für', 'fuer', 'der', 'die', 'das', 'ein', 'eine', 'einer', 'aus', 'auf', 'zum', 'zur', 'von', 'am', 'an', 'dem', 'den', 'oder',
]);

/**
 * Begriffe aus dem Produktnamen selbst — die einzige ehrliche Quelle, wenn das
 * Textmodell nicht antwortet: kein erfundener Suchbegriff, nur Wörter und
 * Wortpaare des Namens. Reicht das nicht für 13 Tags, bleiben es weniger —
 * lieber weniger als erfundene.
 */
export function namensTags(produktName: string): string[] {
  const name = String(produktName ?? '').replace(/\s+/g, ' ').trim();
  if (!name) return [];
  const woerter = name
    .toLowerCase()
    .split(' ')
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((w) => w.length >= 3 && !STOPPWOERTER.has(w));
  const kandidaten: string[] = [name.toLowerCase()];
  for (const w of woerter) kandidaten.push(w);
  for (let i = 0; i + 1 < woerter.length; i++) kandidaten.push(`${woerter[i]} ${woerter[i + 1]}`);
  if (woerter.length >= 2) {
    // Weitere Paare aus den Wörtern (Reihenfolge egal — Etsy-Suche ist es auch).
    for (let i = 0; i < woerter.length; i++) {
      for (let j = i + 1; j < woerter.length; j++) kandidaten.push(`${woerter[i]} ${woerter[j]}`);
    }
  }
  return sanitizeEtsyTags([], kandidaten).slice(0, ETSY_TAG_COUNT);
}

function rueckfallTexte(produktName: string): FotoPinEtsyTexte {
  const name = String(produktName ?? '').trim();
  return {
    tags: namensTags(name),
    beschreibung: name
      ? `${name} – ein Geschenk für jeden Anlass. Jetzt im Etsy-Shop entdecken.`
      : '',
    rueckfall: true,
  };
}

/** Warum der Textaufruf ausgefallen ist — in die Serverlogs, ohne Geheimnisse. */
function meldeEtsyAusfall(grund: string, detail?: unknown): void {
  const zusatz =
    typeof detail === 'string'
      ? detail.replace(/\s+/g, ' ').slice(0, 240)
      : detail === undefined
        ? ''
        : String(detail);
  console.warn(
    `[foto-pin] Etsy-Textaufruf fehlgeschlagen (${grund}) — Rückfall auf Produktname`,
    zusatz,
  );
}

function saeubereBeschreibung(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : '';
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
    .slice(0, FOTO_PIN_ETSY_BESCHREIBUNG_MAX);
}

/**
 * 13 Etsy-Tags + Beschreibung zu einem Produktnamen. Ein Aufruf, ein Rückfall:
 * jeder Fehler liefert die Texte aus dem Produktnamen (nie leer, nie erfunden).
 */
export async function erzeugeEtsyTexte(produktName: string): Promise<FotoPinEtsyTexte> {
  const rueckfall = rueckfallTexte(produktName);
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    meldeEtsyAusfall('kein_api_key');
    return rueckfall;
  }
  if (!produktName) {
    meldeEtsyAusfall('kein_produktname');
    return rueckfall;
  }

  try {
    const antwort = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: FOTO_PIN_TEXT_MODELL,
        temperature: 0.5,
        max_tokens: 600,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: ETSY_SYSTEM },
          { role: 'user', content: `Produktname: ${produktName}` },
        ],
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!antwort.ok) {
      let koerper = '';
      try {
        koerper = await antwort.text();
      } catch {
        /* Körper nicht lesbar — der Status genügt */
      }
      meldeEtsyAusfall(`http_${String(antwort.status)}`, koerper);
      return rueckfall;
    }
    const daten = (await antwort.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const roh = daten.choices?.[0]?.message?.content;
    if (typeof roh !== 'string' || !roh.trim()) {
      meldeEtsyAusfall('leere_antwort');
      return rueckfall;
    }
    let geparst: { tags?: unknown; beschreibung?: unknown };
    try {
      geparst = JSON.parse(roh) as { tags?: unknown; beschreibung?: unknown };
    } catch {
      meldeEtsyAusfall('json_unlesbar', roh);
      return rueckfall;
    }
    const rohTags = Array.isArray(geparst.tags)
      ? geparst.tags.filter((x): x is string => typeof x === 'string')
      : [];
    // Harte Grenzen: 13 × 20 Zeichen, keine Wiederholungen — durchgesetzt hier.
    const tags = sanitizeEtsyTags(rohTags, rueckfall.tags);
    const beschreibung = saeubereBeschreibung(geparst.beschreibung);
    if (tags.length === 0 && !beschreibung) {
      meldeEtsyAusfall('leeres_ergebnis', roh);
      return rueckfall;
    }
    const beschreibungOk = beschreibung.length >= 40;
    return {
      tags: tags.length > 0 ? tags : rueckfall.tags,
      beschreibung: beschreibungOk ? beschreibung : rueckfall.beschreibung,
      rueckfall: tags.length < ETSY_TAG_COUNT || !beschreibungOk,
    };
  } catch (err) {
    const fehler = err as { name?: string; message?: string };
    meldeEtsyAusfall(
      fehler?.name === 'TimeoutError' ? 'timeout' : 'aufruf',
      fehler?.message ?? err,
    );
    return rueckfall;
  }
}
