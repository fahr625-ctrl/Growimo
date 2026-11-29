import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from '~/i18n';
import { ETSY_TAG_COUNT, ETSY_TAG_MAX_CHARS, sanitizeEtsyTags } from '~/lib/etsy-tags';
import { parseEtsyErgebnis } from '~/lib/etsy-ergebnis';

// ─────────────────────────────────────────────────────────────────────────────
// Etsy-Ergebnis (Owner-Auftrag 2026-11-26, Punkt 1 + 2)
// ─────────────────────────────────────────────────────────────────────────────
// Im Etsy-Generator stehen ausschließlich DREI Ergebnisse: Titel, vollständige
// Beschreibung und genau 13 gültige Tags — jedes einzeln kopierbar und
// bearbeitbar. Kurzbeschreibung, Fokus-/Longtail-Keywords, Facebook-/Instagram-
// Beiträge, Bildprompts und die SEO-Bewertungspanels sind nur AUSGEBLENDET
// (Body und Serverlogik unverändert).
//
// Punkt 2: Die Tags laufen clientseitig durch `sanitizeEtsyTags` — beim
// Anzeigen, beim Kopieren und beim Bearbeiten. Der Renderer zeigt damit nie
// einen Tag über 20 Zeichen, nie mehr als 13 und nie ein Duplikat.

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      return true;
    } catch {
      return false;
    }
  }
}

function CopyKnopf({ text }: { text: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const handle = useCallback(async () => {
    if (await copyToClipboard(text)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }, [text]);
  return (
    <button
      type="button"
      onClick={handle}
      data-testid="etsy-kopieren"
      className={`inline-flex flex-shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all ${
        copied ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
      }`}
    >
      {copied ? `✓ ${t.common_copied}` : `📋 ${t.common_copy}`}
    </button>
  );
}

function BearbeitenKnopf({ aktiv, onClick }: { aktiv: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid="etsy-bearbeiten"
      className={`inline-flex flex-shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all ${
        aktiv ? 'bg-blue-600 text-white hover:bg-blue-700' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
      }`}
    >
      {aktiv ? `✓ ${t.etsy_res_done}` : `✏️ ${t.etsy_res_edit}`}
    </button>
  );
}

function FeldKarte({
  label,
  hint,
  value,
  kopierText,
  zeilen,
  testId,
  onAendern,
}: {
  label: string;
  hint?: string;
  value: string;
  kopierText: string;
  zeilen: number;
  testId: string;
  onAendern: (neu: string) => void;
}) {
  const [bearbeiten, setBearbeiten] = useState(false);
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5" data-testid={testId}>
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-gray-900">{label}</h3>
        <div className="flex items-center gap-2">
          <CopyKnopf text={kopierText} />
          <BearbeitenKnopf aktiv={bearbeiten} onClick={() => setBearbeiten((b) => !b)} />
        </div>
      </div>
      {hint ? <p className="mb-2 text-xs text-gray-500">{hint}</p> : null}
      {bearbeiten ? (
        <textarea
          value={value}
          onChange={(e) => onAendern(e.target.value)}
          rows={zeilen}
          className="w-full resize-y rounded-xl border border-gray-200 px-3 py-2 text-sm leading-relaxed text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        />
      ) : (
        <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-gray-700">
          {value}
        </pre>
      )}
    </div>
  );
}

export function EtsyErgebnis({
  result,
}: {
  result: { title?: string; body?: string; metadata?: unknown };
}) {
  const { t } = useTranslation();
  const geparst = useMemo(() => parseEtsyErgebnis(result), [result]);

  const [titel, setTitel] = useState(geparst.titel);
  const [beschreibung, setBeschreibung] = useState(geparst.beschreibung);
  // Tags werden als kommagetrennte Zeile bearbeitet und bei jeder Anzeige
  // erneut durch `sanitizeEtsyTags` geführt (harte Grenze im Renderer).
  const [tagsZeile, setTagsZeile] = useState(geparst.tags.join(', '));
  const [tagsBearbeiten, setTagsBearbeiten] = useState(false);

  // Neues Ergebnis (neue Generierung / übernommene Variante) ⇒ Felder neu füllen.
  useEffect(() => {
    const frisch = parseEtsyErgebnis(result);
    setTitel(frisch.titel);
    setBeschreibung(frisch.beschreibung);
    setTagsZeile(frisch.tags.join(', '));
  }, [result]);

  const tags = useMemo(
    () =>
      sanitizeEtsyTags(
        tagsZeile
          .split(/[,;\n]/)
          .map((tag) => tag.trim())
          .filter(Boolean),
      ),
    [tagsZeile],
  );
  const tagsVollstaendig = tags.length === ETSY_TAG_COUNT;

  return (
    <div className="space-y-3" data-testid="etsy-ergebnis">
      <FeldKarte
        label={t.etsy_res_title_label}
        hint={t.etsy_res_title_hint.replace('%d', '140')}
        value={titel}
        kopierText={titel}
        zeilen={3}
        testId="etsy-feld-titel"
        onAendern={setTitel}
      />

      <FeldKarte
        label={t.etsy_res_desc_label}
        value={beschreibung}
        kopierText={beschreibung}
        zeilen={14}
        testId="etsy-feld-beschreibung"
        onAendern={setBeschreibung}
      />

      <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5" data-testid="etsy-feld-tags">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-gray-900">{t.etsy_res_tags_label}</h3>
          <div className="flex items-center gap-2">
            <CopyKnopf text={tags.join(', ')} />
            <BearbeitenKnopf aktiv={tagsBearbeiten} onClick={() => setTagsBearbeiten((b) => !b)} />
          </div>
        </div>
        <p className="mb-2 text-xs text-gray-500">
          {t.etsy_res_tags_hint
            .replace('%d', String(ETSY_TAG_MAX_CHARS))
            .replace('%c', String(ETSY_TAG_COUNT))}
        </p>
        {tagsBearbeiten ? (
          <textarea
            value={tagsZeile}
            onChange={(e) => setTagsZeile(e.target.value)}
            rows={4}
            className="w-full resize-y rounded-xl border border-gray-200 px-3 py-2 text-sm leading-relaxed text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        ) : null}
        <ul className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <li
              key={tag}
              className="rounded-full bg-orange-50 px-2.5 py-1 text-xs font-medium text-orange-800"
            >
              {tag}
            </li>
          ))}
        </ul>
        <p
          className={`mt-2 text-xs font-semibold ${
            tagsVollstaendig ? 'text-emerald-700' : 'text-amber-700'
          }`}
          data-testid="etsy-tags-zaehler"
        >
          {t.etsy_res_tags_count
            .replace('%d', String(tags.length))
            .replace('%c', String(ETSY_TAG_COUNT))}
        </p>
      </div>
    </div>
  );
}
