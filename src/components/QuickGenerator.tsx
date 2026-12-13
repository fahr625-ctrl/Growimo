import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useUser } from '@clerk/clerk-react';
import { generateContentServer, getPerformanceOverviewServer, getPreferencesServer } from '~/ai/server';
import type { ContentResult, ContentType, ImproveOutcome, VariantAsset } from '~/ai/types';
import { buildBriefContext } from '~/ai/strategy-brief/questions';
import { hasBriefAnswers } from '~/ai/strategy-brief';
import { buildPerformanceContext } from '~/ai/performance/context';
import { buildLearningContext } from '~/ai/learning/context';
import { StrategyBrief } from '~/components/StrategyBrief';
import { ProtectedRoute } from '~/components/ProtectedRoute';
import BrandBadge from '~/components/BrandBadge';
import { ScoreCard } from '~/components/ScoreCard';
import { tempAssetId } from '~/components/AssetFeedback';
import { VariantPicker } from '~/components/VariantPicker';
import { PinImageFromText } from '~/components/PinImageFromText';
import { EtsyErgebnis } from '~/components/EtsyErgebnis';
import { showAbVariantsFor } from '~/lib/ui-neuausrichtung';
import { useTranslation } from '~/i18n';
import { saveProject, updateChannel } from '~/store/projects';
import { getBrandContext } from '~/store/brand';
import { resolveInitialIdea } from '~/lib/idea-priority';
import { PIN_RESULT_KEY, loadPinState, pinFingerprint } from '~/lib/pin-image-state';
// K3 (Owner-Entscheid 2026-10-18): Auto-Save nach erfolgreicher Einzel-Generierung.
import {
  quickProjectTitle,
  shouldAutoSaveQuick,
  type QuickAutoSaveStatus,
} from '~/lib/quick-autosave';
import { contentTypeLabel } from '~/lib/content-types';
import BrandProfileToggle from '~/components/BrandProfileToggle';
import { canGenerate, getGenerationLimit, recordGeneration } from '~/store/subscriptions';
// Owner-Regel 2026-11-23: Kostenanzeige an jedem bezahlten Knopf (gilt für
// Pinterest UND Etsy — beide laufen über diese Seite).
import { CostHintView, useCostState } from '~/components/CostHint';
import { trackEvent } from '~/store/analytics';
import { analyticsChannelForContentType } from '~/lib/analytics';
import { trackAnalytics } from '~/lib/analytics-client';
import { classifyGenerationError } from '~/lib/analytics-error';
import { track } from '~/lib/tracking-client';
import { TONES, toneLabel } from '~/lib/tones';

const DEFAULT_TONE_KEY = 'growimo_default_tone';

// ── §1 Etsy-Vereinfachung (Owner-Auftrag 2026-11-30) ─────────────────────────
// Im Etsy-Ablauf sind der Strategie-Brief-Block vor dem Generieren-Button und
// der Button „🚀 Strategie öffnen" im Ergebnis-Kopf nur AUSGEBLENDET — der Code
// bleibt vollständig erhalten. Zum Zurückholen: diese eine Konstante auf true
// setzen. Pinterest und TikTok sind nicht betroffen.
const ETSY_STRATEGIE_BLOECKE_ANZEIGEN = false;

// ── §2 Pinterest-Vereinfachung (Owner-Auftrag 2026-11-30) ────────────────────
// Im Pinterest-Ablauf zeigt die Hauptansicht nach dem Lauf nur die SEO-Texte
// (Titel, Beschreibung, Keywords) und danach EINE Wahl: einzelnes Pin-Bild
// (bestehender Weg PinImageFromText) oder Kampagne (bestehende Seite
// /app/kampagne). Score-Karte, A/B-Varianten und Verbesserungsschleife sind
// hier nur AUSGEBLENDET — der Code bleibt vollständig erhalten. Zum
// Zurückholen: diese eine Konstante auf false setzen.
const PINTEREST_VEREINFACHT = true;

/**
 * Erkennt einen Netzwerk-Abbruch (Browser-TypeError, z. B. „Failed to fetch").
 * Solche Fehler heissen je Browser anders (Chrome/Safari/Firefox/Edge) — deshalb
 * wird auf die Meldung geprueft, nicht auf den Typ allein.
 */
export function isNetworkAbortError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /failed to fetch|fetch failed|network ?error|network request failed|load failed|network connection was lost|err_internet|err_network|typeerror: fetch/i.test(
    message,
  );
}

// ── Lauf-Schlüssel für „erst speichern, dann buchen" (Owner 2026-11-14) ──────
// Der Schlüssel identifiziert EINEN Auftrag und muss den Reload überleben:
// er liegt deshalb im localStorage, zusammen mit Idee + Tonalität, für die er
// gilt. Bricht die Verbindung ab, bleibt er liegen → „Erneut versuchen" trifft
// denselben Auftrag (kein Duplikat, keine zweite Einheit). Kommt das Ergebnis
// an, wird er gelöscht → der nächste Klick ist bewusst ein NEUER Auftrag.
const RUN_KEY_STORAGE = 'growimo_etsy_run_key';

// Fix 2026-11-29 (Punkt 3): Das bezahlte Etsy-Listing muss einen Reload
// überleben — sonst ist „Mockup erstellen" danach still gesperrt, obwohl das
// Listing in der Bibliothek liegt. Gespeichert wird nur ein Listing zusammen mit
// SEINER Produktidee; zurückgeholt wird es nur, wenn die Idee noch dieselbe ist.
const ETSY_RESULT_STORAGE = 'growimo_quick_etsy_listing_result';

// Stufe 1 (Owner-Freigabe 2026-12-13): Beschriftung der zusätzlichen
// Nutzerangabe im Prompt. Bewusst fest auf Deutsch — der Etsy-Prompt verlangt
// eine deutsche Antwort, unabhängig von der UI-Sprache.
const ETSY_ZIELGRUPPE_LABEL = 'Zielgruppe / Anlass (Angabe des Nutzers):';
const ETSY_ZIELGRUPPE_MAX = 200;

interface StoredEtsyResult {
  idea: string;
  result: ContentResult;
}

interface StoredRunKey {
  key: string;
  idea: string;
  tone: string;
  /** Stufe 1 (2026-12-13): Zielgruppe/Anlass gehört zum Auftrag. */
  zielgruppe?: string;
}

export function readStoredRunKey(): StoredRunKey | null {
  try {
    const raw = window.localStorage.getItem(RUN_KEY_STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredRunKey>;
    if (typeof parsed.key === 'string' && typeof parsed.idea === 'string' && typeof parsed.tone === 'string') {
      return {
        key: parsed.key,
        idea: parsed.idea,
        tone: parsed.tone,
        zielgruppe: typeof parsed.zielgruppe === 'string' ? parsed.zielgruppe : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeStoredRunKey(value: StoredRunKey): void {
  try {
    window.localStorage.setItem(RUN_KEY_STORAGE, JSON.stringify(value));
  } catch {
    // Storage gesperrt/voll — der Server-Fingerabdruck greift als Fallback.
  }
}

export function clearStoredRunKey(): void {
  try {
    window.localStorage.removeItem(RUN_KEY_STORAGE);
  } catch {
    // ignore
  }
}

function newRunKey(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

/**
 * Lauf-Schlüssel für diesen Auftrag: vorhandenen weiterverwenden, sonst neu.
 * Stufe 1 (2026-12-13): Die Zielgruppe/Anlass gehört zum Auftrag — ändert sie
 * sich, ist das ein NEUER Auftrag (frische Generierung, weiterhin 1 Einheit)
 * und nicht die Wiederholung des alten.
 */
export function runKeyForOrder(idea: string, tone: string, zielgruppe = ''): string {
  const stored = readStoredRunKey();
  if (stored && stored.idea === idea && stored.tone === tone && (stored.zielgruppe ?? '') === zielgruppe) {
    return stored.key;
  }
  const key = newRunKey();
  writeStoredRunKey({ key, idea, tone, zielgruppe });
  return key;
}

export interface QuickGeneratorProps {
  contentType: ContentType;
  titleKey: 'gen_pinterest_title' | 'gen_etsy_title' | 'gen_blog_title';
  subtitleKey: 'gen_pinterest_subtitle' | 'gen_etsy_subtitle' | 'gen_blog_subtitle';
  ctaKey: 'gen_generate_pinterest' | 'gen_generate_etsy' | 'gen_generate_blog';
  icon: string;
  accent: string;
  /** Loading messages cycled while generating (i18n keys) */
  loadingKeys: string[];
  /** Pre-filled product idea from the ?idea= query parameter */
  initialIdea?: string;
  /**
   * Zusatzbaustein unter dem Ergebnis (2026-11-25) — z. B. das Listing-Bild im
   * Etsy-Kanal. `hatListing` sagt, ob in dieser Ansicht ein Ergebnis steht;
   * `produktIdee` ist die Idee, aus der es entstand (Quelle für Zusatzbilder),
   * `projectId` die dauerhafte Ablage des Laufs (K4-B, optional).
   */
  extraSlot?: (ctx: {
    hatListing: boolean;
    produktIdee: string;
    projectId: string | null;
  }) => ReactNode;
}

// ── Section parsing for structured AI output ─────────────────────────────────
// OpenAI responses are "N. Heading\ncontent" blocks. We split them so each
// output gets its own card + copy button. Falls back to the raw body if the
// body doesn't follow that structure (e.g. malformed AI output).
interface Section {
  heading: string;
  content: string;
}

function parseSections(body: string): Section[] | null {
  const lines = body.split('\n');
  const sections: Section[] = [];
  let current: { heading: string; content: string[] } | null = null;
  const headingRe = /^\s*(\d{1,2})\s*[.)]\s+(.+?)\s*$/;

  for (const line of lines) {
    const m = line.match(headingRe);
    const heading = m?.[2]?.trim() ?? '';
    const looksLikeListItem =
      heading.startsWith('*') ||
      heading.includes('—') ||
      heading.includes('–') ||
      heading.startsWith('-');
    if (m && !looksLikeListItem && heading.length < 90) {
      if (current) {
        sections.push({ heading: current.heading, content: current.content.join('\n').trim() });
      }
      current = { heading, content: [] };
    } else if (current) {
      current.content.push(line);
    }
  }
  if (current) {
    sections.push({ heading: current.heading, content: current.content.join('\n').trim() });
  }

  const valid = sections.filter((s) => s.heading && s.content);
  return valid.length >= 2 ? valid : null;
}

// ── Shared page shell ────────────────────────────────────────────────────────

export function QuickGeneratorPage({ props }: { props: QuickGeneratorProps }) {
  return (
    <ProtectedRoute>
      <QuickGeneratorContent {...props} />
    </ProtectedRoute>
  );
}

function QuickGeneratorContent({
  contentType,
  titleKey,
  subtitleKey,
  ctaKey,
  icon,
  accent,
  loadingKeys,
  initialIdea,
  extraSlot,
}: QuickGeneratorProps) {
  const { user } = useUser();
  const { t, locale } = useTranslation();
  // Server-Wert des Kontingents: Preis vor dem Klick, Sperre bei 0.
  const costState = useCostState(user?.id);
  const navigate = useNavigate();

  const draftKey = `growimo_quick_${contentType}_draft`;

  // ── State ──────────────────────────────────────────────────────────────────
  const [productIdea, setProductIdea] = useState('');
  // Stufe 1 (Owner-Freigabe 2026-12-13): optionales Feld nur im Etsy-Ablauf —
  // Zielgruppe/Anlass geht als Nutzerangabe in den Prompt, ohne Pflichtfeld und
  // ohne Auswirkung auf Limits oder Verbrauch (weiterhin 1 Einheit je Lauf).
  const [etsyZielgruppe, setEtsyZielgruppe] = useState('');
  const [tone, setTone] = useState('');
  const [brief, setBrief] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [result, setResult] = useState<ContentResult | null>(null);
  // Produktidee, aus der das aktuelle Ergebnis entstand (Bindung für die
  // Wiederherstellung des Etsy-Listings).
  const resultIdeeRef = useRef<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedProjectId, setSavedProjectId] = useState<string | null>(null);
  // K3 (Owner-Entscheid 2026-10-18): Zustand des automatischen Speicherns.
  const [autoSaveStatus, setAutoSaveStatus] = useState<QuickAutoSaveStatus>('idle');
  // Idempotenz-Merker (Muster package.tsx): Projekt dieses Laufs — gesetzt vom
  // Auto-Save ODER vom manuellen Speichern; verhindert ein zweites Projekt.
  const savedProjectRef = useRef<string | null>(null);
  // Duplikat-Schutz: läuft gerade ein Speichervorgang?
  const saveInFlightRef = useRef(false);
  const [showUpsell, setShowUpsell] = useState(false);
  // Phase 1 (C3): Wenn die mitgegebene Nutzeridee (?idea=) einen gespeicherten
  // Entwurf verdrängt hat, merken wir uns den Entwurf → sichtbarer Hinweis +
  // „Entwurf wiederherstellen".
  const [draftOverridden, setDraftOverridden] = useState<string | null>(null);
  // §2: gewählter Weg für das Pin-Bild (null = noch keine Wahl getroffen).
  const [pinBildWeg, setPinBildWeg] = useState<'einzeln' | null>(null);
  const loadingIndexRef = useRef(0);
  // F2.1: Strategie-Kontext (F6-Brief) für die bereichsgenaue Auto-Verbesserung.
  const strategyContext = useMemo(() => {
    const ctx = buildBriefContext(brief, locale);
    return ctx || undefined;
  }, [brief, locale]);

  // ── Restore draft + prefs + ?idea= on mount ────────────────────────────────
  useEffect(() => {
    let restoredIdea: string | null = null;
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const draft = JSON.parse(raw);
        if (typeof draft.productIdea === 'string') restoredIdea = draft.productIdea;
        if (typeof draft.tone === 'string') setTone(draft.tone);
        if (draft.brief && typeof draft.brief === 'object') setBrief(draft.brief);
      }
      const defaultTone = localStorage.getItem(DEFAULT_TONE_KEY);
      if (defaultTone && TONES.includes(defaultTone as (typeof TONES)[number])) {
        setTone((prev) => prev || defaultTone);
      }
    } catch {
      // ignore storage errors
    }
    // Phase 1 (C3): Eine frische, explizit mitgegebene Nutzeridee (?idea=, z. B.
    // von einer Dashboard-Karte) hat IMMER Vorrang vor einem alten Entwurf.
    // Der Entwurf greift nur, wenn keine ?idea= vorliegt (src/lib/idea-priority.ts).
    const resolved = resolveInitialIdea(initialIdea, restoredIdea);
    if (resolved.idea) setProductIdea(resolved.idea);
    if (resolved.overriddenDraft) setDraftOverridden(resolved.overriddenDraft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Save draft as the user types ───────────────────────────────────────────
  useEffect(() => {
    try {
      localStorage.setItem(draftKey, JSON.stringify({ productIdea, tone, brief }));
    } catch {
      // ignore storage errors
    }
  }, [productIdea, tone, brief, draftKey]);

  // ── Letztes Pinterest-Ergebnis wiederherstellen (2026-11-23) ───────────────
  // Der Pin-Baustein hängt am fertigen Pin-Text. Ohne ihn wäre nach einem Reload
  // auch das bezahlte Pin-Bild nicht mehr erreichbar — obwohl es gespeichert ist
  // („Bild einmal berechnet, Bearbeiten frei"). Zurückgeholt wird NUR ein
  // Ergebnis, zu dem ein gespeicherter Pin-Zustand gehört — nie ein fremder Alt-Text.
  useEffect(() => {
    if (contentType !== 'pinterest_pin') return;
    const stored = loadPinState();
    if (!stored) return;
    try {
      const raw = localStorage.getItem(PIN_RESULT_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as ContentResult;
      if (parsed?.contentType !== 'pinterest_pin') return;
      if (stored.key !== pinFingerprint(parsed.title, parsed.body)) return;
      setResult(parsed);
    } catch {
      // unlesbarer Eintrag: überspringen, nie löschen
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ergebnis mitschreiben, damit der Pin-Baustein den Reload übersteht.
  useEffect(() => {
    if (contentType !== 'pinterest_pin' || !result) return;
    try {
      localStorage.setItem(PIN_RESULT_KEY, JSON.stringify(result));
    } catch {
      // Speicher voll/gesperrt — die Sitzung funktioniert weiter, nur ohne Gedächtnis.
    }
  }, [contentType, result]);

  // ── Letztes Etsy-Listing wiederherstellen (Fix 2026-11-29, Punkt 3) ────────
  // Vorher wurde nach einem Reload NUR Pinterest wiederhergestellt. Folge: das
  // bezahlte Listing lag in der Bibliothek, „Mockup erstellen" war aber
  // dauerhaft still gesperrt — ein Klick tat nichts und sagte nichts.
  // Zurückgeholt wird ausschließlich ein Listing, das zu DIESER Produktidee
  // gehört, samt seiner projectId (damit das Bild im richtigen Projekt landet).
  useEffect(() => {
    if (contentType !== 'etsy_listing') return;
    let entwurfIdee: string | null = null;
    try {
      const raw = localStorage.getItem(draftKey);
      const draft = raw ? (JSON.parse(raw) as { productIdea?: unknown }) : null;
      if (typeof draft?.productIdea === 'string') entwurfIdee = draft.productIdea;
    } catch {
      // unlesbarer Entwurf — dann gibt es keine sichere Zuordnung
    }
    const effektiveIdee = (resolveInitialIdea(initialIdea, entwurfIdee).idea ?? '').trim();
    try {
      const raw = localStorage.getItem(ETSY_RESULT_STORAGE);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<StoredEtsyResult>;
      if (typeof parsed?.idea !== 'string' || parsed.idea.trim() !== effektiveIdee) return;
      const gespeichert = parsed.result;
      if (!gespeichert || gespeichert.contentType !== 'etsy_listing') return;
      resultIdeeRef.current = parsed.idea.trim();
      setResult(gespeichert);
      const projekt =
        typeof gespeichert.metadata?.libraryProjectId === 'string'
          ? gespeichert.metadata.libraryProjectId
          : null;
      if (projekt) {
        savedProjectRef.current = projekt;
        setSavedProjectId(projekt);
        setAutoSaveStatus('saved');
      }
    } catch {
      // unlesbarer Eintrag: überspringen, nie löschen
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listing mitschreiben (gebunden an die Idee, aus der es entstand).
  useEffect(() => {
    if (contentType !== 'etsy_listing' || !result) return;
    try {
      localStorage.setItem(
        ETSY_RESULT_STORAGE,
        JSON.stringify({ idea: resultIdeeRef.current, result }),
      );
    } catch {
      // Speicher voll/gesperrt — die Sitzung funktioniert weiter, nur ohne Gedächtnis.
    }
  }, [contentType, result]);

  // ── Cycle loading messages ─────────────────────────────────────────────────
  useEffect(() => {
    if (!isLoading) return;
    const lookup = t as unknown as Record<string, string>;
    loadingIndexRef.current = 0;
    setLoadingMessage(lookup[loadingKeys[0]] ?? t.loading_analyze);
    const interval = setInterval(() => {
      loadingIndexRef.current = (loadingIndexRef.current + 1) % loadingKeys.length;
      setLoadingMessage(lookup[loadingKeys[loadingIndexRef.current]] ?? t.loading_finalize);
    }, 2000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading]);

  // ── Speichern (manuell UND automatisch — derselbe Pfad) ────────────────────
  // K3 (Owner-Entscheid 2026-10-18): EIN Pfad für beide Auslöser. Identische
  // Tabellen/Struktur (projects + generated_content) und KEIN usage-guard —
  // Speichern kostet weiterhin 0 Generierungen (bestehende Zähl-Regel).
  // `auto` steuert nur den UI-Hinweis, nicht die Persistenz. Jede
  // Einzelgenerierung bekommt ein EIGENES Projekt; der Projektname besteht aus
  // Kanal-Label (i18n) + Kurzform der Idee.
  const persistResult = useCallback(
    async (content: ContentResult, uid: string, auto: boolean): Promise<boolean> => {
      if (!content || !content.body) return false;
      // Duplikat-Schutz: kein zweiter Speichervorgang, solange einer läuft.
      if (saveInFlightRef.current) return false;
      saveInFlightRef.current = true;
      if (auto) setAutoSaveStatus('saving');
      try {
        const saved = await saveProject(
          uid,
          {
            userId: uid,
            title: quickProjectTitle(contentTypeLabel(t, contentType), productIdea),
            productIdea,
            contentTypes: [contentType],
            status: 'completed',
            // F6: Strategie-Brief wird mit dem Projekt persistiert (metadata.brief).
            metadata: hasBriefAnswers(brief) ? { brief } : undefined,
          },
          [
            {
              contentType,
              title: content.title,
              body: content.body,
              metadata: {
                ...(content.metadata ?? {}),
                // F1: persist the score with the asset so it survives reloads
                score: content.score ?? undefined,
              },
            },
          ],
        );
        savedProjectRef.current = saved.id;
        setSavedProjectId(saved.id);
        if (auto) setAutoSaveStatus('saved');
        return true;
      } catch (err) {
        console.error('saveProject failed:', err);
        // Fail-closed: kein Hinweis „gespeichert", wenn das Speichern scheiterte.
        if (auto) setAutoSaveStatus('idle');
        return false;
      } finally {
        saveInFlightRef.current = false;
      }
    },
    [contentType, productIdea, brief, t],
  );

  // ── Generate ───────────────────────────────────────────────────────────────
  const handleGenerate = useCallback(async () => {
    if (!productIdea.trim()) return;
    const uid = user?.id ?? 'anonymous';
    setErrorMessage(null);

    if (!canGenerate(uid)) {
      setShowUpsell(true);
      return;
    }

    setIsLoading(true);
    setResult(null);
    setSavedProjectId(null);
    // K3: je Lauf genau ein Projekt + genau eine Auto-Save-Chance.
    savedProjectRef.current = null;
    setAutoSaveStatus('idle');

    // Admin-Analytics MVP Phase 1 (additive): quick generation started.
    const analyticsChannel = analyticsChannelForContentType(contentType);
    const analyticsStart = Date.now();
    try {
      if (analyticsChannel) trackAnalytics('generation_started', { channel: analyticsChannel, status: 'started' });
    } catch {
      // analytics must never surface errors
    }

    try {
      // Phase 1 (C1/C2): Der Markenblock wird NICHT mehr in die Produktidee
      // geklebt (das machte die Nutzereingabe zum Anhängsel). Die Produktidee
      // bleibt roh und ist der Gegenstand des Prompts; der Markenkontext geht
      // als eigener Abschnitt in `additionalContext` — inklusive Vorrang-Regel,
      // dass die Nutzereingabe das Thema bestimmt (store/brand.ts).
      // AUSgeschaltetes Profil ⇒ getBrandContext() liefert '' (keine Wirkung).
      const brandContext = getBrandContext();

      // F6: Strategie-Brief fließt als additionalContext in die Generierung ein
      // (wie F4 den Strategie-Kern voranstellt). Ohne Brief → exakt wie vorher.
      const briefContext = buildBriefContext(brief, locale);

      // F9: Performance-Erkenntnisse als zusätzlicher Kontext (nie blockierend —
      // Fehler oder zu wenig Daten → leerer Block, Generierung läuft weiter).
      let perfContext = '';
      try {
        const overview = await getPerformanceOverviewServer({
          data: { userId: uid, lang: locale === 'en' ? 'en' : 'de' },
        });
        perfContext = buildPerformanceContext(overview, locale === 'en' ? 'en' : 'de');
      } catch (err) {
        console.error('F9 performance context skipped:', err);
        perfContext = '';
      }

      // F10: gelernte Präferenzen (👍/👎) als zusätzlicher Kontext — gleiches
      // Nie-blockierend-Prinzip (Fehler oder 0 Signale → leerer Block).
      let learnContext = '';
      try {
        const prefs = await getPreferencesServer({ data: { userId: uid } });
        learnContext = buildLearningContext(prefs, locale === 'en' ? 'en' : 'de');
      } catch (err) {
        console.error('F10 learning context skipped:', err);
        learnContext = '';
      }

      // Owner-Entscheidung 2026-11-14: Die Etsy-Kachel lässt das fertige Listing
      // serverseitig ZUERST in die Inhaltsbibliothek schreiben und bucht die
      // Einheit erst danach. Der Lauf-Schlüssel überlebt den Reload, damit
      // „Erneut versuchen" denselben Auftrag trifft (kein Duplikat, keine
      // zweite Einheit).
      const persistToLibrary = contentType === 'etsy_listing';
      // Stufe 1 (2026-12-13): Zielgruppe/Anlass ist eine zusätzliche
      // Nutzerangabe — sie geht NUR mit, wenn das Feld ausgefüllt ist.
      const zielgruppe = contentType === 'etsy_listing' ? etsyZielgruppe.trim() : '';
      const zielgruppeContext = zielgruppe ? `${ETSY_ZIELGRUPPE_LABEL}\n${zielgruppe}` : '';
      const runKey = persistToLibrary
        ? runKeyForOrder(productIdea, tone ?? '', zielgruppe)
        : undefined;

      const generated = (await generateContentServer({
        data: {
          contentType,
          // Roh — der Markenkontext wird NICHT mehr vorangestellt (Phase 1/C1).
          productIdea,
          tone: tone || undefined,
          additionalContext: [brandContext, briefContext, perfContext, learnContext, zielgruppeContext]
            .filter(Boolean)
            .join('\n\n') || undefined,
          persistToLibrary,
          runKey,
        },
      })) as ContentResult;

      const libraryProjectId =
        typeof generated?.metadata?.libraryProjectId === 'string'
          ? (generated.metadata.libraryProjectId as string)
          : null;
      // Wiederholung desselben Auftrags: der Server hat das vorhandene Listing
      // zurückgegeben — dann ist auch KEINE neue Einheit verbraucht worden.
      const reusedFromLibrary = generated?.metadata?.libraryReused === true;

      setResult(generated);
      // Bindung für die Wiederherstellung: dieses Ergebnis gehört zu dieser Idee.
      resultIdeeRef.current = productIdea.trim();
      if (!reusedFromLibrary) recordGeneration(uid);

      // Server-gespeichertes Listing (Etsy): Das Projekt existiert schon, der
      // Auto-Save unten darf KEIN zweites anlegen. Schlüssel löschen = der
      // nächste Klick ist bewusst ein neuer Auftrag.
      if (libraryProjectId) {
        savedProjectRef.current = libraryProjectId;
        setSavedProjectId(libraryProjectId);
        setAutoSaveStatus('saved');
        clearStoredRunKey();
      }

      // AUTO-SAVE nach erfolgreicher Einzel-Generierung (Owner-Entscheid
      // 2026-10-18, K3): Der bezahlte Output landet SOFORT in einem eigenen
      // Projekt — vorher lebte er ausschließlich im React-State und war nach
      // einem Reload verloren. Nutzt exakt den Pfad des Buttons „In Projekt
      // speichern" (persistResult → store.saveProject → qSaveProject) und läuft
      // NICHT durch den usage-guard → 0 zusätzliche Generierungen.
      // Idempotent: je Lauf genau ein Projekt, ein manueller Klick erzeugt
      // KEIN zweites; Verbessern/A/B-Varianten schreiben über savedProjectId in
      // dasselbe Projekt (updateChannel).
      if (
        shouldAutoSaveQuick({
          runFinished: true,
          hasContent: Boolean(generated?.body),
          alreadySaved: savedProjectRef.current !== null,
          saveInFlight: saveInFlightRef.current,
        })
      ) {
        // Bewusst fire-and-forget: der Speichervorgang darf die Anzeige des
        // Ergebnisses nicht verzögern (Fehler werden intern fail-closed behandelt).
        void persistResult(generated, uid, true);
      }

      // Admin-Analytics MVP Phase 1 (additive): quick generation finished.
      try {
        if (analyticsChannel) {
          trackAnalytics('generation_finished', {
            channel: analyticsChannel,
            status: 'done',
            durationMs: Date.now() - analyticsStart,
          });
        }
      } catch {
        // analytics must never surface errors
      }

      try {
        trackEvent('strategy_created', { channels: contentType });
      } catch {
        // ignore analytics errors
      }
      // Server-side beta-tracking (additive): a Pinterest pin was generated.
      if (contentType === 'pinterest_pin') {
        track('pinterest_pin_created', uid, { channel: 'pinterest_pin' });
      }
    } catch (error) {
      console.error('Generation failed:', error);
      // Netzwerk-Abbruch (2026-11-14, Owner-Vorgabe): Bricht die Verbindung
      // zwischen Browser und Server weg, wirft der Browser einen TypeError
      // („Failed to fetch") — die Antwort kommt nie an, obwohl der Server fertig
      // generiert UND gespeichert haben kann. Der Browser kann die Buchung nicht
      // beurteilen; die Meldung verweist deshalb auf die Inhaltsbibliothek und
      // sagt nur, was sicher ist: eine Einheit wird erst bei gespeichertem
      // Ergebnis fällig. Etsy hat dafür den Listing-Wortlaut.
      const message = isNetworkAbortError(error)
        ? contentType === 'etsy_listing'
          ? t.gen_network_error_etsy
          : t.gen_network_error
        : error instanceof Error
          ? error.message
          : t.common_unknown_error;
      setErrorMessage(message);
      // Admin-Analytics MVP Phase 1 (additive): quick generation error.
      // Phase Analytics-Erweiterung: Kategorie/Code zusaetzlich (nur Kurzfelder,
      // niemals die Fehlermeldung).
      try {
        if (analyticsChannel) {
          const cls = classifyGenerationError(error);
          trackAnalytics('generation_finished', {
            channel: analyticsChannel,
            status: 'error',
            durationMs: Date.now() - analyticsStart,
            errorCategory: cls.category,
            errorCode: cls.code,
          });
        }
      } catch {
        // analytics must never surface errors
      }
    } finally {
      setIsLoading(false);
    }
  }, [productIdea, tone, brief, contentType, user?.id, locale, persistResult]);

  // ── Save to project ────────────────────────────────────────────────────────
  // K3: Der Button bleibt erhalten, ist aber idempotent — ist dieser Lauf schon
  // (automatisch ODER manuell) gespeichert, entsteht KEIN zweites Projekt.
  const handleSaveProject = useCallback(async () => {
    if (!result) return;
    if (savedProjectRef.current) return;
    const uid = user?.id ?? 'anonymous';
    await persistResult(result, uid, false);
  }, [result, persistResult, user?.id]);

  // ── Copy helper ────────────────────────────────────────────────────────────
  const copyText = useCallback(async (text: string): Promise<boolean> => {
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
  }, []);

  // ── F2 Verbesserungsschleife: swap result + persist to the saved project ──
  const handleImproved = useCallback(
    async (outcome: ImproveOutcome) => {
      if (!outcome.improved || !outcome.improvedContent) return;
      const improved = outcome.improvedContent;
      setResult(improved);
      // Overwrite the saved asset (simpler correct option) and keep
      // metadata.score updated so the library/detail show the new score.
      // K3: Der Auto-Save setzt savedProjectRef sofort; savedProjectId ist der
      // gerenderte Zwilling → Verbessern schreibt in DASSELBE Projekt.
      const projectId = savedProjectRef.current ?? savedProjectId;
      if (projectId) {
        try {
          await updateChannel(projectId, contentType, {
            title: improved.title,
            body: improved.body,
            metadata: {
              ...(improved.metadata ?? {}),
              score: improved.score ?? undefined,
            },
          });
        } catch (err) {
          console.error('Persisting improved content failed:', err);
        }
      }
    },
    [savedProjectId, contentType],
  );

  // ── F7 A/B-Varianten: chosen variant replaces the asset + persists ────────
  const handleAdoptVariant = useCallback(
    async (variant: VariantAsset) => {
      if (!result) return;
      const adopted: ContentResult = {
        ...result,
        title: variant.title,
        body: variant.body,
        metadata: { ...(result.metadata ?? {}), score: variant.score ?? undefined },
        score: variant.score,
      };
      setResult(adopted);
      // Persist like F2/F2.1 (updateChannel) — the variant's score stays on
      // the asset so the library/detail show the new state after reload.
      // K3: same project as the auto-saved run (savedProjectRef/savedProjectId).
      const projectId = savedProjectRef.current ?? savedProjectId;
      if (projectId) {
        try {
          await updateChannel(projectId, contentType, {
            title: adopted.title,
            body: adopted.body,
            metadata: {
              ...(adopted.metadata ?? {}),
              score: adopted.score ?? undefined,
            },
          });
        } catch (err) {
          console.error('Persisting adopted variant failed:', err);
        }
      }
    },
    [result, savedProjectId, contentType],
  );

  const sections = useMemo(
    () => (result ? parseSections(result.body) : null),
    [result],
  );
  const canGenerateNow = productIdea.trim().length > 0;
  // Owner-Auftrag 2026-11-26 (Punkt 1): Der Etsy-Generator zeigt ausschließlich
  // Titel, Beschreibung und 13 Tags. Alles andere (Kurzbeschreibung, Keywords,
  // Facebook-/Instagram-Beiträge, Bildprompt, SEO-Bewertung) ist nur AUSGEBLENDET
  // — Body, Serverlogik und Einheitenbuchung bleiben unverändert. Pinterest und
  // TikTok laufen weiter über die allgemeine Sektionsansicht.
  const istEtsy = contentType === 'etsy_listing';
  // §2 (Owner-Auftrag 2026-11-30): Pinterest zeigt Texte, dann die Wahl.
  const istPinterest = contentType === 'pinterest_pin';

  return (
    <div className="mx-auto max-w-3xl animate-fadeIn">
      {/* Header */}
      <div className="mb-8 text-center">
        <span className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br ${accent} text-2xl shadow-sm`}>
          {icon}
        </span>
        <h1 className="mt-4 text-3xl font-extrabold text-gray-900 sm:text-4xl">
          {t[titleKey]}
        </h1>
        <p className="mt-2 text-sm text-gray-500 sm:text-base">
          {t[subtitleKey]}
        </p>
      </div>

      {/* Input card */}
      <div className="mb-6 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <label htmlFor="quick-idea" className="mb-2 block text-sm font-semibold text-gray-700">
          {t.gen_idea_label}
        </label>
        <BrandBadge />
        {/* Phase 1 — EIN/AUS-Schalter des Markenprofils (sichtbar, wenn eins existiert) */}
        <div className="mb-2 mt-2">
          <BrandProfileToggle compact />
        </div>
        <textarea
          id="quick-idea"
          value={productIdea}
          onChange={(e) => setProductIdea(e.target.value)}
          placeholder={t.gen_idea_placeholder}
          rows={4}
          className="mt-2 w-full resize-none rounded-xl border border-gray-200 px-4 py-3 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        />
        {/* Phase 1 (C3): frische Nutzereingabe hat den Entwurf verdrängt */}
        {draftOverridden && (
          <div
            data-testid="draft-overridden-hint"
            className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
          >
            <span>{t.draft_overridden_hint}</span>
            <button
              type="button"
              onClick={() => {
                setProductIdea(draftOverridden);
                setDraftOverridden(null);
              }}
              className="font-semibold underline underline-offset-2 hover:text-amber-900"
            >
              {t.draft_restore}
            </button>
          </div>
        )}

        {/* Stufe 1 (Owner-Freigabe 2026-12-13): optionales Feld nur im
            Etsy-Ablauf. Leer = exakt wie vorher; ausgefüllt = zusätzliche
            Nutzerangabe für beide Titel. Kein Pflichtfeld, keine Einheit. */}
        {istEtsy && (
          <div className="mt-4" data-testid="etsy-zielgruppe-feld">
            <label htmlFor="quick-etsy-zielgruppe" className="mb-2 block text-sm font-semibold text-gray-700">
              {t.gen_etsy_zielgruppe_label}
            </label>
            <input
              id="quick-etsy-zielgruppe"
              type="text"
              value={etsyZielgruppe}
              onChange={(e) => setEtsyZielgruppe(e.target.value.slice(0, ETSY_ZIELGRUPPE_MAX))}
              maxLength={ETSY_ZIELGRUPPE_MAX}
              placeholder={t.gen_etsy_zielgruppe_placeholder}
              className="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
            <p className="mt-1 text-xs text-gray-500">{t.gen_etsy_zielgruppe_hint}</p>
          </div>
        )}

        {/* Tone selector (optional) */}
        <div className="mt-5">
          <span className="mb-2 block text-sm font-semibold text-gray-700">
            {t.strategy_tone_label}
          </span>
          <div className="flex flex-wrap gap-2">
            {TONES.map((tn) => (
              <button
                key={tn}
                type="button"
                onClick={() => setTone(tone === tn ? '' : tn)}
                className={`rounded-full px-4 py-2 text-sm font-medium transition-all ${
                  tone === tn
                    ? 'bg-gradient-to-r from-blue-500 to-purple-600 text-white shadow-sm'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {toneLabel(t, tn)}
              </button>
            ))}
          </div>
        </div>

        {/* F6 Strategie-Brief (optional) — vor dem Generieren-Button.
            §1 (Owner-Auftrag 2026-11-30): im Etsy-Ablauf ausgeblendet. */}
        {(!istEtsy || ETSY_STRATEGIE_BLOECKE_ANZEIGEN) && (
          <div className="mt-5">
            <StrategyBrief
              brief={brief}
              onChange={setBrief}
              locale={locale === 'en' ? 'en' : 'de'}
              accent="from-blue-500 to-purple-600"
            />
          </div>
        )}

        <div className="mt-6 flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={!canGenerateNow || costState.blocked}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-8 py-3.5 text-base font-semibold text-white shadow-lg shadow-blue-200 transition-all hover:from-blue-700 hover:to-purple-700 hover:shadow-xl hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0"
          >
            ✨ {t[ctaKey]}
          </button>
          <CostHintView state={costState} units={1} testId="quick-generate-cost-hint" />
        </div>
      </div>

      {/* Loading state */}
      {isLoading && (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-gray-200 bg-white py-16 shadow-sm">
          <div className="relative mb-6">
            <div className="h-16 w-16 animate-spin rounded-full border-4 border-blue-200 border-t-blue-600" />
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="text-xl">✨</span>
            </div>
          </div>
          <p className="animate-pulse text-sm font-medium text-gray-600">
            {loadingMessage}
          </p>
        </div>
      )}

      {/* Error */}
      {!isLoading && errorMessage && (
        <div className="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-4 text-sm text-red-800">
          <p className="font-semibold">{t.results_generation_failed}</p>
          <p className="mt-1">{errorMessage}</p>
          {/* Owner 2026-11-14: „Erneut versuchen" löst die Generierung wirklich
              erneut aus, statt nur die Meldung wegzunehmen. Der Lauf-Schlüssel
              im localStorage bleibt liegen (er wird erst bei Erfolg gelöscht),
              deshalb trifft der Aufruf denselben Auftrag: der Server gibt das
              bereits gespeicherte Listing zurück — kein Duplikat, keine zweite
              Einheit. Ist die Idee inzwischen geändert, gilt sie als neuer
              Auftrag (runKeyForOrder). */}
          <button
            type="button"
            data-testid="quick-retry-generate"
            onClick={() => {
              void handleGenerate();
            }}
            disabled={!canGenerateNow || costState.blocked}
            className="mt-3 text-sm font-medium text-red-700 underline hover:text-red-900 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t.common_retry}
          </button>
        </div>
      )}


      {/* Results */}
      {!isLoading && result && (
        <div className="space-y-4">
          {/* Result header */}
          <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-blue-600">
                  {t.results_generated_badge}
                </span>
                {/* Etsy: der Titel steht als eigenes, bearbeitbares Feld darunter —
                    hier keine zweite Kopie, und kein „Alles kopieren" (das würde
                    die ausgeblendeten Sektionen mitkopieren). */}
                {!istEtsy && (
                  <h2 className="mt-1 text-lg font-bold text-gray-900">{result.title}</h2>
                )}
              </div>
              {!istEtsy && (
                <CopyButton text={result.body} label={t.common_copy_all} copiedLabel={t.common_all_copied} />
              )}
            </div>

            {/* Actions */}
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleSaveProject}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-200 transition-all hover:from-blue-700 hover:to-purple-700 hover:shadow-lg hover:-translate-y-0.5"
              >
                💾 {t.gen_save_project}
              </button>
              {/* K3: sichtbarer Hinweis, dass der Output automatisch gesichert ist */}
              {autoSaveStatus !== 'idle' && (
                <span
                  data-testid="quick-autosave-hint"
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-semibold ${
                    autoSaveStatus === 'saved'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-gray-100 text-gray-600'
                  }`}
                >
                  {autoSaveStatus === 'saved' ? t.gen_autosaved : t.gen_autosaving}
                </span>
              )}
              {/* F7 A/B-Varianten — 3 gescorte Alternativen, die beste übernehmen */}
              {/* Teil A (A8): nur wo Varianten ein Ergebnis liefern (nicht Etsy/TikTok). */}
              {!istPinterest && showAbVariantsFor(result.contentType) && (
                <VariantPicker
                  content={result}
                  productIdea={productIdea}
                  strategyContext={strategyContext}
                  onAdopt={handleAdoptVariant}
                />
              )}
              {/* Pin-Bild aus dem fertigen Pin-Text (2026-11-17): EIN KI-Bild als
                  Hintergrund (keine Neueingabe), Text + Layout aus dem
                  deterministischen Renderer, PNG-Download. */}
              {/* §2: Das Pin-Bild steht nicht mehr in der Aktionszeile — es ist
                  die Wahl unter den SEO-Texten. */}
              {result.contentType === 'pinterest_pin' && !PINTEREST_VEREINFACHT && (
                <PinImageFromText
                  title={result.title}
                  description={result.body}
                  productIdea={productIdea}
                />
              )}
              {savedProjectId && (
                <button
                  type="button"
                  onClick={() =>
                    navigate({
                      to: '/app/projects/$projectId',
                      params: { projectId: savedProjectId },
                    })
                  }
                  className="inline-flex items-center gap-2 rounded-xl border border-blue-300 bg-white px-5 py-2.5 text-sm font-semibold text-blue-700 shadow-sm transition-all hover:bg-blue-50"
                >
                  ✓ {t.results_view_project}
                </button>
              )}
              {/* §1 (Owner-Auftrag 2026-11-30): im Etsy-Ablauf ausgeblendet. */}
              {(!istEtsy || ETSY_STRATEGIE_BLOECKE_ANZEIGEN) && (
                <Link
                  to="/app/new-project"
                  search={{ idea: productIdea }}
                  className="inline-flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-5 py-2.5 text-sm font-semibold text-gray-700 shadow-sm transition-all hover:bg-gray-50"
                >
                  🚀 {t.gen_open_strategy}
                </Link>
              )}
            </div>
          </div>

          {/* F1 Qualitäts-Score + F2 Verbesserungsschleife — decision layer.
              Etsy (2026-11-26): das SEO-Bewertungspanel ist ausgeblendet. */}
          {!istEtsy && !istPinterest && (
            <ScoreCard
              score={result.score}
              defaultExpanded
              content={result}
              productIdea={productIdea}
              strategyContext={strategyContext}
              onImproved={handleImproved}
              assetId={tempAssetId(result.title, result.body)}
            />
          )}

          {/* Sections */}
          {istEtsy ? (
            <EtsyErgebnis result={result} produktIdee={productIdea} />
          ) : sections ? (
            <div className="space-y-3">
              {sections.map((section, idx) => (
                <SectionCard
                  key={`${section.heading}-${idx}`}
                  index={idx}
                  heading={section.heading}
                  content={section.content}
                  copy={copyText}
                  copyLabel={t.common_copy}
                  copiedLabel={t.common_copied}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
              <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-gray-700">
                {result.body}
              </pre>
            </div>
          )}

          {/* §2 (Owner-Auftrag 2026-11-30): Nach den SEO-Texten genau EINE
              Entscheidung — beide Wege bestehen schon, nichts Neues. */}
          {istPinterest && PINTEREST_VEREINFACHT && (
            <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
              <h3 className="text-sm font-bold text-gray-900">{t.pinwahl_titel}</h3>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  data-testid="pin-wahl-einzeln"
                  onClick={() => setPinBildWeg((weg) => (weg === 'einzeln' ? null : 'einzeln'))}
                  aria-pressed={pinBildWeg === 'einzeln'}
                  className={`rounded-xl border p-4 text-left transition ${
                    pinBildWeg === 'einzeln'
                      ? 'border-purple-600 bg-purple-50 ring-2 ring-purple-500'
                      : 'border-gray-200 bg-white hover:border-gray-300'
                  }`}
                >
                  <span className="block text-sm font-semibold text-gray-900">
                    🖼️ {t.pinwahl_einzeln}
                  </span>
                  <span className="mt-1 block text-xs text-gray-600">{t.pinwahl_einzeln_hint}</span>
                </button>
                <Link
                  to="/app/kampagne"
                  data-testid="pin-wahl-kampagne"
                  className="rounded-xl border border-gray-200 bg-white p-4 text-left transition hover:border-gray-300"
                >
                  <span className="block text-sm font-semibold text-gray-900">
                    🎨 {t.pinwahl_kampagne}
                  </span>
                  <span className="mt-1 block text-xs text-gray-600">{t.pinwahl_kampagne_hint}</span>
                </Link>
              </div>
              {pinBildWeg === 'einzeln' && (
                <div className="mt-4">
                  <PinImageFromText
                    title={result.title}
                    description={result.body}
                    productIdea={productIdea}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Zusatzbaustein des Kanals (z. B. Listing-Bild bei Etsy) — steht auch
          dann, wenn es (noch) kein Ergebnis gibt, damit ein fehlendes Listing
          ein klarer Hinweis ist und kein stiller Fehler. */}
      {extraSlot ? (
        <div className="mt-4">
          {extraSlot({
            hatListing: Boolean(result),
            produktIdee: productIdea,
            projectId: savedProjectId,
          })}
        </div>
      ) : null}

      {/* Upsell modal for usage limits */}
      {showUpsell && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="mx-4 w-full max-w-md animate-fadeIn rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 text-2xl">
              ⚡
            </div>
            <h3 className="mt-4 text-center text-lg font-bold text-gray-900">
              {t.usage_limit_title}
            </h3>
            <p className="mt-2 text-center text-sm text-gray-500">
              {t.usage_limit_desc.replace('%d', String(getGenerationLimit('free')))}
            </p>
            <div className="mt-6 space-y-3">
              <Link
                to="/app/pricing"
                onClick={() => setShowUpsell(false)}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-200 transition-all hover:from-blue-700 hover:to-purple-700"
              >
                {t.usage_limit_cta}
              </Link>
              <Link
                to="/app/billing"
                onClick={() => setShowUpsell(false)}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3 text-sm font-semibold text-blue-700 transition-all hover:bg-blue-100"
              >
                {t.usage_limit_bildpaket_cta}
              </Link>
              <button
                type="button"
                onClick={() => setShowUpsell(false)}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-5 py-3 text-sm font-semibold text-gray-700 transition-all hover:bg-gray-50"
              >
                {t.usage_limit_later}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Section card with copy button ────────────────────────────────────────────

function SectionCard({
  index,
  heading,
  content,
  copy,
  copyLabel,
  copiedLabel,
}: {
  index: number;
  heading: string;
  content: string;
  copy: (text: string) => Promise<boolean>;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  const handleCopy = useCallback(async () => {
    const ok = await copy(content);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }, [copy, content]);

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md">
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-gray-900">
          <span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-purple-600 text-[10px] font-bold text-white">
            {index + 1}
          </span>
          {heading}
        </h3>
        <button
          type="button"
          onClick={handleCopy}
          className={`inline-flex flex-shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all ${
            copied
              ? 'bg-emerald-50 text-emerald-700'
              : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          {copied ? (
            <>
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              {copiedLabel}
            </>
          ) : (
            <>
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
              {copyLabel}
            </>
          )}
        </button>
      </div>
      <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-gray-700">
        {content}
      </pre>
    </div>
  );
}

// ── Generic copy button ───────────────────────────────────────────────────────

function CopyButton({ text, label, copiedLabel }: { text: string; label: string; copiedLabel: string }) {
  const [copied, setCopied] = useState(false);
  const handleClick = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable
    }
  }, [text]);

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`inline-flex flex-shrink-0 items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-semibold transition-all ${
        copied
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
          : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
      }`}
    >
      {copied ? (
        <>
          <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
          {copiedLabel}
        </>
      ) : (
        <>
          <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
          </svg>
          {label}
        </>
      )}
    </button>
  );
}
