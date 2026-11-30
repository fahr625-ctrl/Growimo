// ── SSE route POST /api/image/stream (Option 1 Bild-Latenz, Owner 2026-10-07) ──
// Warum eine ROUTE und kein createServerFn: `createServerFn` liefert genau EIN
// serialisiertes Ergebnis zurück — die Zwischenbilder (Partial Images) wären
// damit erst NACH dem Endbild sichtbar und der Streaming-Vorteil wäre weg. Der
// Studio-Aufruf braucht also eine echte, inkrementell flushende HTTP-Antwort.
// Deshalb exakt das bestehende SSE-Muster aus src/api/generate-stream.ts
// (__session-Cookie + JWKS-Verify aus src/api/tracking.ts, Heartbeat,
// ReadableStream → text/event-stream, gleiche Verdrahtung in vercel-entry.ts
// und serve.ts) — kein neuer Auth-Weg, keine zweite Streaming-Technik.
//
// Contract (Client: src/lib/image-studio-stream.ts):
//   • jedes Zwischenbild  → `{"type":"partial","index":n,"dataUrl":"data:image/…"}`
//   • am Ende             → `{"type":"done","url":…,"mode":…,"partials":n,"usedFallback":bool}`
//   • Fehler              → `{"type":"error","message":…}` (danach Ende, kein Hänger)
// Kommentarzeilen `: heartbeat` (alle HEARTBEAT_MS) halten die Verbindung
// während der ~80 s OpenAI-Inferenz offen — sie sind KEINE Events.
//
// Fail-closed (Punkt 3 der Vorgabe): ob streaming geschlappt hat, entscheidet
// allein `generateImageStreaming` (bei Fehlern OHNE vorheriges Zwischenbild
// liefert es intern den klassischen Pfad, `usedFallback: true`). Diese Route
// reicht nur durch und macht KEINEN zweiten Modell-Call.
import { verifySessionSubject } from "./tracking";
import { sanitizeReferenceImageData } from "../ai/image-providers/reference";
import { isImageAspectRatio, type ImageAspectRatio } from "../ai/image-providers/types";
import type { ImageStreamOutcome, ImageStreamPartial } from "../ai/image-providers/generate";

export const IMAGE_STREAM_PATH = "/api/image/stream";

// One active image stream per user (analog generate-stream.ts: billiger
// Doppelklick-Schutz; der harte Schutz bleibt das Monatslimit).
const activeStreams = new Set<string>();

/** Heartbeat gegen Proxy-/Idle-Timeouts (die Inferenz dauert ~74–90 s). */
const HEARTBEAT_MS = 15_000;

/**
 * 2026-11-30 — Garantie „ein Lauf endet immer mit done oder error".
 *
 * Befund: Es gab keine Obergrenze. Der Modell-Aufruf konnte unbegrenzt warten;
 * dann kam weder `done` noch `error`, die Einheit blieb reserviert (die
 * Kompensation hängt an einem geworfenen Fehler) und der Stream lebte allein
 * vom Heartbeat weiter. Jetzt bricht ein Wächter den Lauf hart ab.
 *   1. Zeitlimit → AbortSignal an den Modell-Aufruf (echter Abbruch, damit die
 *      Verbindung zu OpenAI schließt und kein Geld weiterläuft),
 *   2. danach eine Schonfrist: hat der Lauf dann noch nicht geantwortet, wird
 *      der Stream mit einem `error`-Event geschlossen. Das ist der Rückfall für
 *      alles, was NICHT am Modell hängt (z. B. eine hängende DB-Abfrage).
 * Ein normaler `high`-Lauf braucht ~75–95 s (belegt: 94,7 s am 30.11.).
 */
const RUN_DEADLINE_MS = 180_000;
const ABORT_GRACE_MS = 15_000;

/** Notnagel-Meldung, wenn selbst der Abbruch nicht mehr durchkommt. */
const DEADLINE_MESSAGE =
  "Der Bilddienst hat nicht rechtzeitig geantwortet. Es wurde keine Einheit berechnet.";

export type ImageSseEvent =
  | { type: "partial"; index: number; dataUrl: string }
  | {
      type: "done";
      url: string;
      mode: ImageStreamOutcome["mode"];
      partials: number;
      usedFallback: boolean;
      /** K4-B: wurde das Original dauerhaft gespeichert? */
      saved?: boolean;
      /** Grund bei saved=false: capacity | unavailable | invalid | duplicate | error */
      saveReason?: string;
      /** generated_images.id — nur bei saved=true. */
      imageId?: string;
    }
  | { type: "error"; message: string };

function sseEncode(event: ImageSseEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

function sseHeaders(): Headers {
  return new Headers({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
}

export interface ImageStreamBody {
  prompt: string;
  aspectRatio: string;
  referenceImageData?: string;
  /** K4-B: optionale Projekt-Zuordnung für die dauerhafte Speicherung. */
  projectId?: string;
}

/** Body-Validierung identisch streng wie der ServerFn-Validator im Studio. */
export function parseImageStreamBody(body: unknown): ImageStreamBody | { error: string } {
  const raw = (body ?? {}) as Record<string, unknown>;
  const prompt = typeof raw.prompt === "string" ? raw.prompt.trim() : "";
  if (!prompt) return { error: "prompt is required" };
  const aspectRatio = isImageAspectRatio(raw.aspectRatio) ? raw.aspectRatio : "1:1";
  const projectId =
    typeof raw.projectId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw.projectId.trim())
      ? raw.projectId.trim()
      : undefined;
  return {
    prompt,
    aspectRatio,
    referenceImageData: sanitizeReferenceImageData(raw.referenceImageData),
    projectId,
  };
}

/**
 * Der eigentliche Event-Pfad — bewusst als eigene, exportierte Funktion, damit
 * die Reihenfolge-Garantie (partials VOR done, inkrementell geflusht) ohne
 * Netzwerk und ohne OpenAI-Aufruf getestet werden kann (Test-Hook `generate`).
 */
/** Ergebnis der dauerhaften Speicherung (K4-B) — optional, nie blockierend. */
export interface ImageStreamSaveOutcome {
  saved: boolean;
  reason?: string;
  imageId?: string;
}

export async function emitImageStreamEvents(args: {
  body: ImageStreamBody;
  send: (event: ImageSseEvent) => void;
  /** Test-Hook; Default = echte gpt-image-2-Streaming-Funktion. */
  generate?: (onPartial: (partial: ImageStreamPartial) => void) => Promise<ImageStreamOutcome>;
  /**
   * 2026-11-30: Abbruch-Signal der Route. Reicht es an den Modell-Aufruf durch,
   * damit ein Hänger das Zeitlimit als Fehler beendet (und die Einheit
   * kompensiert wird) statt den Stream ewig offen zu halten.
   */
  signal?: AbortSignal;
  /**
   * K4-B: wird NACH dem Endbild aufgerufen (dauerhafte Speicherung). Ein Fehler
   * hier darf den erfolgreichen Lauf NIE kaputtmachen — die Generierung ist
   * bezahlt, das Bild bleibt in der Sitzung (K4-A-Pfad).
   */
  finalize?: (outcome: ImageStreamOutcome) => Promise<ImageStreamSaveOutcome | null>;
}): Promise<ImageStreamOutcome> {
  const generate =
    args.generate ??
    (async (onPartial) => {
      const mod = await import("../ai/image-providers/generate");
      return mod.generateImageStreaming(
        args.body.prompt,
        args.body.aspectRatio as ImageAspectRatio,
        args.body.referenceImageData,
        onPartial,
        { signal: args.signal },
      );
    });

  // Jedes Zwischenbild geht SOFORT raus (kein Puffern bis zum Ende).
  const outcome = await generate((partial) => {
    args.send({ type: "partial", index: partial.index, dataUrl: partial.dataUrl });
  });
  // K4-B: Speicherung NACH dem Endbild, aber VOR dem done-Event — so erfährt die
  // UI im selben Ereignis, ob das Original dauerhaft liegt oder nicht.
  let save: ImageStreamSaveOutcome | null = null;
  if (args.finalize) {
    try {
      save = await args.finalize(outcome);
    } catch {
      save = { saved: false, reason: "error" };
    }
  }
  args.send({
    type: "done",
    url: outcome.url,
    mode: outcome.mode,
    partials: outcome.partials,
    usedFallback: outcome.usedFallback,
    ...(save ? { saved: save.saved, saveReason: save.reason, imageId: save.imageId } : {}),
  });
  return outcome;
}

export async function handleImageStreamApi(
  req: Request,
  pathname: string,
): Promise<Response | null> {
  if (pathname !== IMAGE_STREAM_PATH) return null;
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  // Auth FIRST (vor dem Öffnen des Streams): __session-Cookie + JWKS-Verify.
  const subject = await verifySessionSubject(req);
  if (!subject) return Response.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = parseImageStreamBody(body);
  if ("error" in parsed) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }

  if (activeStreams.has(subject)) {
    return Response.json({ error: "Stream already running" }, { status: 429 });
  }
  try {
    const { assertRateOk } = await import("../lib/usage-guard");
    await assertRateOk(subject);
  } catch (err) {
    return Response.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Zu viele Anfragen. Bitte einen Moment warten.",
      },
      { status: 429 },
    );
  }
  // Owner-Regel 2026-11-23 („Kostenpflichtiges ist vorher sichtbar"): Ein
  // aufgebrauchtes Kontingent wird VOR dem Öffnen des SSE-Streams gemeldet —
  // mit echtem Fehlerstatus (402) und maschinenlesbarem Code statt HTTP 200 mit
  // Limit-Meldung im Stream (das sah aus wie ein startender Lauf). Die reine
  // Prüfung verbraucht NICHTS; die harte, atomare Sperre bleibt unverändert
  // `withGenerationGuard` weiter unten (Parallel-/Race-Fall).
  try {
    const { assertCanGenerate } = await import("../lib/usage-guard");
    await assertCanGenerate(subject, "de");
  } catch (err) {
    const limitErr = err as { code?: string; message?: string; remaining?: number; limit?: number; planTier?: string };
    if (limitErr?.code === "USAGE_LIMIT") {
      return Response.json(
        {
          error: limitErr.message ?? "Kontingent aufgebraucht.",
          code: "USAGE_LIMIT",
          remaining: limitErr.remaining ?? 0,
          limit: limitErr.limit ?? 0,
          planTier: limitErr.planTier ?? "free",
        },
        { status: 402 },
      );
    }
    // Alles andere (DB nicht erreichbar o. Ä.): fail-open — der Guard im Stream
    // entscheidet weiterhin, und ein Infrastrukturfehler darf keinen Lauf
    // verhindern, der bezahlt werden würde.
  }

  activeStreams.add(subject);

  // K4-B: Identität für die Speicherung einmal auflösen (clerk_id → users.id UUID).
  // Fail-closed: ohne users-Zeile wird nicht gespeichert, der Lauf selbst bleibt
  // aber erfolgreich (bezahlte Generierung darf nie an der Ablage scheitern).
  const { tryResolveUserId } = await import("../lib/generated-images-save");
  const ownerUserId = await tryResolveUserId(subject);

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      let closed = false;
      const send = (event: ImageSseEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(sseEncode(event)));
        } catch {
          // Client ist weg — ab hier nichts mehr schreiben.
          closed = true;
        }
      };
      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": heartbeat\n\n"));
        } catch {
          closed = true;
        }
      }, HEARTBEAT_MS);

      // ── Wächter: der Lauf endet IMMER mit done oder error ──────────────────
      const abort = new AbortController();
      let deadlineHit = false;
      const deadlineTimer = setTimeout(() => {
        deadlineHit = true;
        console.warn(
          `[image-stream] Zeitlimit ${RUN_DEADLINE_MS} ms erreicht — Lauf wird abgebrochen.`,
        );
        abort.abort(new Error(DEADLINE_MESSAGE));
      }, RUN_DEADLINE_MS);
      // Schonfrist-Rückfall: hängt etwas, das der Abbruch nicht erreicht.
      const hardStopTimer = setTimeout(() => {
        send({ type: "error", message: DEADLINE_MESSAGE });
        closed = true;
        try {
          controller.close();
        } catch {
          /* schon zu */
        }
      }, RUN_DEADLINE_MS + ABORT_GRACE_MS);

      try {
        // Phase 8.2 — 1 Bild = 1 Generierung: identische Quota-Kette wie der
        // ServerFn-Pfad (withGenerationGuard reserviert atomar und kompensiert
        // bei Fehlern → netto 0 bei Fehlschlag). Owner-Override bleibt.
        const { withGenerationGuard } = await import("../lib/usage-guard");
        // FIX-BLOCK 1: Aktion + Format im usage_events-Ledger zuordnen.
        const startedAt = Date.now();
        await withGenerationGuard(
          subject,
          () =>
            emitImageStreamEvents({
              body: parsed,
              send,
              signal: abort.signal,
              finalize: ownerUserId
                ? async (outcome) => {
                    const { saveGeneratedImage } = await import("../lib/generated-images-service");
                    const result = await saveGeneratedImage({
                      userId: ownerUserId,
                      dataUrl: outcome.url,
                      aspectRatio: parsed.aspectRatio,
                      prompt: parsed.prompt,
                      projectId: parsed.projectId ?? null,
                    });
                    return { saved: result.saved, reason: result.reason, imageId: result.imageId };
                  }
                : undefined,
            }),
          "de",
          { action: "image_stream", detail: parsed.aspectRatio },
        );
        // Ein erfolgreicher Lauf hinterlässt eine Spur. Ohne diese Zeile war im
        // Vercel-Log nach „DB schema ready" nur Stille — Erfolg und Hänger sahen
        // identisch aus (genau daran wurde der Lauf am 30.11. verkannt).
        console.log(
          `[image-stream] done in ${Date.now() - startedAt} ms (${parsed.aspectRatio}).`,
        );
      } catch (err) {
        // Ehrlicher Fehler statt Zombie-Promise: der Client bekommt ein
        // `error`-Event, danach wird der Stream geschlossen.
        const message =
          deadlineHit || abort.signal.aborted
            ? DEADLINE_MESSAGE
            : err instanceof Error
              ? err.message
              : "Unbekannter Fehler";
        console.warn("[image-stream] Lauf beendet mit Fehler:", message);
        send({ type: "error", message });
      } finally {
        clearTimeout(deadlineTimer);
        clearTimeout(hardStopTimer);
        clearInterval(heartbeat);
        closed = true;
        activeStreams.delete(subject);
        try {
          controller.close();
        } catch {
          // bereits geschlossen/fehlerhaft — unkritisch
        }
      }
    },
    cancel() {
      activeStreams.delete(subject);
    },
  });

  return new Response(stream, { status: 200, headers: sseHeaders() });
}
