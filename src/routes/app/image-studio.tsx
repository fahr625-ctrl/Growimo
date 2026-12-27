import { seoHead } from "~/lib/seo";
import { createFileRoute, Link } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { useEffect, useRef, useState } from 'react';
import { useUser } from '@clerk/clerk-react';
import { ProtectedRoute } from '~/components/ProtectedRoute';
import { useTranslation } from '~/i18n';
import { trackAnalytics } from '~/lib/analytics-client';
import { classifyGenerationError } from '~/lib/analytics-error';
import { track } from '~/lib/tracking-client';
import { getProjectsByUser, type Project } from '~/store/projects';
import { isImageAspectRatio, type GeneratedImage, type ImageAspectRatio } from '~/ai/image-providers/types';
import { readStrategyPrefill, type StrategyImagePayload } from '~/lib/strategy-image';
import { getBrandProfile } from '~/store/brand';
import { contentTypeLabel, contentTypesForRatio } from '~/lib/content-types';
import {
  composeStrategyStudioPrompt,
  composeTextOverlayInstructions,
  formatStrategyBrandContext,
  resolveStudioPrefill,
  type StudioPromptRules,
} from '~/lib/studio-deeplink';
// Stabilisierung Schritt 3 (Punkt 3) — Referenzbild-Kette.
import {
  composePromptWithReferenceLocks,
  sanitizeReferenceImageData,
  type ImageRunMode,
} from '~/ai/image-providers/reference';
import {
  detectImageAspectRatio,
  pickStrategyReferenceImage,
  readFileAsDataUrl,
  shrinkReferenceImage,
  type UploadEntry,
} from '~/lib/image-reference';
import {
  capGallery,
  guardImageRun,
  IMAGE_CLIENT_TIMEOUT_MS,
  IMAGE_GALLERY_MAX,
  type ImageAbortReason,
} from '~/lib/image-safeguards';
// Phase 5d (Fund 3) — versionierte sessionStorage-Persistenz der Galerie.
import { persistGallery, readGallery } from '~/lib/image-gallery';
// K4-A (Owner-Entscheid 2026-10-18) — ehrliche Dateiendung zum echten MIME-Typ.
import { imageDownloadFilename } from '~/lib/image-download';
// Option 1 (Bild-Latenz, Owner-Freigabe 2026-10-07) — SSE-Client: echte
// Zwischenbilder der Route /api/image/stream (Partial Images von gpt-image-2).
import { ImageStreamBusyError, ImageStreamQuotaError, ImageStreamUnavailableError, runStudioImage } from '~/lib/image-studio-stream';
// Fix 2026-11-29 (Punkt 4): Jede Ursache bekommt einen eigenen Satz — auch der
// nicht eingerichtete Dienst und die Qualitäts-Absage des Modells.
import { isProviderNotConfigured } from '~/lib/provider-not-configured';
import { GenerationQualityError } from '~/lib/result-quality';
// Owner-Regel 2026-11-23: EINE Kostenanzeige an jedem bezahlten Knopf — Preis
// vor dem Klick, aufgebrauchtes Kontingent sperrt vor dem Lauf.
import { CostHintView, useCostState } from '~/components/CostHint';
// Fix 2026-11-17 (3): Die Kontingent-Anzeige (Sidebar) liest denselben
// Server-Wert wie Banner und Vorab-Prüfungen — nach einem erfolgreichen Lauf
// muss sie neu geladen werden, sonst zeigt sie bis zur Navigation den alten
// Stand (live gemessen: DB 3→2, Sidebar weiter „3 von 3").
import { refreshUsage } from '~/lib/usage-client';
// K4-B (UI-Anbindung, Owner-Auftrag 2026-10-19) — die Galerie zeigte bisher NUR
// sessionStorage-Aufnahmen; die dauerhaft gespeicherten Originale aus
// `generated_images` + Blob wurden auf keiner Seite gelistet. Jetzt: Meta-Liste
// über GET /api/images (refresh nach jeder Generierung), Vereinigung mit der
// Session-Galerie (Duplikate nach ID) und Download der Original-Bytes über
// GET /api/images/<id>. Das Lesen kostet KEINE Generierung.
import { mergeGallery } from '~/lib/saved-images-client';
// KI-Hintergrund-Stile (Owner-Entscheid 27.12.2026) — dieselben drei Stile wie
// im Paket: gleiche IDs, Labels und Szene-Bausteine, eine Quelle.
import {
  PAKET_HINTERGRUND_STILE,
  hintergrundSzene,
  type PaketHintergrundId,
} from '~/lib/kampagne/paket-hintergrund';
import { SAVED_PREVIEW_AUTOLOAD, SavedImageCard, useSavedImages, useSavedStorageStatus } from '~/components/SavedImages';

/** Studio-Bild inkl. Herkunfts-Flag: `preview === true` heißt „aus der
 *  sessionStorage-Persistenz wiederhergestellte, verkleinerte Vorschau"
 *  (nicht das Original-Datenbild der laufenden Sitzung). */
type StudioImage = GeneratedImage & { preview?: boolean; saved?: boolean };

// K4-B (Owner-Freigabe 2026-10-22): Die im Studio gewählte Projekt-ID reist
// jetzt mit dem Bildauftrag — vorher landeten alle Originale mit
// `generated_images.project_id = NULL` und tauchten im Projekt nicht auf.
// Regeln bewusst eng: leerer Wert („kein Projekt") ⇒ `undefined` ⇒ Request
// bleibt projektlos wie bisher; ungültiges Format ⇒ `undefined` (Spiegel der
// Server-Validierung, die nur UUIDs akzeptiert). Die ID geht NUR in den
// Speicherpfad — Prompt und Usage-Zählung (1 Bild = 1) bleiben unberührt.
const STUDIO_PROJECT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const studioProjectId = (value: string): string | undefined => {
  const trimmed = value.trim();
  return STUDIO_PROJECT_ID_RE.test(trimmed) ? trimmed : undefined;
};

// Stabilisierung Schritt 3 (Punkt 3): Der Validator akzeptiert jetzt zusätzlich
// `referenceImageData` (data-URL des Produkt-/Vorlagenbilds). Ein ungültiger
// Wert wird auf `undefined` normalisiert (fail-closed → Text→Bild statt eines
// kaputten Requests an OpenAI). Damit kann die Bildidentität überhaupt erst
// durch die ServerFn reisen — vorher war sie hier hart abgeschnitten.
const generateImageServer = createServerFn({ method: 'POST' }).validator((input: unknown) => {
  const raw = (input ?? {}) as { prompt?: unknown; aspectRatio?: unknown; referenceImageData?: unknown; projectId?: unknown };
  return {
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    aspectRatio: typeof raw.aspectRatio === 'string' ? raw.aspectRatio : '1:1',
    referenceImageData: sanitizeReferenceImageData(raw.referenceImageData),
    // K4-B (Owner-Freigabe 2026-10-22): Projekt-ID wird entgegengenommen, damit
    // der Aufruf sie tragen kann. Gespeichert wird sie hier NICHT — dieser
    // ServerFn erzeugt nur das Bild; abgelegt wird das Original direkt danach
    // über `POST /api/images` (Rückfall-Pfad in runStudioImage), und die
    // Streaming-Route legt es selbst mit derselben projectId ab.
    projectId: typeof raw.projectId === 'string' && STUDIO_PROJECT_ID_RE.test(raw.projectId.trim())
      ? raw.projectId.trim()
      : undefined,
  };
}).handler(async ({ data }) => {
  // Phase 8.2 — 1 Bild = 1 Generierung (nur bei erfolgreichem Bild); Identität
  // aus der Session (Cookie), fail-closed ohne gültige Sitzung.
  const guard = await import('~/lib/usage-guard');
  const userId = await guard.resolveUserIdFromServerFn();
  if (!userId) throw new Error('Keine gültige Sitzung — bitte neu anmelden.');
  await guard.assertRateOk(userId);
  const { generateImage } = await import('~/ai/image-providers/generate');
  // Mit Referenz läuft `generateImage` über images.edit (Produkt bleibt
  // identisch) — die Entscheidung selbst liegt in imageRunMode (testbar).
  // FIX-BLOCK 1: Aktion + Format im usage_events-Ledger zuordnen (1 Bild = 1).
  return guard.withGenerationGuard(
    userId,
    () => generateImage(data.prompt, data.aspectRatio, data.referenceImageData),
    'de',
    { action: 'image', detail: data.aspectRatio },
  );
});

export const Route = createFileRoute('/app/image-studio')({
  head: () => seoHead({ titleKey: 'meta_app_image_studio_title' }),
  component: ImageStudioPage,
});

const templates = [
  ['2:3', 'image_studio_template_pinterest', 'image_studio_prompt_base_pinterest'],
  ['4:3', 'image_studio_template_etsy', 'image_studio_prompt_base_etsy'],
  ['1:1', 'image_studio_template_instagram', 'image_studio_prompt_base_instagram'],
  ['16:9', 'image_studio_template_blog', 'image_studio_prompt_base_blog'],
  // Schritt 3 (Owner-Freigabe 2026-10-07): Hochkant-Format 9:16 — TikTok/Reels/
  // Shorts. „Blog-Hero" bleibt bewusst 16:9.
  ['9:16', 'image_studio_template_tiktok', 'image_studio_prompt_base_tiktok'],
] as const;
const aspectClass = (ratio: string) => ratio === '2:3' ? 'aspect-[2/3]' : ratio === '4:3' ? 'aspect-[4/3]' : ratio === '16:9' ? 'aspect-video' : ratio === '9:16' ? 'aspect-[9/16]' : 'aspect-square';

// Fix 2026-11-17 (4) — ab dieser Wartezeit ohne Zwischenbild sagt die Lade-Karte
// ehrlich, dass noch keins vom Anbieter angekommen ist (statt nur Sekunden zu
// zählen). Bewusst kein Versprechen über die Ursache — nur die Tatsache.
const STREAM_WAIT_HINT_SECONDS = 20;

// Distinct variation directions. Each one explicitly instructs a different
// combination of composition/perspective/lighting/depth-of-field while the
// main subject, style and format stay identical. They rotate deterministically
// per click (see runCardAction + variationCounter) so repeated taps produce
// visibly different alternates instead of near-identical frames.
/** Schritt 4 (Owner-Freigabe 2026-10-07) — Text-im-Bild-Regeln für den
 *  Studio-Prompt: gequoteter Bildtext statt Prosa, deutsche Schriftzeichen,
 *  eine Schriftfamilie, Safe-Bereich, plus Negativ-Baustein. */
function studioPromptRules(t: ReturnType<typeof useTranslation>['t']): StudioPromptRules {
  return {
    overlay: t.image_studio_prompt_rule_overlay,
    noText: t.image_studio_prompt_rule_no_text,
    typography: t.image_studio_prompt_rule_typography,
    negatives: t.image_studio_prompt_rule_negatives,
  };
}
const variationDirectionKeys = [
  'image_studio_prompt_variant_1',
  'image_studio_prompt_variant_2',
  'image_studio_prompt_variant_3',
  'image_studio_prompt_variant_4',
  'image_studio_prompt_variant_5',
  'image_studio_prompt_variant_6',
] as const;

function StrategyStamp({ t, prefill }: { t: ReturnType<typeof useTranslation>['t']; prefill: StrategyImagePayload }) {
  const profile = getBrandProfile();
  const infoChip = (label: string, value: string) => (
    <div className="min-w-0 rounded-lg bg-white/70 px-3 py-2">
      <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">{label}</p>
      <p className="mt-0.5 break-words text-xs text-gray-700">{value || '—'}</p>
    </div>
  );
  return (
    <section className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white">✓</span>
        <span className="text-sm font-bold text-emerald-800">{t.image_studio_from_strategy_badge}</span>
        <span className="ml-auto rounded-full bg-blue-600 px-3 py-1 text-xs font-bold text-white">{prefill.ratio}</span>
      </div>
      <p className="mt-1.5 text-xs text-emerald-700">{t.image_studio_from_strategy_info}</p>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {infoChip(t.image_studio_strategy_platform, prefill.platform)}
        {prefill.productIdea && infoChip(t.image_studio_strategy_product, prefill.productIdea)}
        {prefill.overlay && infoChip(t.image_studio_strategy_overlay, prefill.overlay)}
        {/* Schritt 3 (Punkt 5): Wird ein Produktbild als Referenz mitgegeben,
            steht das sichtbar hier — kein stiller Edit-Pfad. */}
        <div className="min-w-0 rounded-lg bg-white/70 px-3 py-2" data-testid="image-studio-strategy-reference">
          <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">{t.image_studio_strategy_reference}</p>
          <p className="mt-0.5 break-words text-xs text-gray-700">
            {prefill.referenceImage ? t.image_studio_reference_sent_hint : t.image_studio_strategy_reference_none}
          </p>
        </div>
        <div className="min-w-0 rounded-lg bg-white/70 px-3 py-2 sm:col-span-2">
          <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">{t.image_studio_strategy_concept}</p>
          <p className="mt-0.5 break-words whitespace-pre-wrap text-xs text-gray-700">{prefill.concept || '—'}</p>
        </div>
        {(prefill.brandInfo || profile?.brandName || profile?.brandColors) ? (
          <div className="min-w-0 rounded-lg bg-white/70 px-3 py-2 sm:col-span-2">
            <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">{t.image_studio_strategy_brand}</p>
            <p className="mt-0.5 break-words text-xs text-gray-700">
              {prefill.brandInfo || [profile?.brandName, profile?.brandColors].filter(Boolean).join(' · ') || '—'}
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
function ImageStudioPage() {
 return <ProtectedRoute><ImageStudioContent /></ProtectedRoute>; }
function ImageStudioContent() {
  const { t, locale } = useTranslation();
  const { user } = useUser();
  // K4-B — Meta-Liste der dauerhaft gespeicherten Bilder (DB). Reine Abfrage:
  // 0 Generierungen. `enabled` erst mit Sitzung — ohne Login gibt es nichts zu lesen.
  const savedImages = useSavedImages({ enabled: Boolean(user?.id) });
  const { status: savedStatus, warning: savedWarning } = useSavedStorageStatus(savedImages.report);
  const [savedDownloadError, setSavedDownloadError] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [ratio, setRatio] = useState<ImageAspectRatio>('2:3');
  // KI-Hintergrund-Stil (Owner-Entscheid 27.12.2026): null = kein Stil.
  // Nur mit Referenzbild wirksam; der Preis bleibt 1 Einheit je Lauf.
  const [hintergrundStil, setHintergrundStil] = useState<PaketHintergrundId | null>(null);
  const [images, setImages] = useState<StudioImage[]>([]);
  // Phase 5d — Spiegel der Galerie für die Persistenz: `addImage` braucht den
  // neuen Stand synchron (kein Seiteneffekt im setState-Updater).
  const imagesRef = useRef<StudioImage[]>([]);
  // Phase 5d — Anzahl der aus der Session wiederhergestellten Bilder (Hinweis).
  const [restoredCount, setRestoredCount] = useState(0);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState(false);
  // Phase 3.1 — Grund des Fehlers für die ehrliche Meldung: Timeout (Guard),
  // Nutzer-Abbruch oder generischer Fehler (Server/Limit/Download).
  const [errorKind, setErrorKind] = useState<ImageAbortReason | 'generic' | null>(null);
  // Phase 3.1 — laufender guardImageRun (für den „Abbrechen“-Button).
  const runGuardRef = useRef<{ abort: (reason?: ImageAbortReason) => void } | null>(null);
  // Phase 3.4 — Anzahl erzeugter Bilder insgesamt (auch der aus der Galerie
  // herausgefallenen) → Hinweis auf die Speicher-Begrenzung.
  const [generatedCount, setGeneratedCount] = useState(0);
  // Phase 3.3d — Einstieg über den TikTok-Deep-Link (?prompt=): Rückweg anbieten.
  const [fromTikTok, setFromTikTok] = useState(false);
  // Phase 8.2 — konkrete Serverseiten-Meldung (z. B. Limit erreicht) im Banner.
  const [usageError, setUsageError] = useState<string | null>(null);
  // Kostenanzeige: derselbe Server-Wert wie Rest-Anzeige/Banner. `blocked`
  // deaktiviert den Knopf, BEVOR ein Lauf startet (Owner-Regel 2026-11-23).
  const costState = useCostState(user?.id);
  // Option 1 — letztes Zwischenbild des laufenden Streaming-Laufs. null = noch
  // keins angekommen → normales Warten (Skeleton), kein Streaming-Hinweis. Das
  // ist die ehrliche Variante: der Hinweis erscheint nur, wenn wirklich ein
  // verfeinerter Zwischenstand da ist (nicht beim fail-closed-Fallback).
  const [streamPreview, setStreamPreview] = useState<string | null>(null);
  // Fix 2026-11-17 (4) — ehrliche Fortschritts-Anzeige: Was kam WIRKLICH an?
  // `partialClockRef` zählt die Zwischenbilder und merkt sich, wann das erste
  // eintraf (ms nach Klick). `runReport` hält das Ergebnis des letzten Laufs,
  // damit die UI danach sagen kann: „kein Zwischenbild" oder „erst am Ende".
  const partialClockRef = useRef<{ count: number; firstAt: number | null }>({ count: 0, firstAt: null });
  const [runReport, setRunReport] = useState<{ partials: number; firstPartialMs: number | null; durationMs: number } | null>(null);
  // Fix 2026-11-17 (1) — Doppelklick-Schutz SYNCHRON. `loading` ist React-State
  // und wird erst beim nächsten Render true; ein zweiter Klick 2 ms später sah
  // ihn noch als false und startete einen zweiten Auftrag (live gemessen: zwei
  // Requests, beide 429, kein Bild, keine Meldung). Das Ref ist sofort gesetzt.
  const runLockRef = useRef(false);
  const [busy, setBusy] = useState<{ id: string; action: 'variation' | 'regenerate' } | null>(null);
  const [cardError, setCardError] = useState<{ id: string; message: string } | null>(null);
  const [uploads, setUploads] = useState<UploadEntry[]>([]);
  // Stabilisierung Schritt 3 (Punkt 3): Der Upload hält jetzt den ECHTEN
  // Bildinhalt (data-URL) — vorher nur { name, url } (reine Anzeige-URL).
  const [selectedProject, setSelectedProject] = useState('');
  const [strategyPrefill, setStrategyPrefill] = useState<StrategyImagePayload | null>(null);
  // Schritt 3 (Punkt 3): letzter gelaufener Bildpfad — steuert den ehrlichen
  // Hinweis „Referenz wurde mitgesendet" (nie stillschweigend Text→Bild).
  const [lastRunMode, setLastRunMode] = useState<ImageRunMode | null>(null);
  // Deterministic rotation across the variation directions so that consecutive
  // "Variation" clicks never request the same direction (and thus never converge
  // to the same composition via gpt-image-1's similar-prompt fold).
  const variationCounter = useRef(0);

  useEffect(() => {
    // Phase 5d (Fund 3) — Galerie aus der Session wiederherstellen.
    // Die Route wird bei Zurück/Vorwärts, Reload und bfcache-Rückkehr neu
    // gemountet; ohne diesen Schritt war die bereits bezahlte Galerie leer
    // (5c-Befund: „Noch keine Bilder generiert", galleryImgs=0). Das Lesen der
    // sessionStorage berührt keinen KI-Pfad → 0 verbrauchte Generierungen.
    const entries = readGallery();
    if (entries.length === 0) return;
    const restored: StudioImage[] = entries.map((entry) => ({
      id: entry.id,
      url: entry.url,
      prompt: entry.prompt,
      aspectRatio: entry.aspectRatio,
      createdAt: new Date(entry.createdAt),
      preview: entry.preview,
    }));
    imagesRef.current = restored;
    setImages(restored);
    setGeneratedCount(restored.length);
    setRestoredCount(restored.length);
  }, []);
  useEffect(() => {
    // Query-Param-Auswertung (additiv, bestehende Einstiege unverändert):
    // - fromStrategy=1: Strategie-Prefill-Flow (hat Vorrang, wenn Payload da ist)
    // - ?prompt=...: Deep-Link aus der TikTok-ResultView (studioPrompt)
    // - ?idea=...: bestehender Ideen-Einstieg
    // Phase 3.3c: KEIN Early-Return mehr — fehlt der (früher einmalig
    // konsumierte, jetzt nicht mehr zerstörend gelesene) Strategie-Payload,
    // fällt die Auflösung auf ?prompt=/?idea= zurück (reine, getestete Funktion).
    const resolved = resolveStudioPrefill(window.location.search, readStrategyPrefill());
    if (resolved.strategy) {
      const strategy = resolved.strategy;
      setStrategyPrefill(strategy);
      // Fail-closed: nur die Whitelist der Formate (sonst Studio-Default 2:3).
      setRatio(isImageAspectRatio(strategy.ratio) ? strategy.ratio : '2:3');
      // Schritt 3 (Punkt 5): Prompt + Bildidee + Text-Overlay + Plattform +
      // Produktidee + Markeninfo fließen jetzt in den GENERIERTEN Prompt ein —
      // vorher waren sie reine Anzeige-Chips.
      const brandInfo = strategy.brandInfo || formatStrategyBrandContext(getBrandProfile());
      setPrompt(
        composeStrategyStudioPrompt({ ...strategy, brandInfo }, {
          product: t.image_studio_prompt_line_product,
          concept: t.image_studio_prompt_line_concept,
          overlay: t.image_studio_prompt_line_overlay,
          platform: t.image_studio_prompt_line_platform,
          brand: t.image_studio_prompt_line_brand,
          // Schritt 4: Bildtext-/Typografie-Regeln + Negativ-Baustein.
          rules: studioPromptRules(t),
        }),
      );
      // Projektkontext (Punkt 5): Projekt automatisch vorauswählen.
      if (strategy.projectId) setSelectedProject(strategy.projectId);
    }
    setFromTikTok(resolved.fromTikTok);
    // Schritt 3: Format aus dem Deep-Link bzw. 9:16 für den TikTok-Einstieg.
    if (resolved.ratio) setRatio(resolved.ratio);
    if (resolved.prompt && !resolved.strategy) {
      // Schritt 4: auch der Deep-Link-/Ideen-Pfad bekommt die Text-im-Bild-
      // Regeln (Typografie + Negativ-Baustein) — kein ungeschützter Prompt.
      const rules = composeTextOverlayInstructions(
        { platform: resolved.fromTikTok ? 'TikTok' : '' },
        studioPromptRules(t),
      );
      setPrompt(rules.length ? `${resolved.prompt}\n\n${rules.join('\n')}` : resolved.prompt);
    }
  }, []);
  useEffect(() => { if (user?.id) getProjectsByUser(user.id).then(setProjects).catch(() => setProjects([])); }, [user?.id]);
  // Server-side beta-tracking (additive): Image Studio opened.
  useEffect(() => { track('image_studio_opened', user?.id); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [user?.id]);
  // Elapsed-time display while the main generation runs. Starts on `loading`,
  // ticks every second, resets to 0 when generation finishes (loading → false).
  useEffect(() => {
    if (!loading) { setElapsed(0); return; }
    const id = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [loading]);
  // Phase 3.4 — neue Karte voranstellen und die Galerie auf IMAGE_GALLERY_MAX
  // begrenzen (Speicherlast der Daten-URL-Bilder auf Android).
  const addImage = (image: StudioImage) => {
    const next = capGallery<StudioImage>([image, ...imagesRef.current], IMAGE_GALLERY_MAX).items;
    imagesRef.current = next;
    setImages(next);
    setGeneratedCount((c) => c + 1);
    // Phase 5d (Fund 3) — die Galerie sofort in die sessionStorage spiegeln,
    // damit sie Zurück/Vorwärts und einen Reload übersteht. Asynchron, weil zu
    // große Originale vorher zu einer Vorschau verkleinert werden; ein Fehler
    // hier darf die gelungene Generierung nie kaputtmachen.
    void persistGallery(next).catch(() => { /* Persistenz ist Zusatznutzen */ });
  };
  // Phase 3.1 — ehrlicher Fehlertext: Timeout (Guard), Nutzer-Abbruch, sonst generisch.
  const errorText = errorKind === 'timeout'
    ? t.image_studio_error_timeout.replace('%s', String(IMAGE_CLIENT_TIMEOUT_MS / 1000))
    : errorKind === 'user'
      ? t.image_studio_error_aborted
      : t.image_studio_error;
  const generate = async (
    text = prompt,
    selectedRatio = ratio,
    referenceImageData?: string,
    extraLockLines: Array<string | undefined> = [],
  ) => {
    if (!text.trim()) return;
    // Fix 2026-11-17 (1): synchroner Riegel — `loading` allein reicht nicht
    // (siehe runLockRef). Gibt sofort zurück, ohne einen zweiten Auftrag.
    if (runLockRef.current) return;
    // Schritt 3 (Punkt 3): Referenz prüfen, harte Treue-Bausteine anhängen und
    // den Modus FESTHALTEN — „Variation" ohne Referenz gibt es nicht mehr.
    // Bildvariations-Fix (Owner 2026-10-12): Bei JEDER Referenz laufen jetzt zwei
    // Bausteine mit — Produkttreue + Textschutz (Fix D). Der Upload-Pfad reicht
    // zusätzlich den Design-/Vorlagentreue-Baustein (Fix A) herein.
    const reference = sanitizeReferenceImageData(referenceImageData);
    // KI-Hintergrund-Stil (Owner-Entscheid 27.12.2026): nur MIT Referenz — der
    // Szenen-Baustein kommt in den Prompt, die Produkttreue-Sperre hängt
    // `composePromptWithReferenceLocks` wie bisher an.
    const stilBaustein = reference && hintergrundStil ? hintergrundSzene(hintergrundStil) : '';
    const finalPrompt = composePromptWithReferenceLocks(
      stilBaustein ? `${text}\n\n${stilBaustein}` : text,
      [t.image_studio_prompt_reference_lock, t.image_studio_prompt_reference_text_lock, ...extraLockLines],
      Boolean(reference),
    );
    runLockRef.current = true;
    setLoading(true); setError(false); setErrorKind(null); setUsageError(null);
    setLastRunMode(reference ? 'edit' : 'generate');
    // Fix 2026-11-17 (4): Zähler für die ehrliche Fortschritts-Anzeige zurücksetzen.
    partialClockRef.current = { count: 0, firstAt: null };
    setRunReport(null);
    // Admin-Analytics MVP Phase 1 (additive): image generation started/finished.
    const imageStart = Date.now();
    try { trackAnalytics('generation_started', { channel: 'image', status: 'started' }); } catch { /* never block */ }
    // Phase 3.1 — Timeout + Abbruch über die Guard (analog TikTok-Safeguards):
    // die Promise settelt IMMER (nach 120 s Timeout, bei „Abbrechen“ oder
    // regulär), deshalb endet der Ladezustand garantiert im finally — kein
    // unendlicher Skeleton mehr.
    setStreamPreview(null);
    // Option 1 (Bild-Latenz): Jeder Klick läuft über die SSE-Route — jedes
    // Zwischenbild ersetzt sofort die Vorschau. Ist die Route nicht erreichbar
    // (Umgebung ohne sie, HTML/404) UND kam kein Zwischenbild an, fällt
    // runStudioImage auf den bestehenden ServerFn zurück; kam schon eins an,
    // gibt es keinen zweiten Modell-Call.
    const guard = guardImageRun((signal) => runStudioImage({
      body: { prompt: finalPrompt, aspectRatio: selectedRatio, referenceImageData: reference, projectId: studioProjectId(selectedProject) },
      fallback: (s) => generateImageServer({ data: { prompt: finalPrompt, aspectRatio: selectedRatio, referenceImageData: reference, projectId: studioProjectId(selectedProject) }, signal: s }),
      // Fix 2026-11-17 (4): JEDES ankommende Zwischenbild geht sofort in die
      // Vorschau; zusätzlich wird gezählt, WANN das erste eintraf — damit die
      // Anzeige danach ehrlich sagen kann, ob überhaupt eins kam.
      onPartial: (partial) => {
        const clock = partialClockRef.current;
        clock.count += 1;
        if (clock.firstAt === null) clock.firstAt = Date.now() - imageStart;
        setStreamPreview(partial.dataUrl);
      },
      signal,
    }));
    runGuardRef.current = guard;
    try {
      const result = await guard.promise;
      addImage({ id: result.imageId ?? crypto.randomUUID(), url: result.url, prompt: finalPrompt, aspectRatio: selectedRatio, createdAt: new Date(), saved: result.saved === true });
      void savedImages.refresh();
      // Fix 2026-11-17 (3): Kontingent-Anzeige sofort nachziehen (die DB hat
      // den Verbrauch schon gebucht; ohne Refresh blieb die Sidebar stehen).
      refreshUsage();
      // Fix 2026-11-17 (4): Was kam in diesem Lauf wirklich an?
      setRunReport({ partials: result.partials, firstPartialMs: partialClockRef.current.firstAt, durationMs: Date.now() - imageStart });
      track('image_generated', user?.id, { aspectRatio: selectedRatio, mode: reference ? 'edit' : 'generate' }); try { trackAnalytics('generation_finished', { channel: 'image', status: 'done', durationMs: Date.now() - imageStart }); } catch { /* never block */ }
    }
    catch (e) {
      const reason = guard.reason();
      setErrorKind(reason ?? 'generic');
      // Fix 2026-11-17 (2): Ein 429 der Route („Stream already running") war
      // bisher stille Stille — jetzt eine klare, deutsche Meldung.
      setUsageError(
        reason
          ? null
          : e instanceof ImageStreamQuotaError
            // 402 vor dem Stream: es wurde NICHTS gestartet und nichts gebucht.
            ? e.message
            : e instanceof ImageStreamBusyError
            ? (e.reason === 'busy'
              ? t.image_studio_error_stream_busy
              : (friendlyServerError(e) ?? t.image_studio_error_stream_busy_generic))
            : friendlyServerError(e),
      );
      if (e instanceof ImageStreamQuotaError) refreshUsage();
      setError(true);
      try { const cls = classifyGenerationError(e, reason); trackAnalytics('generation_finished', { channel: 'image', status: 'error', durationMs: Date.now() - imageStart, errorCategory: cls.category, errorCode: cls.code }); } catch { /* never block */ }
    } finally { runGuardRef.current = null; runLockRef.current = false; setLoading(false); setStreamPreview(null); }
  };
  // Per-card gallery action (Variation / Neu generieren): shows immediate
  // feedback on the card itself, keeps the original image, prepends the new
  // variant, and surfaces a readable per-card error instead of a generic banner.
  const runCardAction = async (image: GeneratedImage, action: 'variation' | 'regenerate') => {
    // 'regenerate' intentionally reproduces the EXACT original prompt. Only
    // 'variation' builds a new prompt: it keeps the original subject/style/
    // format text and appends a rotation-selected direction that explicitly
    // changes composition/perspective/lighting, so gpt-image-1 produces a
    // visibly different frame instead of an identical near-fold.
    const directionKey = variationDirectionKeys[variationCounter.current % variationDirectionKeys.length];
    const cardPrompt = (action === 'variation'
      ? `${image.prompt}. ${t.image_studio_prompt_variation.replace('%s', t[directionKey])}`
      : image.prompt).trim();
    // Schritt 3 (Punkt 3): Eine Karten-Variation variiert ein VORHANDENES Bild.
    // Genau dieses Bild (data-URL aus der Generierung bzw. der wiederhergestellten
    // Vorschau) geht jetzt als verbindliche Referenz mit — vorher wurde das Motiv
    // aus dem Prompt-Text neu erfunden. „Neu generieren" bleibt bewusst ohne
    // Referenz (es reproduziert den ursprünglichen Prompt).
    const reference = action === 'variation' ? sanitizeReferenceImageData(image.url) : undefined;
    const finalPrompt = composePromptWithReferenceLocks(
      cardPrompt,
      [t.image_studio_prompt_reference_lock, t.image_studio_prompt_reference_text_lock],
      Boolean(reference),
    );
    if (finalPrompt) variationCounter.current += 1;
    if (!finalPrompt) return;
    // Fix 2026-11-17 (1): derselbe synchrone Riegel wie in generate() — eine
    // Karten-Aktion darf nie parallel zu einem laufenden Auftrag starten.
    if (runLockRef.current) {
      setCardError({ id: image.id, message: t.image_studio_error_stream_busy });
      return;
    }
    runLockRef.current = true;
    setBusy({ id: image.id, action });
    setCardError(null);
    setLastRunMode(reference ? 'edit' : 'generate');
    // Admin-Analytics MVP Phase 1 (additive): card action started/finished.
    const cardStart = Date.now();
    try { trackAnalytics('generation_started', { channel: 'image', status: 'started' }); } catch { /* never block */ }
    // Phase 3.1 — auch Karten-Aktionen laufen über die Guard (kein Hänger).
    setStreamPreview(null);
    const guard = guardImageRun((signal) => runStudioImage({
      body: { prompt: finalPrompt, aspectRatio: image.aspectRatio, referenceImageData: reference, projectId: studioProjectId(selectedProject) },
      fallback: (s) => generateImageServer({ data: { prompt: finalPrompt, aspectRatio: image.aspectRatio, referenceImageData: reference, projectId: studioProjectId(selectedProject) }, signal: s }),
      // Karten-Aktionen haben keine eigene Vorschau-Karte (der Spinner sitzt am
      // Kartenknopf) — Partials werden nur gezählt, damit der Rückfall ehrlich bleibt.
      onPartial: () => { /* kein Vorschau-Element vorhanden */ },
      signal,
    }));
    runGuardRef.current = guard;
    try {
      const result = await guard.promise;
      addImage({ id: result.imageId ?? crypto.randomUUID(), url: result.url, prompt: finalPrompt, aspectRatio: image.aspectRatio, createdAt: new Date(), saved: result.saved === true });
      void savedImages.refresh();
      // Fix 2026-11-17 (3): Kontingent-Anzeige nachziehen (siehe generate()).
      refreshUsage();
      track('image_generated', user?.id, { aspectRatio: image.aspectRatio, action, mode: reference ? 'edit' : 'generate' });
      try { trackAnalytics('generation_finished', { channel: 'image', status: 'done', durationMs: Date.now() - cardStart }); } catch { /* never block */ }
    } catch (e) {
      const reason = guard.reason();
      // Fix 2026-11-17 (2): 429 der Route ehrlich benennen statt stiller Stille.
      setUsageError(
        reason
          ? null
          : e instanceof ImageStreamQuotaError
            ? e.message
            : e instanceof ImageStreamBusyError
            ? (e.reason === 'busy'
              ? t.image_studio_error_stream_busy
              : (friendlyServerError(e) ?? t.image_studio_error_stream_busy_generic))
            : friendlyServerError(e),
      );
      if (e instanceof ImageStreamQuotaError) refreshUsage();
      setCardError({
        id: image.id,
        message: reason === 'timeout'
          ? t.image_studio_error_timeout.replace('%s', String(IMAGE_CLIENT_TIMEOUT_MS / 1000))
          : reason
            ? t.image_studio_error_aborted
            : (friendlyServerError(e) ?? t.image_studio_card_error),
      });
      try { const cls = classifyGenerationError(e, reason); trackAnalytics('generation_finished', { channel: 'image', status: 'error', durationMs: Date.now() - cardStart, errorCategory: cls.category, errorCode: cls.code }); } catch { /* never block */ }
    } finally {
      runGuardRef.current = null;
      runLockRef.current = false;
      setBusy(null);
      setStreamPreview(null);
    }
  };
  // Phase 8.2 — serverseitige Nutzer-Meldungen (Limit/Drossel/Sitzung) direkt
  // anzeigen; alle anderen Fehler weiterhin mit generischem Text.
  // Fix 2026-11-29 (Punkt 4): Jede belegte Ursache hat jetzt einen EIGENEN,
  // verständlichen deutschen Satz — vorher endeten „kein Bild geliefert",
  // Referenzfehler, Anbieterfehler, Qualitäts-Absage und der nicht
  // eingerichtete Dienst alle in „Fehler bei der Bildgenerierung". Der
  // generische Text bleibt nur als letzter Auffang für echte Unbekannte.
  const friendlyServerError = (e: unknown): string | null => {
    // „Dienst nicht eingerichtet" hat einen eigenen Nutzertext — auch wenn die
    // Meldung über die ServerFn-/Stream-Grenze nur als `code`/Marker ankommt.
    if (isProviderNotConfigured(e)) return t.image_studio_error_provider_missing;
    // Qualitäts-Gate des Modells (Absage / unvollständiges Ergebnis).
    if (e instanceof GenerationQualityError) {
      return e.qualityCode === 'refusal'
        ? t.image_studio_error_refusal
        : t.image_studio_error_incomplete;
    }
    // Die Streaming-Route selbst ist nicht nutzbar (und der Rückfall half nicht).
    if (e instanceof ImageStreamUnavailableError) return t.image_studio_error_unavailable;
    const m = (e as { message?: string } | null)?.message;
    if (!m) return null;
    if (
      m.includes('Limit') || m.includes('warte') || m.includes('Sitzung') ||
      m.includes('Too many') || m.includes('session') || m.includes('monthly')
    ) return m;
    // Schritt 3: Referenz-Fehler ehrlich benennen statt „Fehler bei der
    // Bildgenerierung" — sonst sucht der Nutzer den Fehler an der falschen Stelle.
    if (m.includes('Referenzbild')) return t.image_studio_error_reference;
    // „kein Bild geliefert" (generate.ts:165/177/323) — der häufigste echte Fall.
    if (/no image data|kein Endbild|ohne Bilddaten/i.test(m)) return t.image_studio_error_no_image;
    // Abgerissene Verbindung (Browser-TypeError, je Browser anders benannt).
    if (/failed to fetch|fetch failed|network ?error|load failed|network connection was lost/i.test(m)) {
      return t.image_studio_error_network;
    }
    // Anbieter-Fehler (OpenAI 4xx/5xx, abgelehnter oder ausgefallener Dienst).
    if (/\b(4\d\d|5\d\d)\b|openai|provider|api/i.test(m)) return t.image_studio_error_provider;
    return null;
  };
  // K4-B — Vereinigung von Session-Galerie und gespeicherten Bildern: Session
  // (mit Pixeln) gewinnt bei gleicher ID, reine DB-Einträge folgen als
  // „Gespeichert"-Karten (dort lädt erst der Bedarf die Vorschau).
  const galleryEntries = mergeGallery(images, savedImages.report?.images ?? []);
  const savedOnly = galleryEntries.filter((entry) => entry.url === null);
  const savedIdSet = new Set((savedImages.report?.images ?? []).map((entry) => entry.id));
  const project = projects.find((p) => p.id === selectedProject);
  // Punkt 5 (2026-11-29) — Basis-Text (Format) und „optimiert für"-Liste waren
  // entkoppelt: jeder Chip trug die Kanäle des GANZEN Projekts, ein
  // Instagram-Chip endete deshalb mit „optimiert für Pinterest-Pins". Jetzt
  // nennt jeder Vorschlag nur die Kanäle SEINES Formats, und es erscheinen nur
  // Formate, die das Projekt wirklich bedient.
  const projectContentTypes = project?.contentTypes ?? [];
  const formatEntries = templates.map(([ratio, , baseKey]) => ({
    ratio,
    baseKey,
    forTypes: contentTypesForRatio(projectContentTypes, ratio),
  }));
  // Bedient das Projekt kein Bildformat (nur Newsletter/Strategie o. Ä.), bleiben
  // alle Vorlagen sichtbar — dann ohne Kanal-Aussage statt mit falscher.
  const usableFormats = formatEntries.filter((e) => e.forTypes.length > 0);
  const strategyFormats = project ? (usableFormats.length > 0 ? usableFormats : formatEntries.map((e) => ({ ...e, forTypes: [] as string[] }))) : [];
  const strategyPrompts = project
    ? strategyFormats.map(({ baseKey, forTypes }) =>
        forTypes.length > 0
          ? `${t[baseKey]} ${project.productIdea}, ${t.image_studio_prompt_optimized_for} ${forTypes.map((ct) => contentTypeLabel(t, ct)).join(', ')}.`
          : `${t[baseKey]} ${project.productIdea}.`)
    : [];
  // Schnellvorlagen: nur die Formate, die zum gewählten Projekt passen — vorher
  // standen immer alle fünf nebeneinander, obwohl 2:3 voreingestellt war.
  const quickTemplates = project && usableFormats.length > 0
    ? templates.filter(([ratio]) => usableFormats.some((e) => e.ratio === ratio))
    : templates;
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); } catch { /* clipboard unavailable */ } };
  // K4-A (Owner-Entscheid 2026-10-18): ehrlicher Download — die Datei bekommt
  // die Endung des ECHTEN Blob-Typs. Eine wiederhergestellte Vorschau ist
  // `image/jpeg` (720 px) und hieß vorher trotzdem „.png".
  const download = async (image: GeneratedImage) => {
    try {
      const response = await fetch(image.url);
      if (!response.ok) throw new Error(`Image download failed: ${response.status}`);
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = imageDownloadFilename(image.id, blob.type);
      a.click();
      // Let the browser start the download before releasing the blob URL.
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      setError(true);
    }
  };
  // K4-A: Wurde in DIESEM Mount wirklich ein Bild erzeugt? Nur dann zeigen wir
  // den Sitzungs-Hinweis. Wiederhergestellte Vorschauen haben ihren eigenen
  // Hinweis (image_studio_gallery_restored_hint) — dort wäre der Nudge falsch.
  const freshImagesInThisMount = generatedCount > restoredCount;
  // Stabilisierung Schritt 3 (Punkt 3) — UPLOAD mit echtem Bildinhalt.
  // Vorher: `{ name, url: URL.createObjectURL(file) }` → keine Bildidentität,
  // die „Variation" war eine Neuerfindung aus dem Dateinamen. Jetzt wird der
  // Inhalt als data-URL gelesen (nur im State, nie in der sessionStorage) und
  // bei Bedarf für den Request verkleinert.
  const handleFiles = (files: FileList | null) => {
    if (!files) return;
    for (const file of Array.from(files)) {
      const url = URL.createObjectURL(file);
      const entry: UploadEntry = {
        name: file.name,
        url,
        dataUrl: null,
        mime: file.type || 'image/png',
        status: 'reading',
        // Fix C: Pflichtfeld „Was soll sich ändern?" startet leer → Knopf inaktiv
        // (kein stiller „irgendwie verändern"-Lauf).
        changeRequest: '',
      };
      setUploads((prev) => [...prev, entry]);
      void readFileAsDataUrl(file)
        .then((raw) => shrinkReferenceImage(raw))
        .then(async (prepared) => {
          const usable = sanitizeReferenceImageData(prepared);
          // Fix B: Format der Vorlage aus ihren Maßen ableiten (2:3 bleibt 2:3) —
          // vorher wurde der Upload-Pfad hart auf 1:1 gezwungen.
          const aspectRatio = usable ? await detectImageAspectRatio(usable) : null;
          setUploads((prev) =>
            prev.map((u) =>
              u.url === url
                ? { ...u, dataUrl: usable ?? null, aspectRatio, status: usable ? 'ready' : 'failed' }
                : u,
            ),
          );
        })
        .catch(() => {
          setUploads((prev) =>
            prev.map((u) => (u.url === url ? { ...u, dataUrl: null, status: 'failed' } : u)),
          );
        });
    }
  };
  // Fix C (Owner 2026-10-12) — der Änderungswunsch gehört zur jeweiligen Vorlage.
  const setUploadChangeRequest = (url: string, value: string) => {
    setUploads((prev) => prev.map((u) => (u.url === url ? { ...u, changeRequest: value } : u)));
  };
  /** Fix C: Ist der Änderungswunsch leer? Dann bleibt der Knopf inaktiv. */
  const uploadChangeMissing = (file: UploadEntry): boolean => (file.changeRequest ?? '').trim() === '';
  // Schritt 3 (Punkt 3): Der Upload-Variations-Knopf ist NUR mit echtem
  // Bildinhalt aktiv. Ohne brauchbare Referenz wird nichts als „Variation"
  // verkauft (kein stiller Text→Bild-Pfad) — der Grund steht am Knopf.
  //
  // Bildvariations-Fix (Owner 2026-10-12): Der Prompt nennt NICHT mehr eine
  // fotografische Szene (die Richtungen „Nahaufnahme … Bildausschnitt" haben die
  // Vorlage als Produktfoto neu inszeniert), sondern die Vorlage selbst und den
  // vom Nutzer eingegebenen Änderungswunsch als EINZIGEN erlaubten Unterschied.
  // Zusätzlich laufen im generate()-Aufruf der harte Design-Treue-Baustein (Fix A)
  // und der Textschutz (Fix D) mit.
  const uploadVariationPrompt = (changeRequest: string): string => {
    const change = changeRequest.trim();
    return `${t.image_studio_prompt_upload_variation}\n\n${t.image_studio_prompt_upload_change_request.replace('%s', change)}`;
  };
  // Fix B — Format der Vorlage übernehmen (nicht mehr hart '1:1'); ist es nicht
  // bestimmbar (unlesbares Bild), bleibt 1:1 der ehrliche Rückfall.
  const runUploadVariation = async (file: UploadEntry) => {
    // Fix 2026-11-17 (1): auch hier der synchrone Riegel (loading ist nicht synchron).
    if (loading || runLockRef.current) return;
    const change = (file.changeRequest ?? '').trim();
    // Fix C: Pflichtfeld — ohne Änderungswunsch wird gar nicht erst gestartet.
    if (!change) return;
    const reference = file.dataUrl ?? undefined;
    const targetRatio = file.aspectRatio
      ?? (reference ? await detectImageAspectRatio(reference) : null)
      ?? '1:1';
    await generate(
      uploadVariationPrompt(change),
      targetRatio,
      reference,
      [t.image_studio_prompt_design_fidelity],
    );
  };
  // Schritt 3 (Punkt 5): vorhandenes Produktbild für die Strategie-Generierung —
  // Referenz aus dem Prefill, sonst das erste im Studio hochgeladene Produktbild.
  const strategyReference = pickStrategyReferenceImage(
    strategyPrefill?.referenceImage,
    uploads,
  );
  // KI-Hintergrund-Stile nur MIT Referenzbild sichtbar (27.12.2026).
  const hatReferenz = Boolean(strategyReference) || uploads.some((u) => Boolean(u.dataUrl));
  return <div className="mx-auto max-w-5xl space-y-8">
    <header><div className="mb-2 flex flex-wrap items-center gap-3"><Link to="/app" className="text-sm text-blue-600 hover:underline">← {t.nav_dashboard}</Link>{fromTikTok && <Link to="/app/tiktok" className="text-sm text-blue-600 hover:underline">← {t.image_studio_back_to_tiktok}</Link>}
      {/* Stabilisierung Schritt 4 (Punkt 6): kontextabhängiger Rückweg — nur
          wenn der Prefill die Herkunft kennt (Paket/Projekt). Reine Router-Links,
          kein window.location (bfcache-fest, kosten 0 Generierungen). */}
      {strategyPrefill?.source === 'package' && <Link to="/app/package" className="text-sm text-blue-600 hover:underline" data-testid="studio-back-package">{t.image_studio_back_to_package}</Link>}
      {strategyPrefill?.projectId && <Link to="/app/projects/$projectId" params={{ projectId: strategyPrefill.projectId }} className="text-sm text-blue-600 hover:underline" data-testid="studio-back-project">{t.image_studio_back_to_project}</Link>}</div><h1 className="text-3xl font-bold text-gray-900">{t.image_studio_page_title}</h1><p className="mt-2 text-gray-500">{t.image_studio_page_subtitle}</p></header>
    {strategyPrefill && <StrategyStamp t={t} prefill={strategyPrefill} />}
    <section className="rounded-2xl bg-gradient-to-r from-blue-600 to-purple-600 p-6 text-white shadow-lg"><label className="mb-2 block text-sm font-semibold">{t.image_studio_prompt_label}</label><div className="flex flex-col gap-3 sm:flex-row"><input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={t.image_studio_prompt_placeholder} className="min-w-0 flex-1 rounded-xl border-0 px-4 py-3 text-gray-900 outline-none ring-2 ring-transparent focus:ring-white" /><button onClick={() => void generate(prompt, ratio, strategyReference)} disabled={loading || !prompt.trim() || costState.blocked} className="rounded-xl bg-white px-6 py-3 font-bold text-blue-700 transition hover:bg-blue-50 disabled:opacity-60">{loading ? <span className="inline-block animate-spin">◌</span> : '✨'} {loading ? t.image_studio_generating : t.image_studio_generate_btn}</button>{loading && <button type="button" onClick={() => runGuardRef.current?.abort('user')} className="rounded-xl border border-white/70 bg-white/10 px-4 py-3 text-sm font-semibold text-white transition hover:bg-white/20">{t.image_studio_abort}</button>}</div><CostHintView state={costState} units={1} testId="image-studio-cost-hint" className="mt-3 text-blue-100" /><p className="mt-5 text-xs font-semibold uppercase tracking-wide text-blue-100">{t.image_studio_templates_label}</p><div className="mt-2 flex flex-wrap gap-2">{quickTemplates.map(([r, key, baseKey]) => <button key={r} onClick={() => { setRatio(r); setPrompt(`${t[baseKey]} ${prompt || t.image_studio_prompt_fallback_product}${t.image_studio_prompt_suffix}`); }} className={`rounded-full px-3 py-2 text-xs font-semibold transition ${r === ratio ? 'bg-white text-blue-700' : 'bg-white/15 hover:bg-white/30'}`}>{t[key]} </button>)}</div></section>
    {/* KI-Hintergrund-Stil (Owner-Entscheid 27.12.2026): dieselben drei Stile
        wie im Paket, nur MIT Referenzbild. Erneuter Klick hebt die Auswahl auf.
        Der Preis bleibt 1 Einheit je Lauf — keine neue Preisregel im Studio. */}
    {hatReferenz && <section data-testid="studio-hintergrund" className="rounded-2xl border border-gray-100 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold text-gray-900">{t.image_studio_hintergrund_titel}</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        {PAKET_HINTERGRUND_STILE.map((option) => {
          const aktiv = hintergrundStil === option.id;
          return <button key={option.id} type="button" data-testid={`studio-hintergrund-${option.id}`} aria-pressed={aktiv} onClick={() => setHintergrundStil(aktiv ? null : option.id)} className={`rounded-full px-4 py-2 text-xs font-semibold transition ${aktiv ? 'bg-blue-600 text-white' : 'bg-blue-50 text-blue-700 hover:bg-blue-100'}`}>{option.label[locale]}{aktiv ? ' ✓' : ''}</button>;
        })}
      </div>
      <p className="mt-2 text-xs text-gray-500">{t.image_studio_hintergrund_hinweis}</p>
    </section>}
    <section className="rounded-2xl border border-gray-100 bg-white p-6 shadow-sm"><h2 className="text-lg font-bold text-gray-900">{t.image_studio_from_strategy}</h2><select value={selectedProject} onChange={(e) => setSelectedProject(e.target.value)} className="mt-3 w-full rounded-xl border border-gray-200 px-4 py-3 text-sm"><option value="">{t.image_studio_select_project}</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select>{strategyPrompts.length > 0 && <><p className="mt-4 text-sm font-semibold text-gray-700">{t.image_studio_prompts_generated}</p><div className="mt-2 flex flex-wrap gap-2">{strategyPrompts.map((p) => <button key={p} onClick={() => setPrompt(p)} className="rounded-full bg-blue-50 px-3 py-2 text-left text-xs text-blue-700 transition hover:bg-blue-100">{p}</button>)}</div></>}</section>
    {error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{usageError ?? errorText} <button onClick={() => void generate(prompt, ratio, strategyReference)} className="ml-3 font-bold underline">{t.analysis_retry}</button></div>}
    {(strategyReference || lastRunMode === 'edit') && <p data-testid="image-studio-reference-hint" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">{t.image_studio_reference_sent_hint}</p>}
    <section><h2 className="mb-4 text-xl font-bold text-gray-900">{t.image_studio_gallery_title}</h2>{savedStatus && <p data-testid="image-gallery-saved-status" className="mb-4 text-xs font-semibold text-gray-500">{savedStatus}</p>}{savedImages.result?.kind === 'storage_unavailable' && <p data-testid="image-gallery-storage-unavailable" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">{t.image_studio_saved_unavailable}</p>}{savedImages.failed && <div data-testid="image-gallery-load-error" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700"><p className="font-semibold">{t.image_studio_saved_load_failed}</p><button type="button" data-testid="image-gallery-load-retry" onClick={savedImages.refresh} className="mt-2 rounded-lg border border-red-300 bg-white px-3 py-1 font-semibold text-red-700 hover:bg-red-100">{t.image_studio_saved_load_retry}</button></div>}{savedImages.result?.kind === 'ok' && !savedImages.result.report.storageConfigured && <p data-testid="image-gallery-storage-not-configured" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">{t.image_studio_saved_not_configured}</p>}{savedWarning && <p data-testid="image-gallery-storage-warning" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">{savedWarning}</p>}{savedDownloadError && <p data-testid="image-gallery-saved-download-error" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">{t.image_studio_saved_download_failed}</p>}{restoredCount > 0 && <p data-testid="image-gallery-restored-hint" className="mb-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-800">{t.image_studio_gallery_restored_hint.replace('%s', String(restoredCount))}</p>}{freshImagesInThisMount && <p data-testid="image-gallery-session-hint" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">{t.image_studio_gallery_session_hint}</p>}{generatedCount > IMAGE_GALLERY_MAX && <p data-testid="image-gallery-cap-hint" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">{t.image_studio_gallery_cap_hint.replace('%s', String(IMAGE_GALLERY_MAX))}</p>}{runReport && (runReport.partials === 0 || (runReport.firstPartialMs ?? 0) >= runReport.durationMs - 3000) && <p data-testid="image-studio-stream-report" className="mb-4 rounded-xl border border-gray-200 bg-gray-50 px-4 py-2.5 text-xs text-gray-600">{runReport.partials === 0 ? t.image_studio_stream_report_none.replace('%s', String(Math.round(runReport.durationMs / 1000))) : t.image_studio_stream_report_late.replace('%s', String(Math.round((runReport.firstPartialMs ?? 0) / 1000)))}</p>}{images.length === 0 && savedOnly.length === 0 && !loading && !savedImages.failed ? <div className="rounded-2xl border border-dashed border-gray-300 bg-gray-50 p-12 text-center text-sm text-gray-500">{t.image_studio_empty}</div> : <div className="grid grid-cols-1 gap-6 md:grid-cols-2">{loading && <article className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm"><div className={`relative ${aspectClass(ratio)} bg-gray-100`}>{streamPreview ? <img data-testid="image-studio-stream-preview" src={streamPreview} alt={t.image_studio_streaming_refining} className="h-full w-full object-cover" /> : <div className="h-full w-full animate-pulse bg-gray-200" />}{streamPreview && <span data-testid="image-studio-stream-badge" className="absolute right-3 top-3 rounded-full bg-blue-600/90 px-3 py-1 text-xs font-bold text-white">{t.image_studio_streaming_preview_badge}</span>}</div><p className="px-4 py-4 text-sm font-semibold text-gray-500"><span>{t.image_studio_generating}</span> · {elapsed}s</p>{streamPreview && <p data-testid="image-studio-stream-hint" className="border-t border-blue-100 bg-blue-50 px-4 py-2.5 text-xs font-semibold text-blue-700">{t.image_studio_streaming_refining}</p>}{!streamPreview && elapsed >= STREAM_WAIT_HINT_SECONDS && <p data-testid="image-studio-stream-waiting" className="border-t border-amber-100 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-800">{t.image_studio_stream_waiting.replace('%s', String(elapsed))}</p>}</article>}{images.map((image) => <article key={image.id} className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm transition hover:shadow-md"><div className={`relative ${aspectClass(image.aspectRatio)} bg-gray-100`}><img src={image.url} alt={image.prompt} className="h-full w-full object-cover" /><span className="absolute left-3 top-3 rounded-full bg-white/90 px-3 py-1 text-xs font-bold text-gray-700">{image.aspectRatio}</span>{image.saved === true || savedIdSet.has(image.id) ? <span data-testid="image-saved-badge" title={t.image_studio_saved_badge_hint} className="absolute right-3 top-14 rounded-full bg-emerald-600/90 px-3 py-1 text-xs font-bold text-white">✓ {t.image_studio_saved_badge}</span> : null}{image.preview && <span data-testid="image-preview-badge" title={t.image_studio_gallery_preview_hint} className="absolute right-3 top-3 rounded-full bg-amber-500/90 px-3 py-1 text-xs font-bold text-white">⚠ {t.image_studio_gallery_preview_badge}</span>}</div>{cardError?.id === image.id && <div className="border-t border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700">{cardError.message}</div>}<div className="grid grid-cols-2 gap-2 p-4"><button onClick={() => download(image)} className="rounded-lg border border-gray-200 bg-white px-2 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 active:bg-gray-200">⬇ {image.preview ? t.image_studio_download_preview : t.image_studio_download}</button><button onClick={() => void copy(image.prompt)} className="rounded-lg border border-gray-200 bg-white px-2 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 active:bg-gray-200">📋 {t.image_studio_copy_prompt}</button><button onClick={() => void runCardAction(image, 'regenerate')} disabled={busy?.id === image.id} className="rounded-lg border border-gray-200 bg-white px-2 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 active:bg-gray-200 disabled:opacity-60">{busy?.id === image.id && busy.action === 'regenerate' ? <span className="inline-block animate-spin">◌</span> : '🔄'} {busy?.id === image.id && busy.action === 'regenerate' ? t.image_studio_regenerate_generating : t.image_studio_regenerate}</button><button onClick={() => void runCardAction(image, 'variation')} disabled={busy?.id === image.id} className="rounded-lg border border-gray-200 bg-white px-2 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 active:bg-gray-200 disabled:opacity-60">{busy?.id === image.id && busy.action === 'variation' ? <span className="inline-block animate-spin">◌</span> : '✨'} {busy?.id === image.id && busy.action === 'variation' ? t.image_studio_variation_generating : t.image_studio_variation}</button></div></article>)}{savedOnly.map((entry, index) => <SavedImageCard key={entry.key} entry={entry} autoLoad={index < SAVED_PREVIEW_AUTOLOAD} onDownloadError={() => setSavedDownloadError(true)} testId="image-gallery-saved-card" />)}</div>}</section>
    <section className="rounded-2xl border border-gray-100 bg-white p-6 shadow-sm"><h2 className="text-lg font-bold text-gray-900">{t.image_studio_upload_title}</h2><label className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-blue-200 bg-blue-50/50 p-8 text-center transition hover:bg-blue-50"><span className="text-3xl">⬆️</span><span className="mt-2 text-sm font-semibold text-blue-700">{t.image_studio_upload_dropzone}</span><input type="file" accept="image/*" multiple className="hidden" onChange={(e) => handleFiles(e.target.files)} /></label>{uploads.length > 0 && <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">{uploads.map((file) => <div key={file.url} className="overflow-hidden rounded-xl border" data-testid="upload-card"><img src={file.url} className="aspect-square w-full object-cover" alt={file.name} /><p className="truncate p-2 text-xs text-gray-600">{file.name}</p>{file.status === 'ready' ? <div className="m-2 space-y-1.5"><label className="block text-[10px] font-bold uppercase tracking-wide text-gray-500" data-testid="upload-change-label">{t.image_studio_upload_change_label}<textarea data-testid="upload-change-request" rows={2} value={file.changeRequest ?? ''} onChange={(e) => setUploadChangeRequest(file.url, e.target.value)} placeholder={t.image_studio_upload_change_placeholder} className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-1 text-xs font-normal normal-case tracking-normal text-gray-800 outline-none focus:border-blue-400" /></label>{uploadChangeMissing(file) && <p data-testid="upload-change-required" className="text-[10px] font-semibold leading-snug text-amber-700">{t.image_studio_upload_change_required}</p>}<button type="button" data-testid="upload-variation-btn" disabled={loading || uploadChangeMissing(file)} onClick={() => void runUploadVariation(file)} className="w-full rounded-lg bg-blue-600 px-2 py-1 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60">✨ {t.image_studio_upload_variation_btn}</button><p data-testid="upload-reference-active" className="text-[10px] leading-snug text-emerald-700">{t.image_studio_upload_reference_active.replace('%s', file.aspectRatio ?? '1:1')}</p></div> : <><button type="button" data-testid="upload-variation-btn" disabled className="m-2 cursor-not-allowed rounded-lg bg-gray-300 px-2 py-1 text-xs font-semibold text-white">✨ {t.image_studio_variation}</button><p className="mx-2 mb-2 text-[10px] leading-snug text-gray-500" data-testid="upload-no-reference">{file.status === 'reading' ? t.image_studio_upload_reading : t.image_studio_upload_reference_missing}</p></>}</div>)}</div>}</section>
  </div>;
}
