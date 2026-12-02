import { seoHead } from "~/lib/seo";
import { createFileRoute, Link, useNavigate, useSearch } from '@tanstack/react-router';
import { resolveInitialIdea } from '~/lib/idea-priority';
import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { useUser } from '@clerk/clerk-react';
import { generateContentServer } from '~/ai/server';
import type { ContentType, ContentRequest, ContentResult } from '~/ai/types';
import { getContentTypeConfig } from '~/ai/content-types';
// Kachel-Vereinfachung (Owner-Direktion 2026-10-05): genau 6 sichtbare Kacheln.
// CONTENT_TYPE_REGISTRY bleibt unverändert — sie liefert weiterhin Labels/Icons
// für alle (auch nicht mehr wählbare) Typen in Ergebnis-, Projekt- und
// Bibliotheks-Ansichten.
import {
  STRATEGY_LINK_TILES,
  STRATEGY_TILE_CONFIG,
  STRATEGY_TILE_COUNT,
  STRATEGY_TILES_MARKER,
  STRATEGY_TILE_COUNT_ALL,
  isStrategyTileSelected,
  normalizeStrategySelection,
  selectAllStrategyContentTypes,
  selectedStrategyTileCount,
  strategyResultCount,
  strategyTileResultCount,
  toggleStrategyTile,
  type StrategyTileConfig,
} from '~/ai/strategy-tiles';
import { checkResultQuality, type QualityCheck } from '~/lib/result-quality';
// Belegter Fall 2026-11-17: fehlt der KI-Schlüssel, ist das KEIN Qualitätsfehler.
// Eigene Erkennung + eigene Meldung (kein „Kein brauchbares Ergebnis").
import {
  PROVIDER_NOT_CONFIGURED_CODE,
  isProviderNotConfigured,
  isProviderNotConfiguredMessage,
} from '~/lib/provider-not-configured';
import { SHOW_STRATEGY_SCORE_TEXTS } from '~/lib/ui-neuausrichtung';
import { TONES, toneLabel } from '~/lib/tones';
import { formatDate } from '~/lib/date';
import { extractStrategyImage, saveStrategyPrefill } from '~/lib/strategy-image';
import { ProtectedRoute } from '~/components/ProtectedRoute';
import AnalysisDashboard, { AnalysisPlaceholder } from '~/components/AnalysisDashboard';
import BrandBadge from '~/components/BrandBadge';
import { useTranslation } from '~/i18n';
import { saveProject, getProjectsByUser } from '~/store/projects';
import type { Project } from '~/store/projects';
import { getBrandContext, getBrandProfile } from '~/store/brand';
import { formatStrategyBrandContext } from '~/lib/studio-deeplink';
import { canGenerate, recordGeneration } from '~/store/subscriptions';
import { useServerUsage } from '~/lib/usage-client';
// Owner-Regel 2026-11-23: Kostenanzeige am Strategie-Knopf — Preis vor dem
// Klick, aufgebrauchtes Kontingent sperrt vor dem Lauf.
import { CostHintView, useCostState } from '~/components/CostHint';
import { trackEvent } from '~/store/analytics';
import { analyticsChannelForContentType } from '~/lib/analytics';

/**
 * R4 (Owner-Entscheidung 2026-10-22): Erkennung eines erschöpften Kontingents
 * am Fehlertext. Der Server (usage-guard → usageLimitMessage) liefert für Free
 * und Pro je eine feste Formulierung in der Nutzersprache; beide enthalten
 * „aufgebraucht" bzw. „used up". Der Stream-Pfad verpackt den UsageLimitError
 * als Kanal-`error`-Event (message = derselbe Text). Diese Prüfung dient NUR
 * der Anzeige — die Sperre selbst entscheidet der Server (fail-closed).
 */
function isQuotaExhaustedMessage(msg: unknown): boolean {
  if (typeof msg !== 'string' || msg.length === 0) return false;
  const s = msg.toLowerCase();
  return s.includes('aufgebraucht') || s.includes('used up');
}

/**
 * Strukturelle Erkennung (R4-Fix 2026-10-22): der Server markiert den
 * Kontingent-Fehler typisiert (`UsageLimitError.code = 'USAGE_LIMIT'`).
 * Überlebt auch eine umformulierte Server-Meldung (i18n-Änderung) und ist damit
 * robuster als der reine Textvergleich. Sucht in .cause/.data/details (max. 3
 * Ebenen), weil TanStack-Start ServerFn-Fehler strukturiert verpackt.
 */
function hasUsageLimitCode(value: unknown, depth = 0): boolean {
  if (depth > 3 || value == null) return false;
  if (typeof value === 'string') return value.includes('USAGE_LIMIT');
  if (typeof value !== 'object') return false;
  const o = value as Record<string, unknown>;
  if (o.code === 'USAGE_LIMIT' || o.name === 'UsageLimitError') return true;
  return ['cause', 'data', 'details', 'error'].some((k) => hasUsageLimitCode(o[k], depth + 1));
}

/** Wie oben, aber auch für ServerFn-Fehler mit Details in .cause/.data. */
function isQuotaExhaustedError(err: unknown): boolean {
  // 1) strukturell (Code/Name) — unabhängig von der Formulierung
  if (hasUsageLimitCode(err)) return true;
  // 2) Text (Fallback, z. B. Stream-Event ohne Code)
  if (isQuotaExhaustedMessage(err instanceof Error ? err.message : err)) return true;
  try {
    if (!err || typeof err !== 'object') return false;
    const e = err as { message?: unknown; cause?: unknown; data?: unknown };
    return isQuotaExhaustedMessage(
      JSON.stringify({ message: e.message, cause: e.cause, data: e.data }),
    );
  } catch {
    return false;
  }
}
import { trackAnalytics } from '~/lib/analytics-client';
import { classifyGenerationError } from '~/lib/analytics-error';

// ── Tone options ──────────────────────────────────────────────────────────────

// ── Search params type ────────────────────────────────────────────────────────
interface NewProjectSearch {
  idea?: string;
  /**
   * Teil A (Owner-Vorgabe 2026-11-12): Einstieg von einer Dashboard-Kachel.
   * `pinterest` / `etsy` wählt die passende Kachel vor.
   */
  type?: string;
}

// ── Route definition ──────────────────────────────────────────────────────────
export const Route = createFileRoute('/app/new-project')({
  head: () => seoHead({ titleKey: 'meta_app_new_project_title' }),
  validateSearch: (search: Record<string, unknown>): NewProjectSearch => {
    return {
      idea: typeof search.idea === 'string' ? search.idea : undefined,
      type: typeof search.type === 'string' ? search.type : undefined,
    };
  },
  component: NewProjectPage,
});

// ── SSE stream client (Phase 1): one JSON object per `data:` line ───────────
// Feature flag (Plan §4-R8): '1' (default) = fetch-Stream an /api/generate/stream,
// '0' = legacy Promise.all/ServerFn path. Both paths stay in the code.
const STREAM_FLAG_KEY = 'growimo_stream_generate';
function isStreamGenerateEnabled(): boolean {
  try {
    const raw = localStorage.getItem(STREAM_FLAG_KEY);
    if (raw === '0' || raw === '1') return raw === '1';
  } catch {
    // localStorage unavailable (SSR) → default on
  }
  return true;
}

type StreamStepState = { status: 'running' | 'done' | 'error'; durationMs?: number };

interface StreamChannelEvent {
  type: string;
  stepId?: string;
  title?: string;
  status?: 'running' | 'done' | 'error';
  durationMs?: number;
  order?: number;
  result?: ContentResult;
  message?: string;
  /** R4-Fix (2026-10-22): typisierter Fehler-Code, z. B. 'USAGE_LIMIT'. */
  code?: string;
}

/**
 * POST to /api/generate/stream and yield parsed SSE events. Throws on
 * non-200 (carries the JSON error message) or on network abort.
 */
async function* readGenerateStream(
  requests: ContentRequest[],
): AsyncGenerator<StreamChannelEvent> {
  const response = await fetch('/api/generate/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  });
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const data = (await response.json()) as { error?: string };
      if (data?.error) message = data.error;
    } catch {
      // keep generic message
    }
    throw new Error(message);
  }
  if (!response.body) throw new Error('Empty stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    // SSE frames are separated by a blank line (\n\n)
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const frame = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      for (const line of frame.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue; // skip comments/heartbeats
        try {
          yield JSON.parse(trimmed.slice(5).trim()) as StreamChannelEvent;
        } catch {
          // ignore malformed line
        }
      }
    }
  }
}

function NewProjectPage() {
  return (
    <ProtectedRoute>
      <NewProjectContent />
    </ProtectedRoute>
  );
}

// ── Main content component ────────────────────────────────────────────────────
function NewProjectContent() {
  const { user } = useUser();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { idea: ideaParam, type: typeParam } = useSearch({ from: '/app/new-project' });

  // Loading messages from translations
  const LOADING_MESSAGES = useMemo(() => [
    t.loading_analyze,
    t.loading_research,
    t.loading_pinterest,
    t.loading_blog,
    t.loading_etsy,
    t.loading_social,
    t.loading_email,
    t.loading_plan,
    t.loading_ideas,
    t.loading_trends,
    t.loading_finalize,
  ], [t]);

  // Step state: 1 = input+selection, 2 = results
  const [step, setStep] = useState(1);

  // Step 1 state
  const [productIdea, setProductIdea] = useState('');
  const [tone, setTone] = useState('');
  const [selectedTypes, setSelectedTypes] = useState<ContentType[]>([]);

  // Product details state (collapsible form)
  const [productDetails, setProductDetails] = useState({
    size: '', material: '', targetAudience: '', platform: '',
    style: '', language: 'Deutsch', price: '', shipping: '', special: '',
  });
  const [showDetails, setShowDetails] = useState(false);

  // Step 2 state
  const [results, setResults] = useState<ContentResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState(LOADING_MESSAGES[0]);
  const loadingIndexRef = useRef(0);
  const [copiedAll, setCopiedAll] = useState(false);
  const [savedProjectId, setSavedProjectId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Stream progress state (Phase 1): per-channel step status + elapsed timer.
  const [stepStatus, setStepStatus] = useState<Record<string, StreamStepState>>({});
  const [streamOrder, setStreamOrder] = useState<string[]>([]);
  const [streamTitles, setStreamTitles] = useState<Record<string, string>>({});
  const [elapsedSecs, setElapsedSecs] = useState(0);
  const streamStartRef = useRef(0);

  // Upsell modal for usage limits
  const [showUpsell, setShowUpsell] = useState(false);

  // R4 (Owner-Entscheidung 2026-10-22): sichtbarer Hinweis, wenn das
  // (einmalige) Kontingent erschöpft ist — vorher landete das nur in der Konsole.
  const [quotaNotice, setQuotaNotice] = useState(false);

  // Phase 1 (Owner-Freigabe 2026-11-11): Kanäle, deren Ergebnis die Prüfung
  // NICHT bestanden hat (Absage/unvollständig). Sie werden nicht als Erfolg
  // angezeigt, nicht gespeichert und können gezielt neu erzeugt werden.
  const [failedTypes, setFailedTypes] = useState<ContentType[]>([]);
  /** Kein KI-Anbieter eingerichtet (fehlender Schlüssel) — eigener Hinweis. */
  const [providerMissing, setProviderMissing] = useState(false);


  // ── Cycle loading messages ────────────────────────────────────────────────
  useEffect(() => {
    if (!isLoading) return;
    loadingIndexRef.current = 0;
    setLoadingMessage(LOADING_MESSAGES[0]);
    const interval = setInterval(() => {
      loadingIndexRef.current =
        (loadingIndexRef.current + 1) % LOADING_MESSAGES.length;
      setLoadingMessage(LOADING_MESSAGES[loadingIndexRef.current]);
    }, 2000);
    return () => clearInterval(interval);
  }, [isLoading, LOADING_MESSAGES]);

  // ── Elapsed timer while streaming ─────────────────────────────────────────
  useEffect(() => {
    if (!isLoading) return;
    streamStartRef.current = Date.now();
    setElapsedSecs(0);
    const interval = setInterval(() => {
      setElapsedSecs(Math.floor((Date.now() - streamStartRef.current) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, [isLoading]);

  // ── Auto-save draft to localStorage ───────────────────────────────────────
  const uid = user?.id ?? 'anonymous';
  const draftKey = `growimo_draft_${uid}`;

  // FIX-BLOCK 1 (2026-10-08): Rest-/Limit-Anzeige aus der einen DB-Quelle
  // (identisch zum Banner in src/components/UsageStatus.tsx).
  const { usage: serverUsage } = useServerUsage(user?.id);
  // Owner-Entscheidung 2026-10-22: Free = 3 Generierungen EINMALIG (kein
  // Monats-Reset). Nur Anzeige-Fallback — die Autorität ist der Server-Guard.
  const FREE_LIMIT_FALLBACK = 3;

  // Restore draft on mount
  useEffect(() => {
    let draftIdea: string | null = null;
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const draft = JSON.parse(raw);
        if (draft.productIdea) draftIdea = draft.productIdea;
        if (draft.tone) setTone(draft.tone);
        // Kachel-Vereinfachung 2026-10-05: alte Entwürfe können Typen ohne
        // sichtbare Kachel enthalten (trend_insight/marketing_analysis/
        // market_intelligence). Diese werden hier auf die 6 Kacheln kanonisiert,
        // damit Zähler, Kosten-Anzeige und generierte Ergebnisse deckungsgleich
        // bleiben (kein unsichtbarer Zusatzverbrauch).
        if (draft.selectedTypes?.length) {
          setSelectedTypes(normalizeStrategySelection(draft.selectedTypes));
        }
        if (draft.productDetails) setProductDetails(draft.productDetails);
        if (draft.showDetails) setShowDetails(draft.showDetails);
      }
    } catch {
      // Ignore parse errors
    }
    // Phase 1 (C3): Eine frisch mitgegebene Nutzeridee (?idea=, z. B. von einer
    // Dashboard-Karte) schlägt IMMER den gespeicherten Entwurf — der Entwurf
    // greift nur, wenn keine ?idea= vorliegt (src/lib/idea-priority.ts).
    const resolved = resolveInitialIdea(ideaParam, draftIdea);
    if (resolved.idea) setProductIdea(resolved.idea);
    // Teil A (Owner-Vorgabe 2026-11-12): Kommt der Nutzer über eine
    // Dashboard-Kachel (?type=pinterest|etsy), ist die passende Kachel
    // vorausgewählt. Der Klick auf „Erstellen" bleibt beim Nutzer.
    const preselected: ContentType | null =
      typeParam === 'pinterest' ? 'pinterest_pin' : typeParam === 'etsy' ? 'etsy_listing' : null;
    if (preselected) {
      setSelectedTypes((prev) => normalizeStrategySelection([...prev, preselected]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pre-select default tone + content types from settings (only when no draft)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) return; // a draft restores everything — don't override it
      const defaultTone = localStorage.getItem('growimo_default_tone');
      if (defaultTone && TONES.includes(defaultTone as (typeof TONES)[number])) {
        setTone((prev) => prev || defaultTone);
      }
      const defaultTypesRaw = localStorage.getItem('growimo_default_types');
      if (defaultTypesRaw) {
        const parsed = JSON.parse(defaultTypesRaw);
        if (Array.isArray(parsed)) {
          // Nur Typen mit sichtbarer Kachel übernehmen (siehe strategy-tiles.ts).
          const valid = normalizeStrategySelection(parsed);
          if (valid.length > 0) setSelectedTypes(valid);
        }
      }
    } catch {
      // ignore storage errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save draft as user types/selects
  useEffect(() => {
    if (step !== 1) return;
    try {
      const draft = {
        productIdea,
        tone,
        selectedTypes,
        productDetails,
        showDetails,
      };
      localStorage.setItem(draftKey, JSON.stringify(draft));
    } catch {
      // Ignore storage errors
    }
  }, [productIdea, tone, selectedTypes, productDetails, showDetails, step, draftKey]);

  // ── Toggle a strategy tile (Owner-Direktion 2026-10-05) ─────────────────────
  // Eine Kachel kann MEHRERE echte ContentTypes bündeln (z. B. „Content" =
  // SEO-Blog + E-Mail-Newsletter). `selectedTypes` bleibt ein reines
  // contentTypes-Array — Stream/Save/Usage-Zähler arbeiten unverändert, jeder
  // Typ zählt genau 1 Einheit (withGenerationGuard je Kanal).
  const toggleTile = useCallback((tile: StrategyTileConfig) => {
    setSelectedTypes((prev) => toggleStrategyTile(prev, tile));
  }, []);

  // ── Select all / clear all (alle 6 Kacheln) ────────────────────────────────
  const selectAll = useCallback(() => {
    setSelectedTypes(selectAllStrategyContentTypes());
  }, []);
  const clearSelection = useCallback(() => {
    setSelectedTypes([]);
  }, []);

  // ── Build additional context from product details ──────────────────────────
  const buildAdditionalContext = useCallback(() => {
    const f = productDetails;
    return [
      f.size && `Größe/Maße: ${f.size}`,
      f.material && `Material: ${f.material}`,
      f.targetAudience && `Zielgruppe: ${f.targetAudience}`,
      f.platform && `Verkaufsplattform: ${f.platform}`,
      f.style && `Stil: ${f.style}`,
      f.language && `Sprache: ${f.language}`,
      f.price && `Preis: ${f.price}`,
      f.shipping && `Versand: ${f.shipping}`,
      f.special && `Besonderheiten: ${f.special}`,
    ].filter(Boolean).join('\n');
  }, [productDetails]);

  // Stabilisierung Schritt 2, Punkt 4 — dieselben Angaben STRUKTURIERT als
  // declaredFacts: der Fakten-Check nutzt sie als erlaubte Werteliste (Maße,
  // Material, Preis, Versand, Besonderheiten). Ohne Eingaben bleibt es leer.
  const declaredFacts = useMemo(() => {
    const f = productDetails;
    const facts = {
      size: f.size.trim() || undefined,
      material: f.material.trim() || undefined,
      price: f.price.trim() || undefined,
      shipping: f.shipping.trim() || undefined,
      special: f.special.trim() || undefined,
    };
    const hasAny = Object.values(facts).some(Boolean);
    return hasAny ? facts : undefined;
  }, [productDetails]);

// ── Generate all selected content types ────────────────────────────────────
  // Phase 1 (Owner-Freigabe 2026-11-11): optional NUR bestimmte Kanäle erzeugen
  // — das ist der „Erneut generieren"-Weg nach einem Fehlversuch (kein zweiter
  // Verbrauch für Kanäle, die schon ein gutes Ergebnis haben).
  const handleGenerate = useCallback(async (onlyTypes?: ContentType[]) => {
    const targetTypes =
      Array.isArray(onlyTypes) && onlyTypes.length > 0 ? onlyTypes : selectedTypes;
    if (targetTypes.length === 0) return;

    const uid = user?.id ?? 'anonymous';
    setErrorMessage(null);
    setQuotaNotice(false);
    setFailedTypes([]);
    setProviderMissing(false);

    // Check usage limits
    // R4-Fix (2026-10-22): Der Client-Spiegel (`canGenerate`, gespeist aus dem
    // Server-Zähler via hydrateUsageFromServer) blockt den Lauf hier VOR dem
    // Request. Genau dadurch wurde der laufbezogene Banner (`quotaNotice`)
    // nie erreicht — der Nutzer sah nur den Upsell-Modal. Jeder Pfad, der in
    // „Kontingent erschöpft" endet, setzt jetzt den Banner; die Sperre selbst
    // bleibt unverändert Server-Sache (usage-guard, fail-closed).
    if (!canGenerate(uid)) {
      setQuotaNotice(true);
      setShowUpsell(true);
      return;
    }

    // Phase 1: Ein „Erneut generieren" NUR für fehlgeschlagene Kanäle behält die
    // bereits guten Ergebnisse auf dem Schirm und hängt die neuen an.
    const isRetry = Array.isArray(onlyTypes) && onlyTypes.length > 0;
    setIsLoading(true);
    setStep(2);
    if (!isRetry) {
      setResults([]);
      setSavedProjectId(null);
    }
    // Reset stream progress state (used by the stream path; harmless for legacy)
    setStepStatus({});
    setStreamOrder([]);
    setStreamTitles({});

    // Admin-Analytics MVP Phase 1 (additive): one started event per channel.
    // Channel list is derived from the types actually requested so it is also
    // available in the error path below (requests itself is built inside the
    // try block).
    const analyticsStart = Date.now();
    const analyticsChannels = targetTypes
      .map((ct) => analyticsChannelForContentType(ct))
      .filter((c): c is NonNullable<typeof c> => c !== null);
    try {
      for (const channel of analyticsChannels) {
        trackAnalytics('generation_started', { channel, status: 'started' });
      }
    } catch {
      // analytics must never surface errors
    }

    try {
      // Phase 1 (C1/C2): Der Markenblock wird NICHT mehr in die Produktidee
      // geklebt. Die Nutzereingabe bleibt der Gegenstand des Prompts; der
      // Markenkontext geht als eigener Abschnitt in `additionalContext` (mit
      // Vorrang-Regel für das Nutzerthema, siehe store/brand.ts).
      // AUSgeschaltetes Profil ⇒ getBrandContext() liefert '' (keine Wirkung).
      const brandContext = getBrandContext();

      const requests: ContentRequest[] = targetTypes.map((contentType) => ({
        contentType,
        // Roh — kein vorangestellter Markenblock mehr (Phase 1/C1).
        productIdea,
        tone: tone || undefined,
        additionalContext: [brandContext, buildAdditionalContext()].filter(Boolean).join('\n\n') || undefined,
        // Stabilisierung Schritt 2, Punkt 4: Produktdetails strukturiert mitgeben.
        declaredFacts,
      }));

      let generated: ContentResult[];
      // Phase 1: Kanäle, die der Server als fehlgeschlagen gemeldet hat.
      // MUSS ausserhalb des Stream-Zweigs stehen: die Vollständigkeitsprüfung
      // weiter unten liest diese Liste auch im Legacy-Zweig. Stand vorher
      // innerhalb des `if` und warf dort einen ReferenceError
      // („channelErrors is not defined") — nach der fertigen Generierung, also
      // NACH dem Verbrauch: Ergebnis verworfen, „Unbekannter Fehler", Einheit weg.
      const channelErrors: ContentType[] = [];
      if (isStreamGenerateEnabled()) {
        // ── Stream path (Phase 1): fetch POST /api/generate/stream, collect
        // `result` events incrementally, isolate per-channel `error` events.
        console.info('[new-project] streaming via /api/generate/stream at', new Date().toISOString());
        const collected: ContentResult[] = [];
        let streamFailed: string | null = null;
        for await (const event of readGenerateStream(requests)) {
          if (event.type === 'step' && event.stepId) {
            const stepId = event.stepId;
            if (event.status === 'running') {
              setStreamTitles((prev) =>
                prev[stepId] ? prev : { ...prev, [stepId]: event.title ?? stepId },
              );
              setStreamOrder((prev) => (prev.includes(stepId) ? prev : [...prev, stepId]));
              setStepStatus((prev) => ({ ...prev, [stepId]: { status: 'running' } }));
            } else if (event.status === 'done' || event.status === 'error') {
              setStepStatus((prev) => ({
                ...prev,
                [stepId]: { status: event.status as 'done' | 'error', durationMs: event.durationMs },
              }));
            }
          } else if (event.type === 'result' && event.result) {
            collected.push(event.result);
            // Show each finished channel immediately (progressive rendering).
            setResults((prev) => [...prev, event.result as ContentResult]);
          } else if (event.type === 'error' && event.stepId) {
            // Isolated: mark only this channel card, keep the rest running.
            // R4 (Owner 2026-10-22): Ein erschöpftes Kontingent darf nicht nur in
            // der Konsole landen — der Nutzer bekommt den sichtbaren Abo-Hinweis.
            if (event.code === 'USAGE_LIMIT' || isQuotaExhaustedMessage(event.message)) {
              setQuotaNotice(true);
            }
            // Fehlt der KI-Schlüssel, ist die Ursache NICHT die Eingabe des
            // Nutzers: eigener Hinweis statt „Kein brauchbares Ergebnis".
            // Technische Details bleiben in der Konsole (nächste Zeile).
            if (
              event.code === PROVIDER_NOT_CONFIGURED_CODE ||
              isProviderNotConfiguredMessage(event.message)
            ) {
              setProviderMissing(true);
            }
            // Phase 1: Der Kanal wird als fehlgeschlagen geführt (stepId =
            // "channel:<contentType>") — er erscheint NICHT als Erfolg und kann
            // gezielt neu erzeugt werden.
            const failedType = event.stepId.replace(/^channel:/, '') as ContentType;
            if (targetTypes.includes(failedType)) channelErrors.push(failedType);
            console.error('Channel generation failed (stream):', event.stepId, event.message);
          } else if (event.type === 'fatal') {
            streamFailed = event.message ?? 'Unbekannter Fehler';
            break;
          }
        }
        if (streamFailed) throw new Error(streamFailed);
        generated = collected;
        if (channelErrors.length > 0) setFailedTypes(channelErrors);
      } else {
        // ── Legacy path (unchanged): one ServerFn POST per channel, parallel.
        console.info('[new-project] calling generateContentServer at', new Date().toISOString());
        generated = await Promise.all(
          requests.map((req) => generateContentServer({ data: req })),
        ) as ContentResult[];

        setResults(generated);
      }

      // ── Phase 1 (Owner-Freigabe 2026-11-11): GATE STATT ANZEIGE ─────────────
      // 1) Vollständigkeitsprüfung: jeder angeforderte Kanal muss ein Ergebnis
      //    haben (vorher wurde das Projekt trotz fehlender Kanäle als
      //    `completed` gespeichert).
      // 2) Qualitätsprüfung im Client: ein Ergebnis, das die Prüfung nicht
      //    besteht (Absage/unvollständig), wird NIE grün angezeigt.
      const passed: ContentResult[] = [];
      const failed: ContentType[] = [...channelErrors];
      for (const req of requests) {
        const result = generated.find((r) => r.contentType === req.contentType);
        if (!result) {
          if (!failed.includes(req.contentType)) failed.push(req.contentType);
          continue;
        }
        const quality: QualityCheck = checkResultQuality(result.contentType, result);
        if (quality.ok) passed.push(result);
        else if (!failed.includes(req.contentType)) failed.push(req.contentType);
      }
      if (failed.length > 0) {
        console.warn('[new-project] Kanäle ohne brauchbares Ergebnis:', failed.join(','));
        setFailedTypes(failed);
        // Fehlgeschlagene Kanäle verschwinden aus der Anzeige (kein grüner
        // Status ohne bestandene Prüfung). Bereits gute Ergebnisse eines
        // früheren Laufs bleiben stehen.
        setResults((prev) => prev.filter((r) => !failed.includes(r.contentType)));
      }
      generated = passed;

      // Record this generation in usage tracking (nur wenn etwas entstanden ist)
      if (generated.length > 0) recordGeneration(uid);

      // Admin-Analytics MVP Phase 1 (additive): finished/done per channel —
      // Phase 1: NUR für Kanäle mit bestandener Prüfung. Fehlgeschlagene Kanäle
      // stehen als `error` (Server-Protokoll + Client-Klassifizierung), nicht
      // als `done`.
      try {
        const durationMs = Date.now() - analyticsStart;
        const doneChannels = generated
          .map((r) => analyticsChannelForContentType(r.contentType))
          .filter((c): c is NonNullable<typeof c> => c !== null);
        for (const channel of doneChannels) {
          trackAnalytics('generation_finished', { channel, status: 'done', durationMs });
        }
      } catch {
        // analytics must never surface errors
      }

      // Save to in-memory store — Phase 1: nur brauchbare Ergebnisse, und NICHT
      // als `completed`, wenn ein angeforderter Kanal fehlt (Vollständigkeit).
      const userId = user?.id ?? 'anonymous';
      const projectTitle =
        productIdea.length > 50
          ? productIdea.slice(0, 50) + '...'
          : productIdea;

      // Ein „Erneut generieren" für einzelne Kanäle legt kein zweites Projekt an,
      // wenn das Projekt bereits gespeichert ist.
      const shouldSave = generated.length > 0 && (!isRetry || !savedProjectId);
      if (shouldSave) {
        // Owner-Zusage 2026-11-13: „Ein Versuch ohne Ergebnis verbraucht
        // nichts" — und umgekehrt darf ein Fehler NACH der fertigen
        // Generierung das bezahlte Ergebnis nicht mehr wegwerfen. Das Speichern
        // hat seinen eigenen Fehlerpfad: schlägt es fehl, bleibt das Ergebnis
        // sichtbar (es steht bereits im State) und der Nutzer bekommt einen
        // echten Hinweis statt eines gelöschten Bildschirms.
        try {
          const saved = await saveProject(
            userId,
            {
              userId,
              title: projectTitle,
              productIdea,
              contentTypes: generated.map((r) => r.contentType),
              status: failed.length === 0 ? 'completed' : 'draft',
            },
            generated.map((r) => ({
              contentType: r.contentType,
              title: r.title,
              body: r.body,
              metadata: r.metadata,
            })),
          );
          setSavedProjectId(saved.id);
        } catch (saveError) {
          console.error('[new-project] saveProject failed:', saveError);
          setErrorMessage(
            saveError instanceof Error && saveError.message
              ? `${t.results_save_failed} ${saveError.message}`
              : t.results_save_failed,
          );
        }
      }

      // Track strategy creation
      try {
        trackEvent('strategy_created', {
          contentTypes: String(selectedTypes.length),
          channels: selectedTypes.join(','),
        });
      } catch { /* ignore analytics errors */ }

      // Clear draft after successful generation
      try { localStorage.removeItem(draftKey); } catch { /* ignore */ }

      // Fix 2026-10-05 (Befund A): Hier wurden nach `saveProject` zusätzlich
      // `marketing_analysis` und `market_intelligence` über
      // `generateContentServer` erzeugt. Jeder Aufruf läuft durch
      // `withGenerationGuard` und kostete damit eine Quota-Einheit (Free 5 /
      // Pro 200), obwohl die Ergebnisse NUR in den UI-State gehängt und NIE
      // gespeichert wurden (`saveProject` hatte bereits gelaufen, `contentTypes`
      // = gewählte Kanäle) — nach einem Reload waren sie weg.
      // Das verletzt das verbindliche Preismodell „Strategie-Paket = 1 pro Kanal".
      // Entfernt: ein Strategie-Lauf verbraucht jetzt exakt so viele Einheiten
      // wie gewählte Kanäle. Analyse/Market Intelligence bleiben als eigene,
      // separat angestoßene und gespeicherte Features unverändert bestehen.
    } catch (error) {
      console.error('Generation failed:', error);
      if (error instanceof Error) {
        console.error('Generation failed - message:', error.message);
        console.error('Generation failed - stack:', error.stack);
      }
      // TanStack Start server-fn errors often carry structured details in .cause/.data
      try {
        const detail: unknown =
          error && typeof error === 'object' && 'cause' in (error as object)
            ? (error as Record<string, unknown>).cause
            : undefined;
        const data: unknown =
          error && typeof error === 'object' && 'data' in (error as object)
            ? (error as Record<string, unknown>).data
            : undefined;
        if (detail !== undefined || data !== undefined) {
          console.error('Generation failed - structured detail:', JSON.stringify({ cause: detail, data }));
        } else {
          console.error('Generation failed - full error JSON:', JSON.stringify(error));
        }
      } catch (stringifyError) {
        console.error('Generation failed - could not stringify error:', stringifyError);
      }
      // Owner-Zusage 2026-11-13 (2): KEIN pauschales Loeschen mehr. Ein
      // Ergebnis, das der Server bereits geliefert hat, ist bezahlt und bleibt
      // sichtbar. Vorher raeumte `setResults([])` genau das weg — der Nutzer
      // sah nichts, die Einheit war aber weg (Echfall 19:08 UTC).
      // Owner-Zusage 2026-11-13 (3): die ECHTE Meldung anzeigen, nicht
      // „Unbekannter Fehler", wenn eine Meldung existiert.
      // R4 (Owner 2026-10-22): Kontingent-Fehler bekommen den sichtbaren
      // Abo-Hinweis statt einer Fehlermeldung.
      if (isProviderNotConfigured(error)) {
        // Ehrlich: hier ist der KI-Dienst nicht eingerichtet. Keine rohe
        // Servermeldung im UI — der i18n-Hinweis nennt Ursache und Betreiber-Weg.
        setProviderMissing(true);
        setErrorMessage(null);
      } else if (isQuotaExhaustedError(error)) {
        setQuotaNotice(true);
        setErrorMessage(null);
      } else {
        // Owner-Korrektur 2026-11-26: Die ROHE Browser-/Server-Meldung (z. B.
        // „network error") darf nicht mehr beim Nutzer landen. Jeder der drei
        // Fälle bekommt einen verständlichen deutschen Satz; der technische
        // Text bleibt in der Konsole und in der Fehleranalyse
        // (errorCategory/errorCode über classifyGenerationError).
        const errorClass = classifyGenerationError(error);
        const rawMessage = error instanceof Error ? error.message : '';
        const isConnectionLost =
          errorClass.category === 'network' ||
          /load failed|network connection was lost|network request failed/i.test(rawMessage);
        setErrorMessage(
          isConnectionLost
            ? t.gen_network_error
            : errorClass.category === 'timeout'
              ? t.gen_timeout_error
              : t.gen_unknown_error,
        );
      }
      // Admin-Analytics MVP Phase 1 (additive): finished/error per channel.
      // Phase Analytics-Erweiterung: EINE Klassifizierung für den gesamten
      // fehlgeschlagenen Lauf — alle Kanäle desselben Fehlers erhalten dieselbe
      // Kategorie/denselben Code (keine N-fachen Rateverfahren).
      try {
        const durationMs = Date.now() - analyticsStart;
        const cls = classifyGenerationError(error);
        for (const channel of analyticsChannels) {
          trackAnalytics('generation_finished', {
            channel,
            status: 'error',
            durationMs,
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
  }, [selectedTypes, productIdea, tone, user?.id, buildAdditionalContext, draftKey]);

  // ── Handle content improvement from analysis ────────────────────────────────
  const handleImproveResult = useCallback((contentType: ContentType, improvedResult: ContentResult) => {
    setResults((prev) =>
      prev.map((r) =>
        r.contentType === contentType && r.contentType !== 'marketing_analysis'
          ? { ...improvedResult }
          : r,
      ),
    );
  }, []);

  // ── Copy single result ─────────────────────────────────────────────────────
  const handleCopy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      return true;
    }
  }, []);

  // ── Copy all results as a formatted document ──────────────────────────────
  const handleCopyAll = useCallback(async () => {
    const allText = results
      .map((r) => {
        const config = getContentTypeConfig(r.contentType);
        return `${config?.icon ?? ''} **${r.title}**\n\n${r.body}`;
      })
      .join('\n\n---\n\n');

    const ok = await handleCopy(allText);
    if (ok) {
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 2000);
    }
  }, [results, handleCopy]);

  // ── Reset ──────────────────────────────────────────────────────────────────
  const handleReset = useCallback(() => {
    setStep(1);
    setProductIdea('');
    setTone('');
    setSelectedTypes([]);
    setResults([]);
    setIsLoading(false);
    setSavedProjectId(null);
    setErrorMessage(null);
    setStepStatus({});
    setStreamOrder([]);
    setStreamTitles({});
    setProductDetails({
      size: '', material: '', targetAudience: '', platform: '',
      style: '', language: 'Deutsch', price: '', shipping: '', special: '',
    });
    setShowDetails(false);
    try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
  }, [draftKey]);

  // ── Compute stats for results ──────────────────────────────────────────────
  const totalWords = results.reduce((sum, r) => sum + r.body.split(/\s+/).length, 0);
  const channelCount = results.length;
  const readTimeSeconds = Math.max(1, Math.round(totalWords / 200 * 60));

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div>
      {/* Step 1: Idea + Content Type Selection */}
      {step === 1 && (
        <Step1Strategy
          productIdea={productIdea}
          setProductIdea={setProductIdea}
          tone={tone}
          setTone={setTone}
          selectedTypes={selectedTypes}
          toggleTile={toggleTile}
          selectAll={selectAll}
          clearSelection={clearSelection}
          onGenerate={handleGenerate}
          productDetails={productDetails}
          setProductDetails={setProductDetails}
          showDetails={showDetails}
          setShowDetails={setShowDetails}
        />
      )}

      {/* Step 2: Results Dashboard */}
      {step === 2 && (
        <Step2Results
          isLoading={isLoading}
          loadingMessage={loadingMessage}
          selectedCount={strategyResultCount(selectedTypes)}
          results={results}
          productIdea={productIdea}
          tone={tone}
          channelCount={channelCount}
          totalWords={totalWords}
          readTimeSeconds={readTimeSeconds}
          copiedAll={copiedAll}
          savedProjectId={savedProjectId}
          errorMessage={errorMessage}
          failedTypes={failedTypes}
          providerMissing={providerMissing}
          onRetryFailed={() => handleGenerate(failedTypes)}
          stepStatus={stepStatus}
          streamOrder={streamOrder}
          streamTitles={streamTitles}
          elapsedSecs={elapsedSecs}
          onCopyAll={handleCopyAll}
          onReset={handleReset}
          onViewProject={() =>
            savedProjectId &&
            navigate({
              to: '/app/projects/$projectId',
              params: { projectId: savedProjectId },
            })
          }
          onDismissError={() => {
            setErrorMessage(null);
            setStep(1);
          }}
          onImproveResult={handleImproveResult}
        />
      )}

      {/* R4 (Owner-Entscheidung 2026-10-22): sichtbarer Kontingent-Hinweis im
          Strategie-/Paket-/Stream-Lauf (vorher nur Konsole). */}
      {quotaNotice && (
        <div
          role="status"
          aria-live="polite"
          className="mb-6 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-sm font-semibold text-amber-900">{t.quota_subscription_required}</p>
          <Link
            to="/app/pricing"
            className="inline-flex shrink-0 items-center justify-center rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-all hover:bg-amber-700"
          >
            {t.usage_banner_upgrade}
          </Link>
        </div>
      )}

      {/* Upsell Modal */}
      {showUpsell && (
        // FIX-BLOCK 1 (2026-10-08): Der Verbrauch in der Limit-Meldung kommt aus
        // der Server-Quelle (usage-guard → usage_monthly), nicht aus dem lokalen
        // Client-Zähler.
        <UpsellModal
          onClose={() => setShowUpsell(false)}
          used={serverUsage?.used ?? serverUsage?.limit ?? FREE_LIMIT_FALLBACK}
        />
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// Step 1: Create Marketing Strategy
// ═══════════════════════════════════════════════════════════════════════════════

function Step1Strategy({
  productIdea,
  setProductIdea,
  tone,
  setTone,
  selectedTypes,
  toggleTile,
  selectAll,
  clearSelection,
  onGenerate,
  productDetails,
  setProductDetails,
  showDetails,
  setShowDetails,
}: {
  productIdea: string;
  setProductIdea: (v: string) => void;
  tone: string;
  setTone: (v: string) => void;
  selectedTypes: ContentType[];
  toggleTile: (tile: StrategyTileConfig) => void;
  selectAll: () => void;
  clearSelection: () => void;
  onGenerate: () => void;
  productDetails: {
    size: string; material: string; targetAudience: string; platform: string;
    style: string; language: string; price: string; shipping: string; special: string;
  };
  setProductDetails: React.Dispatch<React.SetStateAction<{
    size: string; material: string; targetAudience: string; platform: string;
    style: string; language: string; price: string; shipping: string; special: string;
  }>>;
  showDetails: boolean;
  setShowDetails: (v: boolean) => void;
}) {
  const { t } = useTranslation();
  const canGen = productIdea.trim().length > 0 && selectedTypes.length > 0;
  // Owner-Regel 2026-11-23: derselbe Server-Wert wie Rest-Anzeige/Banner.
  const { user: costUser } = useUser();
  const costState = useCostState(costUser?.id);
  // Kachel-Zähler: „Kacheln ausgewählt" (0–6, sichtbare Auswahl) und
  // „Ergebnisse" (= Generierungen = Usage-Einheiten) werden getrennt angezeigt
  // — sonst wäre „2 von 6 · 2 Ergebnisse" bei der Content-Kachel nicht
  // nachvollziehbar (1 Kachel, 2 Ergebnisse).
  const selectedTiles = selectedStrategyTileCount(selectedTypes);
  const resultCount = strategyResultCount(selectedTypes);

  const updateDetail = (field: string, value: string) => {
    setProductDetails((prev) => ({ ...prev, [field]: value }));
  };

  const detailFields = [
    { key: 'size', label: t.strategy_details_size, placeholder: t.strategy_details_size_ph },
    { key: 'material', label: t.strategy_details_material, placeholder: t.strategy_details_material_ph },
    { key: 'targetAudience', label: t.strategy_details_audience, placeholder: t.strategy_details_audience_ph },
    { key: 'platform', label: t.strategy_details_platform, placeholder: t.strategy_details_platform_ph },
    { key: 'style', label: t.strategy_details_style, placeholder: t.strategy_details_style_ph },
    { key: 'language', label: t.strategy_details_language, placeholder: 'Deutsch', type: 'select', options: ['Deutsch', 'English', 'Français', 'Español', 'Italiano', 'Nederlands', 'Polski', 'Svenska', 'Norsk', 'Dansk'] },
    { key: 'price', label: t.strategy_details_price, placeholder: t.strategy_details_price_ph },
    { key: 'shipping', label: t.strategy_details_shipping, placeholder: t.strategy_details_shipping_ph },
    { key: 'special', label: t.strategy_details_special, placeholder: t.strategy_details_special_ph },
  ];

  return (
    <div className="mx-auto max-w-4xl animate-fadeIn">
      {/* Hero header */}
      <div className="mb-8 text-center">
        <h1 className="text-3xl font-extrabold text-gray-900 sm:text-4xl">
          {t.strategy_title}
        </h1>
        <p className="mt-3 text-lg text-gray-500">
          {t.strategy_subtitle}
        </p>
      </div>

      {/* Product idea input */}
      <div className="mb-8 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <label
          htmlFor="product-idea"
          className="mb-2 block text-sm font-semibold text-gray-700"
        >
          {t.strategy_idea_label}
        </label>
        <BrandBadge />
        <div className="mt-2">
          <textarea
          id="product-idea"
          value={productIdea}
          onChange={(e) => setProductIdea(e.target.value)}
          placeholder={t.strategy_idea_placeholder}
          rows={4}
          className="w-full resize-none rounded-xl border border-gray-200 px-4 py-3 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        />
        </div>

        {/* Tone selector */}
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
      </div>

      {/* ── Product Details (collapsible) ─────────────────────────────────── */}
      <div className="mb-8">
        {!showDetails ? (
          <button
            type="button"
            onClick={() => setShowDetails(true)}
            className="flex w-full items-center gap-2 rounded-xl border border-dashed border-gray-200 bg-gray-50 px-5 py-3 text-sm text-gray-500 transition-all hover:border-blue-300 hover:bg-blue-50/30 hover:text-blue-600"
          >
            <span className="text-base">➕</span>
            <span>{t.strategy_product_details_add}</span>
          </button>
        ) : (
          <div className="rounded-2xl border border-blue-200 bg-gradient-to-br from-blue-50/40 to-purple-50/40 p-6 shadow-sm">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-blue-800">
                {t.strategy_product_details_title}
              </h3>
              <button
                type="button"
                onClick={() => setShowDetails(false)}
                className="text-xs font-medium text-gray-400 hover:text-gray-600 transition-colors"
              >
                {t.strategy_product_details_hide}
              </button>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {detailFields.map((field) => (
                <div key={field.key}>
                  <label className="mb-1.5 block text-xs font-medium text-gray-600">
                    {field.label}
                  </label>
                  {'type' in field && field.type === 'select' ? (
                    <select
                      value={productDetails[field.key as keyof typeof productDetails]}
                      onChange={(e) => updateDetail(field.key, e.target.value)}
                      className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    >
                      {(field.options ?? []).map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={productDetails[field.key as keyof typeof productDetails]}
                      onChange={(e) => updateDetail(field.key, e.target.value)}
                      placeholder={field.placeholder}
                      className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 transition-all focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Content type selection */}
      <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold text-gray-900">
              {t.strategy_select_types}
            </h3>
            <p className="text-sm text-gray-500">
              {t.strategy_select_types_desc}{' '}
              {resultCount > 0 && (
                <span className="font-medium text-blue-600">
                  {t.strategy_tiles_selected
                    .replace('%d', String(selectedTiles))
                    .replace('%d', String(STRATEGY_TILE_COUNT))}
                  {' · '}
                  {resultCount === 1
                    ? t.strategy_results_singular.replace('%d', '1')
                    : t.strategy_results_plural.replace('%d', String(resultCount))}
                </span>
              )}
            </p>
          </div>
          {/* Quick-toggle links */}
          <div className="flex items-center gap-3 text-sm">
            <button
              type="button"
              onClick={selectAll}
              className="font-medium text-blue-600 hover:text-blue-800 transition-colors"
            >
              {t.strategy_select_all}
            </button>
            <span className="text-gray-300">|</span>
            <button
              type="button"
              onClick={clearSelection}
              className="font-medium text-gray-400 hover:text-gray-600 transition-colors"
            >
              {t.strategy_clear_selection}
            </button>
          </div>
        </div>

        {/* Kachel-Auswahl — Teil A (Owner-Vorgabe 2026-11-12): mobil einspaltig,
            ab sm drei Spalten (drei Kernfunktionen, klare Hierarchie).
            `data-strategy-tiles` dient als Bundle-Proof. */}
        <div
          data-strategy-tiles={STRATEGY_TILES_MARKER}
          data-strategy-tile-count={STRATEGY_TILE_COUNT_ALL}
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          {STRATEGY_TILE_CONFIG.map((tile) => {
            const isSelected = isStrategyTileSelected(tile, selectedTypes);
            const tileResults = strategyTileResultCount(tile);
            return (
              <button
                key={tile.key}
                type="button"
                data-strategy-tile={tile.key}
                aria-pressed={isSelected}
                onClick={() => toggleTile(tile)}
                className={`relative flex flex-col items-center gap-1.5 rounded-xl border-2 p-4 text-center transition-all hover:-translate-y-0.5 ${
                  isSelected
                    ? 'border-blue-500 bg-blue-50 shadow-md'
                    : 'border-gray-200 bg-white hover:border-gray-200 hover:shadow-sm'
                }`}
              >
                {isSelected && (
                  <span className="absolute top-2 right-2 flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 text-xs text-white">
                    ✓
                  </span>
                )}
                <span className="text-2xl">{tile.icon}</span>
                <span
                  className={`text-xs font-semibold leading-tight ${
                    isSelected ? 'text-blue-700' : 'text-gray-700'
                  }`}
                >
                  {t[tile.labelKey]}
                </span>
                <span className="text-[10px] leading-tight text-gray-400 line-clamp-2">
                  {t[tile.descKey]}
                </span>
                {tileResults > 1 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      isSelected ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-500'
                    }`}
                  >
                    {t.strategy_results_plural.replace('%d', String(tileResults))}
                  </span>
                )}
              </button>
            );
          })}
          {/* Phase 1 (Owner-Freigabe 2026-11-11): dritte Kachel = TikTok. Sie
              generiert hier nichts, sondern fuehrt in das bestehende
              TikTok-Modul (Skript mit Zeitangaben, kein Video). */}
          {STRATEGY_LINK_TILES.map((tile) => (
            <Link
              key={tile.key}
              to={tile.href}
              data-strategy-tile-link={tile.key}
              className="relative flex flex-col items-center gap-1.5 rounded-xl border-2 border-gray-200 bg-white p-4 text-center transition-all hover:-translate-y-0.5 hover:shadow-sm"
            >
              <span className="text-2xl">{tile.icon}</span>
              <span className="text-xs font-semibold leading-tight text-gray-700">
                {t[tile.labelKey]}
              </span>
              <span className="text-[10px] leading-tight text-gray-400 line-clamp-2">
                {t[tile.descKey]}
              </span>
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-semibold text-gray-500">
                {t.strategy_open_module}
              </span>
            </Link>
          ))}
        </div>

        {/* FIX-BLOCK 5 (Owner-Entscheidung 2026-10-08, Punkt M4): Produktversprechen
            präzisiert — der reine Kachel-Lauf liefert Inhalt + Aktionsplan; der
            0–100-Score mit konkreten Verbesserungen kommt über die Entscheidungs-
            Ebene (A/B-Varianten / Verbessern). Reine Beschriftung, keine
            Funktionsänderung. */}
        {/* Teil A (A8): Der Score-Umfangshinweis beschreibt die Strategie-
            Bewertung (0–100-Score, A/B-Varianten). Im Drei-Funktionen-Konzept
            greift er nicht — per Flag ausgeblendet, Text bleibt erhalten. */}
        {SHOW_STRATEGY_SCORE_TEXTS && (
          <p
            data-testid="strategy-score-scope-note"
            className="mt-6 rounded-xl border border-blue-100 bg-blue-50/60 px-4 py-3 text-xs leading-relaxed text-gray-600"
          >
            {t.strategy_score_scope_note}
          </p>
        )}

        {/* Generate CTA + transparente Ergebnis-/Kosten-Anzeige */}
        <div className="mt-8 flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={onGenerate}
            disabled={!canGen || costState.blocked}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-8 py-4 text-base font-semibold text-white shadow-lg shadow-blue-200 transition-all hover:from-blue-700 hover:to-purple-700 hover:shadow-xl hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0"
          >
            {/* Phase 1: eigener Button-Text je Bereich (Pinterest/Etsy). */}
            {selectedTypes.length === 1 && selectedTypes[0] === 'pinterest_pin'
              ? t.strategy_create_btn_pinterest
              : selectedTypes.length === 1 && selectedTypes[0] === 'etsy_listing'
                ? t.strategy_create_btn_etsy
                : t.strategy_create_btn}
          </button>
          <CostHintView
            state={costState}
            units={Math.max(1, resultCount)}
            testId="strategy-cost-hint"
          />
          {resultCount > 0 && (
            <p className="text-xs font-medium text-gray-500">
              {resultCount === 1
                ? t.strategy_cta_results_singular.replace('%d', '1')
                : t.strategy_cta_results_plural.replace('%d', String(resultCount))}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// Step 2: Results Dashboard
// ═══════════════════════════════════════════════════════════════════════════════

function Step2Results({
  isLoading,
  loadingMessage,
  selectedCount,
  results,
  productIdea,
  tone,
  channelCount,
  totalWords,
  readTimeSeconds,
  copiedAll,
  savedProjectId,
  errorMessage,
  failedTypes,
  providerMissing,
  onRetryFailed,
  stepStatus,
  streamOrder,
  streamTitles,
  elapsedSecs,
  onCopyAll,
  onReset,
  onViewProject,
  onDismissError,
  onImproveResult,
}: {
  isLoading: boolean;
  loadingMessage: string;
  selectedCount: number;
  results: ContentResult[];
  productIdea: string;
  tone: string;
  channelCount: number;
  totalWords: number;
  readTimeSeconds: number;
  copiedAll: boolean;
  savedProjectId: string | null;
  errorMessage: string | null;
  /** Phase 1: Kanäle ohne brauchbares Ergebnis (Absage/unvollständig/fehlend). */
  failedTypes: ContentType[];
  /** Kein KI-Anbieter eingerichtet (fehlender Schlüssel) — eigener Hinweis. */
  providerMissing: boolean;
  /** Phase 1: „Erneut generieren" — nur für die fehlgeschlagenen Kanäle. */
  onRetryFailed: () => void;
  stepStatus: Record<string, StreamStepState>;
  streamOrder: string[];
  streamTitles: Record<string, string>;
  elapsedSecs: number;
  onCopyAll: () => void;
  onReset: () => void;
  onViewProject: () => void;
  onDismissError: () => void;
  onImproveResult: (contentType: ContentType, result: ContentResult) => void;
}) {
  const { t, locale } = useTranslation();
  const toneLabel = tone
    ? tone.charAt(0).toUpperCase() + tone.slice(1)
    : null;

  return (
    <div className="mx-auto max-w-4xl animate-fadeIn">
      {/* Loading state: stream progress (Phase 1) or legacy spinner */}
      {isLoading && (
        streamOrder.length > 0 ? (
          <StreamProgressPanel
            streamOrder={streamOrder}
            streamTitles={streamTitles}
            stepStatus={stepStatus}
            elapsedSecs={elapsedSecs}
            results={results}
            productIdea={productIdea}
            savedProjectId={savedProjectId}
            onImproveResult={onImproveResult}
            onViewProject={onViewProject}
          />
        ) : (
          <div className="flex flex-col items-center justify-center py-16">
            <div className="relative mb-6">
              <div className="h-16 w-16 animate-spin rounded-full border-4 border-blue-200 border-t-blue-600" />
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="text-xl">✨</span>
              </div>
            </div>
            <p className="animate-pulse text-sm font-medium text-gray-600">
              {loadingMessage}
            </p>
            <p className="mt-2 text-xs text-gray-400">
              {t.loading_generating_count.replace('%d', String(selectedCount))}
            </p>
          </div>
        )
      )}

      {/* Error message */}
      {!isLoading && errorMessage && (
        <div className="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-4 text-sm text-red-800">
          <p className="font-semibold">{t.results_generation_failed}</p>
          <p className="mt-1">{errorMessage}</p>
          <button
          onClick={onDismissError}
          className="mt-3 text-sm font-medium text-red-700 underline hover:text-red-900"
          >
          {t.common_retry}
          </button>
        </div>
      )}

      {/* Phase 1 (Owner-Freigabe 2026-11-11): KEIN grüner Status ohne bestandene
          Prüfung. Kanäle ohne brauchbares Ergebnis werden hier ehrlich benannt
          und können gezielt neu erzeugt werden (nur diese Kanäle — kein zweiter
          Verbrauch für bereits gute Ergebnisse). */}
      {!isLoading && failedTypes.length > 0 && !providerMissing && (
        <div
          role="alert"
          data-testid="quality-failed-banner"
          className="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-4 text-sm text-red-800"
        >
          <p className="font-semibold">{t.results_quality_failed_title}</p>
          <p className="mt-1">
            {t.results_quality_failed_body.replace(
              '%s',
              failedTypes
                .map((ct) => getContentTypeConfig(ct)?.label ?? ct)
                .join(', '),
            )}
          </p>
          <button
            type="button"
            onClick={onRetryFailed}
            className="mt-3 inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-all hover:bg-red-700"
          >
            🔄 {t.results_retry_failed}
          </button>
        </div>
      )}

      {/* Kein KI-Anbieter eingerichtet (2026-11-17): Der Nutzer bekam hier
          bisher „Kein brauchbares Ergebnis" und musste annehmen, sein Prompt
          sei schuld. Jetzt: Ursache im Klartext, Betreiber-Hinweis als eigene
          Zeile, technische Details weiterhin nur in der Konsole. */}
      {!isLoading && providerMissing && (
        <div
          role="alert"
          data-testid="provider-missing-banner"
          className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-4 text-sm text-amber-900"
        >
          <p className="font-semibold">{t.results_provider_missing_title}</p>
          <p className="mt-1">{t.results_provider_missing_body}</p>
          <p className="mt-2 rounded-lg bg-amber-100/70 px-3 py-2 text-xs text-amber-900">
            {t.results_provider_missing_operator_hint}
          </p>
        </div>
      )}

      {/* Results */}
      {/* Fix 2026-10-05 (Befund B): Die Bedingung verlangte zusätzlich
          `streamOrder.length === 0`. Im Stream-Pfad (Default, localStorage-Flag
          `growimo_stream_generate`) füllt der Fortschritts-Panel `streamOrder`
          und wird nach Abschluss NICHT geleert; der Fortschritts-Panel selbst
          rendert aber nur solange `isLoading` true ist. Ergebnis: Nach jedem
          Stream-Lauf war `isLoading=false`, `results` gefüllt, `streamOrder`
          nicht leer — also wurde WEDER der Fortschritts-Panel NOCH die
          Ergebnisliste gerendert (leere Seite, nur Navigation + Zähler).
          Der Fortschritts-Panel ist ohnehin durch `isLoading` abgedeckt, die
          Zusatzbedingung war ein Überrest und ist hier entfernt. */}
      {!isLoading && results.length > 0 && (
        <>
          {/* Consistency header */}
          <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-blue-100 bg-blue-50/50 px-5 py-3">
            <span className="text-sm text-gray-600">
              {t.results_consistency_prefix}
              <span className="font-semibold text-gray-900">
                "{productIdea.length > 80
                  ? productIdea.slice(0, 80) + '...'
                  : productIdea}"
              </span>
            </span>
            {toneLabel && (
              <span className="inline-flex items-center rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-700">
                {t.results_tone_label.replace('%s', toneLabel)}
              </span>
            )}
          </div>


          {/* Header: title + stats + actions */}
          <div className="mb-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-gray-900">
                  {productIdea.length > 60
                    ? productIdea.slice(0, 60) + '...'
                    : productIdea}
                </h2>
                <p className="mt-0.5 text-sm text-gray-500">
                  {formatDate(new Date(), locale)}
                </p>
              </div>
              <button
                type="button"
                onClick={onCopyAll}
                className="inline-flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition-all hover:bg-gray-50"
              >
                {copiedAll ? (
                  <>
                    <svg
                      className="h-4 w-4 text-emerald-500"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M5 13l4 4L19 7"
                      />
                    </svg>
                    {t.results_all_copied}
                  </>
                ) : (
                  <>
                    <svg
                      className="h-4 w-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={1.5}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
                      />
                    </svg>
                    {t.common_copy_all}
                  </>
                )}
              </button>
            </div>

            {/* Stats bar */}
            <div className="mt-4 flex flex-wrap gap-4">
              <StatBadge
                icon="📡"
                label={channelCount === 1
                  ? t.results_channel_count.replace('%d', String(channelCount))
                  : t.results_channel_count_plural.replace('%d', String(channelCount))}
              />
              <StatBadge
                icon="📝"
                label={t.results_words.replace('%s', totalWords.toLocaleString())}
              />
              <StatBadge
                icon="⏱️"
                label={t.results_read_time.replace('%d', String(readTimeSeconds))}
              />
            </div>
          </div>

          {/* Accordion results */}
          <AccordionResults
            results={results}
            productIdea={productIdea}
            savedProjectId={savedProjectId}
            onImproveResult={onImproveResult}
            onViewProject={onViewProject}
          />

          {/* Actions footer */}
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-200 transition-all hover:from-blue-700 hover:to-purple-700 hover:shadow-xl hover:-translate-y-0.5"
            >
              <svg
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 4v16m8-8H4"
                />
              </svg>
              {t.results_new}
            </button>
            {savedProjectId && (
              <button
                type="button"
                onClick={onViewProject}
                className="inline-flex items-center gap-2 rounded-xl border border-blue-300 bg-white px-6 py-3 text-sm font-semibold text-blue-700 shadow-sm transition-all hover:bg-blue-50 hover:shadow-md"
              >
                <svg
                  className="h-4 w-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"
                  />
                </svg>
                {t.results_view_project}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ── Stat badge ────────────────────────────────────────────────────────────────

function StatBadge({ icon, label }: { icon: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-600">
      <span>{icon}</span>
      {label}
    </span>
  );
}

// ── Accordion results (single-open) ──────────────────────────────────────────

function AccordionResults({
  results,
  productIdea,
  savedProjectId,
  onImproveResult,
  onViewProject,
}: {
  results: ContentResult[];
  productIdea: string;
  savedProjectId: string | null;
  onImproveResult: (contentType: ContentType, result: ContentResult) => void;
  onViewProject: () => void;
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  const { t } = useTranslation();
  const { user } = useUser();

  // Load all projects from PostgreSQL for cross-project intelligence
  const [allProjects, setAllProjects] = useState<Project[]>([]);
  useEffect(() => {
    let cancelled = false;
    getProjectsByUser(user?.id ?? 'anonymous')
      .then((projects) => {
        if (!cancelled) setAllProjects(projects);
      })
      .catch((err) => {
        console.error('Failed to load projects for intelligence:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  // Find market intelligence content if it exists
  const marketIntelResult = results.find((r) => r.contentType === 'market_intelligence') ?? null;

  return (
    <div className="space-y-3">
      {results.map((result, idx) => {
        const config = getContentTypeConfig(result.contentType);
        const isOpen = openIndex === idx;
        const isAnalysis = result.contentType === 'marketing_analysis';
        const isMarketIntel = result.contentType === 'market_intelligence';

        // Market Intelligence is rendered inside AnalysisDashboard — skip standalone accordion
        if (isMarketIntel) return null;
        // Prefill bridge — same logic as the project detail page (ContentCard) so the
        // Image Studio opens pre-filled with the AI image prompt from this result.
        // Stabilisierung Schritt 4 (Punkt 6): Der Strategie-Einstieg gibt wie
        // der Paket-Flow vollen Kontext mit (Produktidee, Markenprofil, Projekt
        // sobald gespeichert, Herkunft 'strategy'). Ohne gespeichertes Projekt
        // bleibt es beim bisherigen Verhalten (nur Prompt + Format).
        const strategyImage = extractStrategyImage(result.body, result.contentType, {
          projectId: savedProjectId ?? '',
          productIdea,
          brandInfo: formatStrategyBrandContext(getBrandProfile()),
          source: 'strategy',
        });
        const openImageStudio = () => {
          if (!strategyImage) return;
          saveStrategyPrefill(strategyImage);
          window.location.href = '/app/image-studio?fromStrategy=1';
        };

        const cardClasses = isAnalysis
          ? 'overflow-hidden rounded-xl border border-blue-300 bg-gradient-to-r from-blue-50 to-purple-50 shadow-sm transition-all hover:shadow-md'
          : 'overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm transition-all hover:shadow-md';

        const headerClasses = isAnalysis
          ? 'flex w-full items-center gap-3 px-5 py-4 text-left transition-colors hover:bg-blue-100/50'
          : 'flex w-full items-center gap-3 px-5 py-4 text-left transition-colors hover:bg-gray-50';

        return (
          <div
            key={result.contentType + '-' + idx}
            className={cardClasses}
          >
            {/* Accordion header */}
            <button
              type="button"
              onClick={() => setOpenIndex(isOpen ? null : idx)}
              className={headerClasses}
            >
              <span className="flex-shrink-0 text-xl">
                {config?.icon ?? '📄'}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-gray-900">
                  {config?.label ?? result.contentType}
                </p>
                <p className="truncate text-xs text-gray-500">{result.title}</p>
              </div>
              {isAnalysis && (
                <span className="inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">
                  ⭐
                </span>
              )}
              {/* Phase 1 (Owner-Freigabe 2026-11-11): GATE STATT ANZEIGE — das
                  grüne „Generiert" erscheint nur noch, wenn das Ergebnis die
                  Prüfung besteht. Vorher stand es bedingungslos an jedem
                  Ergebnisobjekt (Echfall 11.11.: Absage mit grünem Status). */}
              {checkResultQuality(result.contentType, result).ok ? (
                <span className="inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                  <svg
                    className="h-3 w-3"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2.5}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M5 13l4 4L19 7"
                    />
                  </svg>
                  {t.results_generated_badge}
                </span>
              ) : (
                <span
                  data-testid="result-incomplete-badge"
                  className="inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700"
                >
                  ⚠️ {t.results_incomplete_badge}
                </span>
              )}
              <svg
                className={`h-4 w-4 flex-shrink-0 text-gray-400 transition-transform duration-200 ${
                  isOpen ? 'rotate-180' : ''
                }`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M19 9l-7 7-7-7"
                />
              </svg>
            </button>

            {/* Accordion body */}
            <div
              className={`grid transition-all duration-300 ease-in-out ${
                isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
              }`}
            >
              <div className="overflow-hidden">
                <div className={`px-5 py-4 ${isAnalysis ? 'border-t border-blue-200 bg-white/60' : 'border-t border-gray-100'}`}>
                  {isAnalysis ? (
                    <AnalysisDashboard
                      data={result}
                      allResults={results.filter(r => r.contentType !== 'marketing_analysis' && r.contentType !== 'market_intelligence')}
                      productIdea={productIdea}
                      projectId={savedProjectId}
                      onContentImproved={onImproveResult}
                      marketIntelligenceContent={marketIntelResult}
                      allProjects={allProjects}
                    />
                  ) : (
                    <>
                      <h4 className="mb-2 text-base font-bold text-gray-900">
                        {result.title}
                      </h4>
                      <pre className="whitespace-pre-wrap text-sm leading-relaxed text-gray-700 font-sans">
                        {result.body}
                      </pre>
                      {strategyImage && (
                        <div className="mt-5 rounded-xl border border-blue-100 bg-blue-50/60 p-4">
                          <button
                            type="button"
                            onClick={openImageStudio}
                            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-5 py-3 text-sm font-bold text-white shadow-md transition hover:opacity-95 hover:shadow-lg"
                          >
                            🎨 {t.image_studio_create_from_strategy}
                          </button>
                          <p className="mt-2 text-xs text-blue-700">{t.image_studio_create_from_strategy_hint}</p>
                        </div>
                      )}
                    </>
                  )}

                  {!isAnalysis && (
                    <div className="mt-4 flex justify-end">
                      <CopyButton text={result.body} />
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })}
      {savedProjectId && (
        <div className="mt-8 flex justify-center">
          <button
            type="button"
            onClick={onViewProject}
            className="inline-flex items-center gap-2 rounded-xl border border-blue-300 bg-white px-6 py-3 text-sm font-semibold text-blue-700 shadow-sm transition-all hover:bg-blue-50 hover:shadow-md"
          >
            <svg
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.5}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"
              />
            </svg>
            {t.results_view_project}
          </button>
        </div>
      )}
    </div>
  );
}

// ── Copy button (reusable) ────────────────────────────────────────────────────

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const { t } = useTranslation();

  const handleClick = useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [text]);

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all ${
        copied
          ? 'bg-emerald-50 text-emerald-700'
          : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
      }`}
    >
      {copied ? (
        <>
          <svg
            className="h-3.5 w-3.5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M5 13l4 4L19 7"
            />
          </svg>
          {t.common_copied}
        </>
      ) : (
        <>
          <svg
            className="h-3.5 w-3.5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={1.5}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
            />
          </svg>
          {t.common_copy}
        </>
      )}
    </button>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// Upsell Modal
// ═══════════════════════════════════════════════════════════════════════════════

function UpsellModal({
  onClose,
  used,
}: {
  onClose: () => void;
  /** Verbrauchte Einheiten dieses Monats (Server-Zähler). */
  used: number;
}) {
  const { t } = useTranslation();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div className="mx-4 w-full max-w-md animate-fadeIn rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 text-2xl">
          ⚡
        </div>
        <h3 className="mt-4 text-center text-lg font-bold text-gray-900">
          {t.usage_limit_title}
        </h3>
        <p className="mt-2 text-center text-sm text-gray-500">
          {t.usage_limit_desc.replace('%d', String(used))}
        </p>
        <div className="mt-6 space-y-3">
          <Link
            to="/app/pricing"
            onClick={onClose}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-200 transition-all hover:from-blue-700 hover:to-purple-700"
          >
            <svg
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M13 10V3L4 14h7v7l9-11h-7z"
              />
            </svg>
            {t.usage_limit_cta}
          </Link>
          <Link
            to="/app/billing"
            onClick={onClose}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3 text-sm font-semibold text-blue-700 transition-all hover:bg-blue-100"
          >
            {t.usage_limit_bildpaket_cta}
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-5 py-3 text-sm font-semibold text-gray-700 transition-all hover:bg-gray-50"
          >
            {t.usage_limit_later}
          </button>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// StreamProgressPanel (Phase 1): per-channel progress bar + incremental results
// ═══════════════════════════════════════════════════════════════════════════════

function StreamProgressPanel({
  streamOrder,
  streamTitles,
  stepStatus,
  elapsedSecs,
  results,
  productIdea,
  savedProjectId,
  onImproveResult,
  onViewProject,
}: {
  streamOrder: string[];
  streamTitles: Record<string, string>;
  stepStatus: Record<string, StreamStepState>;
  elapsedSecs: number;
  results: ContentResult[];
  productIdea: string;
  savedProjectId: string | null;
  onImproveResult: (contentType: ContentType, result: ContentResult) => void;
  onViewProject: () => void;
}) {
  const { t } = useTranslation();
  const doneCount = streamOrder.filter((id) => stepStatus[id]?.status === 'done').length;
  const channelIcon = (stepId: string): string => {
    const ct = stepId.startsWith('channel:') ? stepId.slice('channel:'.length) : stepId;
    return getContentTypeConfig(ct as ContentType)?.icon ?? '📄';
  };

  return (
    <div className="mx-auto max-w-4xl">
      {/* Progress header */}
      <div className="mb-4 rounded-2xl border border-blue-100 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-blue-200 border-t-blue-600" />
            <p className="text-sm font-semibold text-gray-900">
              {t.stream_channels_done
                .replace('%d', String(doneCount))
                .replace('%d', String(streamOrder.length))}
            </p>
          </div>
          <p className="text-xs text-gray-400">
            {t.stream_elapsed.replace('%d', String(elapsedSecs))}
          </p>
        </div>
        {/* Overall progress bar */}
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-100">
          <div
            className="h-full rounded-full bg-gradient-to-r from-blue-500 to-purple-600 transition-all duration-500"
            style={{ width: `${streamOrder.length > 0 ? Math.round((doneCount / streamOrder.length) * 100) : 0}%` }}
          />
        </div>
        {/* Per-channel rows */}
        <ul className="mt-4 space-y-2">
          {streamOrder.map((stepId) => {
            const st = stepStatus[stepId];
            const title = streamTitles[stepId] ?? stepId;
            const isDone = st?.status === 'done';
            const isError = st?.status === 'error';
            const secs = st?.durationMs != null ? Math.round(st.durationMs / 1000) : null;
            return (
              <li
                key={stepId}
                className="flex items-center gap-3 rounded-xl bg-gray-50 px-3 py-2 text-sm"
              >
                <span className="flex-shrink-0 text-lg">{channelIcon(stepId)}</span>
                <span className="min-w-0 flex-1 truncate font-medium text-gray-800">
                  {title}
                </span>
                {isDone && (
                  <span className="flex flex-shrink-0 items-center gap-1.5 text-xs text-emerald-700">
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-[10px] text-white">✓</span>
                    {secs != null ? t.stream_step_done.replace('%d', String(secs)) : '✓'}
                  </span>
                )}
                {isError && (
                  <span className="flex flex-shrink-0 items-center gap-1.5 text-xs font-medium text-amber-700">
                    <span>⚠</span>
                    {t.stream_step_error}
                  </span>
                )}
                {!isDone && !isError && (
                  <span className="flex flex-shrink-0 items-center gap-1.5 text-xs text-gray-500">
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-blue-200 border-t-blue-600" />
                    {t.stream_step_running}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* Incrementally finished channels render immediately (accordion) */}
      {results.length > 0 && (
        <AccordionResults
          results={results}
          productIdea={productIdea}
          savedProjectId={savedProjectId}
          onImproveResult={onImproveResult}
          onViewProject={onViewProject}
        />
      )}
    </div>
  );
}
