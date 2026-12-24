// ── Server-only SQL layer for projects & generated content ────────────────────
// This module must ONLY be imported from `createServerFn()` handlers or API
// routes — never from client code. It reads `process.env.DATABASE_URL`, which
// only exists on the server.
//
// All returned `created_at` values are coerced to ISO strings (the TanStack
// Start serializer does not round-trip Date objects reliably; the client-facing
// store layer converts them back to `Date`).
import { getDb } from "./index";
import type { ContentType } from "~/ai/types";
import { decideUserEmail, isRealEmail, normalizeEmail } from "./user-email";

// ── Row shapes (already JSON-safe) ────────────────────────────────────────────

export interface RawContent {
  id: string;
  projectId: string;
  contentType: ContentType;
  title: string;
  body: string;
  createdAt: string; // ISO string
  metadata?: Record<string, unknown>;
}

export interface RawProject {
  id: string;
  userId: string;
  title: string;
  productIdea: string;
  contentTypes: ContentType[];
  status: string;
  createdAt: string; // ISO string
  favorite: boolean;
  versions: RawContent[][];
  /** Optional project-level metadata (F6 Strategie-Brief unter metadata.brief). */
  metadata?: Record<string, unknown>;
}

export interface RawStats {
  projectCount: number;
  contentCount: number;
  distinctTypes: number;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Parse a possibly-stringified JSONB value. */
function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

function isoString(value: unknown): string {
  if (value == null) return new Date(0).toISOString();
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

/** Minimaler Typ des Neon-SQL-Executors — Tests injizieren hier einen Fake. */
export type SqlTag = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<Record<string, unknown>[]>;

export interface EnsureUserRowOptions {
  /** SQL-Executor (Tests). Default: `getDb()`. */
  sql?: SqlTag;
  /**
   * Echte Session-E-Mail. `undefined` = selbst ermitteln
   * (`src/lib/session-email.ts`), `null` = ausdrücklich keine vorhanden.
   */
  sessionEmail?: string | null;
  /** Unterdrückt die Session-Ermittlung vollständig (Skripte/Backfills). */
  skipSessionEmail?: boolean;
}

/**
 * Resolve a clerk_id (or the "anonymous" fallback) to the users table UUID.
 * Creates the user row on first use so the app works even before the app-shell
 * `ensureUser` effect has run.
 *
 * FIX 2026-10-24 (Owner-Auftrag „ensureUserRow-E-Mail"): Wird KEINE E-Mail
 * übergeben, wurde bisher `anon-<clerkId>@growimo.local` geschrieben — auch bei
 * einem Nutzer mit echter Adresse. Dadurch fand `isBetaUserEmail()` nichts mehr
 * und der lebenslange Beta-Rabatt (50 %) war still weg. Jetzt gilt:
 *   · echte E-Mail des Aufrufers  → wird geschrieben (wie bisher),
 *   · sonst echte Session-E-Mail  → heilt einen Platzhalter bzw. legt die Zeile
 *     direkt mit echter Adresse an (Regeln in `./user-email.ts`),
 *   · eine vorhandene ECHTE E-Mail wird NIE durch einen Platzhalter ersetzt.
 */
export async function ensureUserRow(
  clerkId: string,
  email?: string,
  name?: string,
  opts: EnsureUserRowOptions = {},
): Promise<string> {
  const sql = (opts.sql ?? getDb()) as SqlTag;
  const provided = normalizeEmail(email);
  const displayName = name && name.trim() ? name.trim() : null;

  // ── Fall A: der Aufrufer kennt die echte E-Mail (app-shell `ensureUser`) ────
  // Unverändertes Verhalten: direkt schreiben, kein zusätzlicher Read.
  if (provided) return upsertUserRow(sql, clerkId, provided, displayName);

  // ── Fall B: kein E-Mail-Argument — das sind ALLE Generierungs-/Speicherpfade
  //    und damit genau der Pfad, der den Befund ausgelöst hat. ───────────────
  const existing = await sql`SELECT id, email FROM users WHERE clerk_id = ${clerkId} LIMIT 1`;
  const row = existing[0] as { id?: unknown; email?: unknown } | undefined;
  const existingId = row?.id != null ? String(row.id) : null;
  const existingEmail = row?.email == null ? null : String(row.email);

  // Schnellpfad: Zeile existiert mit ECHTER E-Mail und es ist kein Name zu
  // setzen → nichts zu tun (kein Clerk-Aufruf, kein Write).
  if (existingId && isRealEmail(existingEmail) && !displayName) return existingId;

  let sessionEmail: string | null = null;
  if (!opts.skipSessionEmail) {
    sessionEmail =
      opts.sessionEmail !== undefined
        ? normalizeEmail(opts.sessionEmail)
        : await resolveSessionEmail(clerkId);
  }

  const decision = decideUserEmail({
    clerkId,
    existingEmail,
    sessionEmail,
    rowExists: Boolean(existingId),
  });

  // Nichts zu ändern (kein Wechsel, kein Name) → nur die ID zurückgeben.
  if (!decision.changed && existingId) {
    if (displayName) {
      await sql`UPDATE users SET name = ${displayName}, updated_at = NOW()
                 WHERE id = ${existingId}::uuid`;
    }
    return existingId;
  }

  return upsertUserRow(sql, clerkId, decision.email, displayName);
}

/** Session-E-Mail fail-open ermitteln (nie werfen, nie eine echte löschen). */
async function resolveSessionEmail(clerkId: string): Promise<string | null> {
  try {
    const { getSessionEmailFor } = await import('../lib/session-email');
    return await getSessionEmailFor(clerkId);
  } catch {
    return null;
  }
}

/**
 * Der eigentliche Upsert. Die E-Mail wird zusätzlich in SQL geschützt
 * (Race-Absicherung, falls zwischen Read und Write eine parallele Anfrage die
 * Zeile mit einer echten Adresse angelegt hat):
 *   · vorhandene echte E-Mail + neuer Platzhalter → vorhandene bleibt,
 *   · vorhandener Platzhalter + neue echte E-Mail → wird geheilt.
 */
async function upsertUserRow(
  sql: SqlTag,
  clerkId: string,
  mail: string,
  displayName: string | null,
): Promise<string> {
  try {
    const rows = await sql`
      INSERT INTO users (clerk_id, email, name)
      VALUES (${clerkId}, ${mail}, ${displayName})
      ON CONFLICT (clerk_id) DO UPDATE
        SET email = CASE
              WHEN users.email IS NULL OR users.email = '' THEN EXCLUDED.email
              WHEN users.email ILIKE 'anon-%@growimo.local'
                   AND EXCLUDED.email NOT ILIKE 'anon-%@growimo.local' THEN EXCLUDED.email
              WHEN EXCLUDED.email ILIKE 'anon-%@growimo.local' THEN users.email
              ELSE EXCLUDED.email
            END,
            name = COALESCE(EXCLUDED.name, users.name),
            updated_at = NOW()
      RETURNING id
    `;
    return String(rows[0].id);
  } catch (err) {
    // Zweiter Konfliktpfad (Clerk-Migration, Plan §3.5 Punkt 2): dieselbe
    // E-Mail existiert bereits unter einer ANDEREN clerk_id. Genau das ist
    // nach dem Wechsel auf die Production-Instanz der Normalfall für jeden
    // Bestandsnutzer, dessen users-Zeile noch die ALTE Clerk-ID trägt:
    // neuer `sub` + bereits vorhandene E-Mail. Das alte Verhalten ließ den
    // INSERT hart scheitern (UNIQUE `users_email_key`), und der Aufrufer
    // (src/routes/app.tsx) fing den Fehler nur mit console.error → der Nutzer
    // landete OHNE Meldung in einem leeren Workspace.
    //
    // Postgres erlaubt nur EIN `ON CONFLICT`-Ziel pro INSERT, deshalb ist der
    // E-Mail-Pfad hier als Heilung nachgezogen: die BESTEHENDE Zeile (gleiche
    // E-Mail) übernimmt die neue clerk_id. `users.id` bleibt unberührt →
    // Projekte, Inhalte, Nutzung und das Abo bleiben verbunden.
    if (!isEmailUniqueViolation(err)) throw err;
    const healed = await sql`
      UPDATE users
         SET clerk_id = ${clerkId},
             name = COALESCE(${displayName}, name),
             updated_at = NOW()
       WHERE lower(email) = lower(${mail})
         AND clerk_id <> ${clerkId}
      RETURNING id
    `;
    // KORREKTUR 2026-10-09: Nicht „0 Zeilen" ist der Fehlerfall, sondern
    // „NICHT GENAU EINE Zeile". `lower(email)` ist nicht UNIQUE (keine
    // funktionaler Index), also könnte der UPDATE bei mehreren Zeilen mit
    // derselben E-Mail MEHRERE `users.id`-Zeilen auf dieselbe clerk_id
    // umschreiben → danach existieren zwei Zeilen mit identischer clerk_id
    // (Verletzung der 1:1-Annahme, Projekte/Nutzung nicht mehr eindeutig
    // zuordenbar). Fail-closed heißt hier: bei 0 ODER >1 geheilter Zeile den
    // Original-Fehler werfen statt eine mehrdeutige Heilung zu akzeptieren.
    if (healed.length !== 1) throw err; // nicht genau eine Zeile geheilt → Original-Fehler
    return String(healed[0].id);
  }
}

/**
 * Eng gefasster Diskriminator für die UNIQUE-Verletzung auf `users.email`
 * (Postgres 23505). Absichtlich NICHT allgemein: eine Kollision auf
 * `users_clerk_id_key` darf den E-Mail-Heilungspfad nicht auslösen.
 */
function isEmailUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string; message?: string } | null;
  if (!e || e.code !== '23505') return false;
  if (e.constraint) return e.constraint === 'users_email_key';
  return typeof e.message === 'string' && /users_email_key|users\.email/i.test(e.message);
}

/** Returns the users UUID for a clerk_id, or null if the user has no row yet. */
async function resolveUserId(clerkId: string): Promise<string | null> {
  const sql = getDb();
  const rows = await sql`SELECT id FROM users WHERE clerk_id = ${clerkId} LIMIT 1`;
  return rows.length > 0 ? String(rows[0].id) : null;
}

// ── Mapping ───────────────────────────────────────────────────────────────────

export function mapContentRow(row: Record<string, unknown>): RawContent {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    contentType: row.content_type as ContentType,
    title: row.title == null ? "" : String(row.title),
    body: row.body == null ? "" : String(row.body),
    createdAt: isoString(row.created_at),
    metadata: parseJson<Record<string, unknown> | undefined>(row.metadata, undefined),
  };
}

export function mapProjectRow(row: Record<string, unknown>): RawProject {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title),
    productIdea: row.product_idea == null ? "" : String(row.product_idea),
    contentTypes: parseJson<ContentType[]>(row.content_types, []),
    status: row.status == null ? "completed" : String(row.status),
    createdAt: isoString(row.created_at),
    favorite: Boolean(row.favorite),
    versions: (parseJson<RawContent[][]>(row.versions, []) ?? []).map((version) =>
      (version ?? []).map((c) => ({
        ...c,
        createdAt: isoString(c?.createdAt),
      })),
    ),
    metadata: parseJson<Record<string, unknown> | undefined>(row.metadata, undefined),
  };
}

// ── Queries ───────────────────────────────────────────────────────────────────

export async function qEnsureUser(
  clerkId: string,
  email?: string,
  name?: string,
): Promise<string> {
  return ensureUserRow(clerkId, email, name);
}

export async function qSaveProject(
  userId: string,
  project: {
    title: string;
    productIdea: string;
    contentTypes: ContentType[];
    status: string;
    /** Optional project-level metadata (F6: metadata.brief). */
    metadata?: Record<string, unknown>;
  },
  contents: {
    contentType: ContentType;
    title: string;
    body: string;
    metadata?: Record<string, unknown>;
  }[],
): Promise<{ project: RawProject; contents: RawContent[] }> {
  const sql = getDb();
  const uid = await ensureUserRow(userId);

  // versions history starts with the initial content snapshot (mirrors the
  // previous in-memory behaviour: versions[0] === first saved contents).
  const versionsSnapshot = contents.map((c) => ({
    contentType: c.contentType,
    title: c.title,
    body: c.body,
    metadata: c.metadata ?? {},
  }));

  const projectRows = await sql`
    INSERT INTO projects (user_id, title, product_idea, content_types, status, favorite, versions, metadata)
    VALUES (
      ${uid},
      ${project.title},
      ${project.productIdea},
      ${JSON.stringify(project.contentTypes)},
      ${project.status},
      false,
      ${JSON.stringify([versionsSnapshot])},
      ${JSON.stringify(project.metadata ?? {})}
    )
    RETURNING *
  `;
  const projectRow = projectRows[0];

  const savedContents: RawContent[] = [];
  for (const c of contents) {
    const contentRows = await sql`
      INSERT INTO generated_content (project_id, user_id, content_type, title, body, metadata)
      VALUES (
        ${projectRow.id},
        ${uid},
        ${c.contentType},
        ${c.title},
        ${c.body},
        ${JSON.stringify(c.metadata ?? {})}
      )
      RETURNING *
    `;
    savedContents.push(mapContentRow(contentRows[0]));
  }

  const rawProject = mapProjectRow(projectRow);
  return { project: rawProject, contents: savedContents };
}

export async function qGetProjectsByUser(userId: string): Promise<RawProject[]> {
  const uid = await resolveUserId(userId);
  if (!uid) return [];
  const sql = getDb();
  const rows = await sql`
    SELECT p.*, u.clerk_id AS user_clerk_id
    FROM projects p
    JOIN users u ON p.user_id = u.id
    WHERE u.id = ${uid}
    ORDER BY p.created_at DESC
  `;
  return rows.map((r) => {
    const mapped = mapProjectRow(r);
    mapped.userId = String(r.user_clerk_id ?? userId);
    return mapped;
  });
}

export async function qGetProject(projectId: string): Promise<RawProject | null> {
  const sql = getDb();
  const rows = await sql`
    SELECT p.*, u.clerk_id AS user_clerk_id
    FROM projects p
    JOIN users u ON p.user_id = u.id
    WHERE p.id = ${projectId}
    LIMIT 1
  `;
  if (rows.length === 0) return null;
  const mapped = mapProjectRow(rows[0]);
  mapped.userId = String(rows[0].user_clerk_id);
  return mapped;
}

export async function qGetProjectContent(projectId: string): Promise<RawContent[]> {
  const sql = getDb();
  const rows = await sql`
    SELECT * FROM generated_content
    WHERE project_id = ${projectId}
    ORDER BY created_at ASC
  `;
  return rows.map(mapContentRow);
}

export async function qGetAllContentByUser(
  userId: string,
): Promise<(RawContent & { projectTitle: string })[]> {
  const uid = await resolveUserId(userId);
  if (!uid) return [];
  const sql = getDb();
  const rows = await sql`
    SELECT gc.*, p.title AS project_title
    FROM generated_content gc
    JOIN projects p ON gc.project_id = p.id
    WHERE gc.user_id = ${uid}
    ORDER BY gc.created_at DESC
  `;
  return rows.map((r) => ({ ...mapContentRow(r), projectTitle: String(r.project_title ?? "") }));
}

/**
 * Owner-Entscheidung 2026-11-14 („erst speichern, dann buchen") — findet ein
 * bereits gespeichertes Etsy-Listing DESSELBEN Auftrags wieder.
 *
 * Der Auftrag wird über zwei Merkmale erkannt, die beide am Projekt hängen
 * (projects.metadata, gesetzt von `qSaveProject`):
 *   · `runKey`        — vom Client mitgeschickter Lauf-Schlüssel, der den Reload
 *                       überlebt (exakt, auch wenn der Nutzer den Text ändert)
 *   · `runFingerprint`— serverseitig gebildet aus Konto + Content-Type +
 *                       Produktidee + Tonalität (Fallback, wenn der Client keinen
 *                       Schlüssel (mehr) hat)
 * Beides nur innerhalb des Zeitfensters, damit derselbe Auftrag Tage später
 * wieder eine echte Generierung ist. Gelesen wird ausschließlich — nichts wird
 * angelegt, nichts verändert.
 */
export async function qFindEtsyLibraryRun(
  clerkUserId: string,
  runKey: string | null,
  fingerprint: string,
  windowMs: number,
): Promise<RawContent | null> {
  if (!clerkUserId) return null;
  const sql = getDb();
  const rows = await sql`
    SELECT gc.*
    FROM generated_content gc
    JOIN projects p ON p.id = gc.project_id
    JOIN users u ON u.id = gc.user_id
    WHERE u.clerk_id = ${clerkUserId}
      AND gc.content_type = 'etsy_listing'
      AND p.created_at > NOW() - (${Math.max(0, Math.round(windowMs))} * INTERVAL '1 millisecond')
      AND (
        (${runKey}::text IS NOT NULL AND p.metadata->>'runKey' = ${runKey}::text)
        OR p.metadata->>'runFingerprint' = ${fingerprint}
      )
    ORDER BY gc.created_at DESC
    LIMIT 1
  `;
  if (rows.length === 0) return null;
  return mapContentRow(rows[0]);
}

export async function qGetRecentProjects(
  userId: string,
  limit: number,
): Promise<RawProject[]> {
  const uid = await resolveUserId(userId);
  if (!uid) return [];
  const sql = getDb();
  const rows = await sql`
    SELECT p.*, u.clerk_id AS user_clerk_id
    FROM projects p
    JOIN users u ON p.user_id = u.id
    WHERE u.id = ${uid}
    ORDER BY p.created_at DESC
    LIMIT ${limit}
  `;
  return rows.map((r) => {
    const mapped = mapProjectRow(r);
    mapped.userId = String(r.user_clerk_id ?? userId);
    return mapped;
  });
}

export async function qGetStats(userId: string): Promise<RawStats> {
  const uid = await resolveUserId(userId);
  if (!uid) {
    return { projectCount: 0, contentCount: 0, distinctTypes: 0 };
  }
  const sql = getDb();
  const [projectCountRows, contentCountRows, typeRows] = await Promise.all([
    sql`SELECT COUNT(*) AS n FROM projects WHERE user_id = ${uid}`,
    sql`SELECT COUNT(*) AS n FROM generated_content WHERE user_id = ${uid}`,
    sql`SELECT DISTINCT content_type FROM generated_content WHERE user_id = ${uid}`,
  ]);
  return {
    projectCount: Number(projectCountRows[0]?.n ?? 0),
    contentCount: Number(contentCountRows[0]?.n ?? 0),
    distinctTypes: typeRows.length,
  };
}

export async function qToggleFavorite(projectId: string): Promise<RawProject | null> {
  const sql = getDb();
  const rows = await sql`
    UPDATE projects SET favorite = NOT favorite, updated_at = NOW()
    WHERE id = ${projectId}
    RETURNING *
  `;
  if (rows.length === 0) return null;
  return mapProjectRow(rows[0]);
}

export async function qGetFavoriteProjects(userId: string): Promise<RawProject[]> {
  const uid = await resolveUserId(userId);
  if (!uid) return [];
  const sql = getDb();
  const rows = await sql`
    SELECT p.*, u.clerk_id AS user_clerk_id
    FROM projects p
    JOIN users u ON p.user_id = u.id
    WHERE u.id = ${uid} AND p.favorite = true
    ORDER BY p.created_at DESC
  `;
  return rows.map((r) => {
    const mapped = mapProjectRow(r);
    mapped.userId = String(r.user_clerk_id ?? userId);
    return mapped;
  });
}

export async function qDuplicateProject(
  projectId: string,
  userId: string,
): Promise<RawProject | null> {
  const sql = getDb();
  const uid = await ensureUserRow(userId);
  const existingRows = await sql`
    SELECT * FROM projects WHERE id = ${projectId} LIMIT 1
  `;
  if (existingRows.length === 0) return null;
  const existing = existingRows[0];

  const contentsRows = await sql`
    SELECT * FROM generated_content WHERE project_id = ${projectId}
  `;
  const contents = contentsRows.map(mapContentRow);

  // Deep-clone versions history with new ids (mirrors in-memory behaviour).
  const existingVersions = parseJson<RawContent[][]>(existing.versions, []);
  const clonedVersions = existingVersions.map((version) =>
    (version ?? []).map((c) => ({
      contentType: c.contentType,
      title: c.title,
      body: c.body,
      metadata: c.metadata ?? {},
    })),
  );

  const newProjectRows = await sql`
    INSERT INTO projects (user_id, title, product_idea, content_types, status, favorite, versions)
    VALUES (
      ${uid},
      ${String(existing.title) + " (Kopie)"},
      ${existing.product_idea},
      ${JSON.stringify(parseJson<ContentType[]>(existing.content_types, []))},
      ${existing.status ?? "completed"},
      false,
      ${JSON.stringify(clonedVersions)}
    )
    RETURNING *
  `;
  const newProjectRow = newProjectRows[0];

  for (const c of contents) {
    await sql`
      INSERT INTO generated_content (project_id, user_id, content_type, title, body, metadata)
      VALUES (
        ${newProjectRow.id},
        ${uid},
        ${c.contentType},
        ${c.title},
        ${c.body},
        ${JSON.stringify(c.metadata ?? {})}
      )
    `;
  }

  return mapProjectRow(newProjectRow);
}

export async function qUpdateChannel(
  projectId: string,
  contentType: ContentType,
  newContent: { title: string; body: string; metadata?: Record<string, unknown> },
): Promise<RawContent | null> {
  const sql = getDb();
  const projectRows = await sql`
    SELECT * FROM projects WHERE id = ${projectId} LIMIT 1
  `;
  if (projectRows.length === 0) return null;
  const projectRow = projectRows[0];

  const existing = await sql`
    SELECT * FROM generated_content
    WHERE project_id = ${projectId} AND content_type = ${contentType}
    LIMIT 1
  `;

  let row: Record<string, unknown>;
  if (existing.length > 0) {
    const updated = await sql`
      UPDATE generated_content
      SET title = ${newContent.title}, body = ${newContent.body}, metadata = ${JSON.stringify(newContent.metadata ?? {})}
      WHERE id = ${existing[0].id}
      RETURNING *
    `;
    row = updated[0];
  } else {
    const inserted = await sql`
      INSERT INTO generated_content (project_id, user_id, content_type, title, body, metadata)
      VALUES (
        ${projectId},
        ${projectRow.user_id},
        ${contentType},
        ${newContent.title},
        ${newContent.body},
        ${JSON.stringify(newContent.metadata ?? {})}
      )
      RETURNING *
    `;
    row = inserted[0];
    // Add the new channel to the project's content_types list
    const currentTypes = parseJson<ContentType[]>(projectRow.content_types, []);
    if (!currentTypes.includes(contentType)) {
      await sql`
        UPDATE projects SET content_types = ${JSON.stringify([...currentTypes, contentType])}, updated_at = NOW()
        WHERE id = ${projectId}
      `;
    }
  }
  return mapContentRow(row);
}

export async function qAddVersion(
  projectId: string,
  contents: {
    contentType: ContentType;
    title: string;
    body: string;
    metadata?: Record<string, unknown>;
  }[],
): Promise<RawProject | null> {
  const sql = getDb();
  const projectRows = await sql`
    SELECT * FROM projects WHERE id = ${projectId} LIMIT 1
  `;
  if (projectRows.length === 0) return null;
  const projectRow = projectRows[0];

  // Capture current content as an old version, then replace it.
  const currentRows = await sql`
    SELECT * FROM generated_content WHERE project_id = ${projectId}
  `;
  const currentContents = currentRows.map(mapContentRow);
  const currentVersions = parseJson<RawContent[][]>(projectRow.versions, []);
  const newVersions = [...currentVersions, currentContents];

  // Replace current content (delete + reinsert keeps ids fresh, mirrors in-memory)
  await sql`DELETE FROM generated_content WHERE project_id = ${projectId}`;
  for (const c of contents) {
    await sql`
      INSERT INTO generated_content (project_id, user_id, content_type, title, body, metadata)
      VALUES (${projectId}, ${projectRow.user_id}, ${c.contentType}, ${c.title}, ${c.body}, ${JSON.stringify(c.metadata ?? {})})
    `;
  }

  const updated = await sql`
    UPDATE projects SET versions = ${JSON.stringify(newVersions)}, updated_at = NOW()
    WHERE id = ${projectId}
    RETURNING *
  `;
  return mapProjectRow(updated[0]);
}

export async function qSetProjectVersion(
  projectId: string,
  versionIndex: number,
): Promise<RawContent[] | null> {
  const sql = getDb();
  const projectRows = await sql`
    SELECT * FROM projects WHERE id = ${projectId} LIMIT 1
  `;
  if (projectRows.length === 0) return null;
  const projectRow = projectRows[0];

  const versions = parseJson<RawContent[][]>(projectRow.versions, []);
  if (versionIndex < 0 || versionIndex >= versions.length) return null;
  const versionContents = versions[versionIndex] ?? [];

  // Replace current content with the version snapshot
  await sql`DELETE FROM generated_content WHERE project_id = ${projectId}`;
  for (const c of versionContents) {
    await sql`
      INSERT INTO generated_content (project_id, user_id, content_type, title, body, metadata)
      VALUES (${projectId}, ${projectRow.user_id}, ${c.contentType}, ${c.title}, ${c.body}, ${JSON.stringify(c.metadata ?? {})})
    `;
  }
  return versionContents;
}

export async function qDeleteProject(projectId: string): Promise<boolean> {
  const sql = getDb();
  const rows = await sql`DELETE FROM projects WHERE id = ${projectId} RETURNING id`;
  return rows.length > 0;
}

export async function qSearchProjects(
  userId: string,
  query: string,
): Promise<RawProject[]> {
  const uid = await resolveUserId(userId);
  if (!uid) return [];
  if (!query.trim()) return qGetProjectsByUser(userId);
  const sql = getDb();
  const rows = await sql`
    SELECT p.*, u.clerk_id AS user_clerk_id
    FROM projects p
    JOIN users u ON p.user_id = u.id
    WHERE u.id = ${uid} AND (p.title ILIKE ${`%${query}%`} OR p.product_idea ILIKE ${`%${query}%`})
    ORDER BY p.created_at DESC
  `;
  return rows.map((r) => {
    const mapped = mapProjectRow(r);
    mapped.userId = String(r.user_clerk_id ?? userId);
    return mapped;
  });
}

// ── F8 Veröffentlichungs-Kalender (publish_plan table) ───────────────────────
export interface PublishPlanRow {
  id: string;
  userId: string;
  projectId: string;
  assetId: string;
  channel: string;
  scheduledDate: string; // YYYY-MM-DD
  priorityScore: number;
  rank: number;
  bestTime: string | null;
  tasks: { id: string; label: string; done: boolean }[];
  title: string | null;
  rationale: string | null;
  createdAt: string;
  updatedAt: string;
}
function mapPublishPlanRow(row: Record<string, unknown>): PublishPlanRow {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    projectId: String(row.project_id),
    assetId: String(row.asset_id),
    channel: String(row.channel),
    scheduledDate:
      row.scheduled_date instanceof Date
        ? dateKeyFromDate(row.scheduled_date)
        : String(row.scheduled_date).slice(0, 10),
    priorityScore: Number(row.priority_score ?? 0),
    rank: Number(row.rank ?? 0),
    bestTime: row.best_time == null ? null : String(row.best_time),
    tasks: parseJson(row.tasks, []),
    title: row.title == null ? null : String(row.title),
    rationale: row.rationale == null ? null : String(row.rationale),
    createdAt: isoString(row.created_at),
    updatedAt: isoString(row.updated_at),
  };
}
function dateKeyFromDate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}
/** Upsert the full plan: each item keyed by (user_id, asset_id). */
export async function qSavePublishPlan(
  userId: string,
  items: Array<{
    assetId: string;
    projectId: string;
    channel: string;
    scheduledDate: string;
    priorityScore: number;
    rank: number;
    bestTime: string;
    tasks: unknown[];
    title: string;
    rationale: string;
  }>,
): Promise<PublishPlanRow[]> {
  const uid = await resolveUserId(userId);
  if (!uid) return [];
  const sql = getDb();
  for (const item of items) {
    await sql`
      INSERT INTO publish_plan
        (user_id, project_id, asset_id, channel, scheduled_date, priority_score, rank, best_time, tasks, title, rationale)
      VALUES (
        ${uid}, ${item.projectId}, ${item.assetId}, ${item.channel},
        ${item.scheduledDate}, ${item.priorityScore}, ${item.rank}, ${item.bestTime},
        ${JSON.stringify(item.tasks)}, ${item.title}, ${item.rationale}
      )
      ON CONFLICT (user_id, asset_id) DO UPDATE SET
        project_id = EXCLUDED.project_id,
        channel = EXCLUDED.channel,
        scheduled_date = EXCLUDED.scheduled_date,
        priority_score = EXCLUDED.priority_score,
        rank = EXCLUDED.rank,
        best_time = EXCLUDED.best_time,
        tasks = EXCLUDED.tasks,
        title = EXCLUDED.title,
        rationale = EXCLUDED.rationale,
        updated_at = NOW()
    `;
  }
  return qGetPublishPlan(userId);
}
/** Read the stored plan for a user, ordered by date + priority. */
export async function qGetPublishPlan(userId: string): Promise<PublishPlanRow[]> {
  const uid = await resolveUserId(userId);
  if (!uid) return [];
  const sql = getDb();
  const rows = await sql`
    SELECT * FROM publish_plan
    WHERE user_id = ${uid}
    ORDER BY scheduled_date ASC, priority_score DESC, rank ASC
  `;
  return rows.map(mapPublishPlanRow);
}
/** Flip one task's done state (persisted). Returns the updated row or null. */
export async function qUpdatePublishTask(
  userId: string,
  assetId: string,
  taskId: string,
  done: boolean,
): Promise<PublishPlanRow | null> {
  const uid = await resolveUserId(userId);
  if (!uid) return null;
  const sql = getDb();
  const rows = await sql`
    SELECT * FROM publish_plan WHERE user_id = ${uid} AND asset_id = ${assetId} LIMIT 1
  `;
  if (rows.length === 0) return null;
  const row = rows[0];
  const tasks = parseJson<{ id: string; label: string; done: boolean }[]>(row.tasks, []);
  const next = tasks.map((t) => (t.id === taskId ? { ...t, done: Boolean(done) } : t));
  const updated = await sql`
    UPDATE publish_plan
    SET tasks = ${JSON.stringify(next)}, updated_at = NOW()
    WHERE id = ${row.id}
    RETURNING *
  `;
  if (updated.length === 0) return null;
  return mapPublishPlanRow(updated[0]);
}

// ── F9 Performance-Feedback-Loop (performance_entries table) ─────────────────
export interface PerfEntryRow {
  id: string;
  userId: string;
  assetId: string;
  channel: string;
  publishedAt: string; // ISO string
  metrics: Record<string, number>;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}
function mapPerfEntryRow(row: Record<string, unknown>): PerfEntryRow {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    assetId: String(row.asset_id),
    channel: String(row.channel),
    publishedAt: isoString(row.published_at),
    metrics: parseJson<Record<string, number>>(row.metrics, {}),
    notes: row.notes == null ? null : String(row.notes),
    createdAt: isoString(row.created_at),
    updatedAt: isoString(row.updated_at),
  };
}
/** Upsert one performance entry (UNIQUE user_id + asset_id). Returns the stored row. */
export async function qLogPerformance(
  userId: string,
  entry: {
    assetId: string;
    channel: string;
    publishedAt?: string;
    metrics: Record<string, number>;
    notes?: string;
  },
): Promise<PerfEntryRow | null> {
  const uid = await resolveUserId(userId);
  if (!uid) return null;
  const sql = getDb();
  const published = entry.publishedAt && !Number.isNaN(Date.parse(entry.publishedAt))
    ? entry.publishedAt
    : new Date().toISOString();
  const rows = await sql`
    INSERT INTO performance_entries
      (user_id, asset_id, channel, published_at, metrics, notes)
    VALUES (
      ${uid}, ${entry.assetId}, ${entry.channel}, ${published},
      ${JSON.stringify(entry.metrics ?? {})}, ${entry.notes ?? null}
    )
    ON CONFLICT (user_id, asset_id) DO UPDATE SET
      channel = EXCLUDED.channel,
      published_at = EXCLUDED.published_at,
      metrics = EXCLUDED.metrics,
      notes = EXCLUDED.notes,
      updated_at = NOW()
    RETURNING *
  `;
  return rows.length > 0 ? mapPerfEntryRow(rows[0]) : null;
}
/** Read all performance entries of a user (newest first). */
export async function qGetPerformanceEntries(userId: string): Promise<PerfEntryRow[]> {
  const uid = await resolveUserId(userId);
  if (!uid) return [];
  const sql = getDb();
  const rows = await sql`
    SELECT * FROM performance_entries
    WHERE user_id = ${uid}
    ORDER BY published_at DESC
  `;
  return rows.map(mapPerfEntryRow);
}
/** One asset row for the "Performance erfassen" list (publishable channels). */
export interface PublishedAssetRow {
  assetId: string;
  projectId: string;
  projectTitle: string;
  channel: string;
  title: string;
  qualityScore: number | null;
  /** Scheduled date from publish_plan (YYYY-MM-DD), null when unplanned. */
  plannedDate: string | null;
  /** Whether a performance entry already exists for this asset. */
  logged: boolean;
  /** Existing metrics when logged (for pre-filling the form). */
  existingMetrics: Record<string, number>;
  publishedAt: string | null;
}
/** List the user's publishable assets + their plan dates + logged status. */
export async function qGetPublishedAssets(userId: string): Promise<PublishedAssetRow[]> {
  const uid = await resolveUserId(userId);
  if (!uid) return [];
  const sql = getDb();
  const rows = await sql`
    SELECT gc.id AS asset_id, gc.project_id, gc.content_type, gc.title, gc.metadata,
           gc.created_at, p.title AS project_title,
           pp.scheduled_date AS planned_date,
           pe.metrics AS existing_metrics, pe.published_at AS entry_published_at
    FROM generated_content gc
    JOIN projects p ON gc.project_id = p.id
    LEFT JOIN publish_plan pp ON pp.asset_id = gc.id AND pp.user_id = ${uid}
    LEFT JOIN performance_entries pe ON pe.asset_id = gc.id AND pe.user_id = ${uid}
    WHERE gc.user_id = ${uid}
      AND gc.content_type IN ('pinterest_pin', 'etsy_listing', 'seo_blog', 'social_post', 'email_newsletter')
    ORDER BY gc.created_at DESC
  `;
  return rows.map((r) => {
    const meta = parseJson<Record<string, unknown> | undefined>(r.metadata, undefined);
    const score = meta?.score;
    return {
      assetId: String(r.asset_id),
      projectId: String(r.project_id),
      projectTitle: String(r.project_title ?? ''),
      channel: String(r.content_type),
      title: r.title == null ? '' : String(r.title),
      qualityScore: score && typeof score === 'object' && typeof (score as { total?: unknown }).total === 'number'
        ? (score as { total: number }).total
        : null,
      plannedDate: r.planned_date == null ? null : String(r.planned_date).slice(0, 10),
      logged: r.existing_metrics != null,
      existingMetrics: r.existing_metrics == null ? {} : parseJson<Record<string, number>>(r.existing_metrics, {}),
      publishedAt: r.entry_published_at == null ? null : isoString(r.entry_published_at),
    };
  });
}

// ── F10 Persönliche Lernschleife (user_preferences table) ────────────────────
/** One stored feedback signal: the classification is captured at feedback time
 * so toggling an asset later does NOT re-classify it (stability). */
export interface FeedbackAssetEntry {
  assetId: string;
  kind: 'like' | 'dislike';
  /** Detected dominant tone at feedback time, null when ambiguous. */
  tone: string | null;
  /** Detected format at feedback time (concise|detailed), null when neutral. */
  format: string | null;
  /** Asset channel (ContentType string) — for channel affinity. */
  channel: string;
  /** Optional free-text reason from the user. */
  reason?: string;
  /** ISO timestamp of the feedback. */
  ts: string;
}

export interface UserPreferencesRow {
  userId: string;
  likes: number;
  dislikes: number;
  toneProfile: Record<string, number>;
  formatProfile: Record<string, number>;
  channelAffinity: Record<string, number>;
  feedbackAssets: FeedbackAssetEntry[];
  ruleVersion: number;
  createdAt: string;
  updatedAt: string;
}

function mapUserPreferencesRow(row: Record<string, unknown>): UserPreferencesRow {
  return {
    userId: String(row.user_id),
    likes: Number(row.likes ?? 0),
    dislikes: Number(row.dislikes ?? 0),
    toneProfile: parseJson<Record<string, number>>(row.tone_profile, {}),
    formatProfile: parseJson<Record<string, number>>(row.format_profile, {}),
    channelAffinity: parseJson<Record<string, number>>(row.channel_affinity, {}),
    feedbackAssets: parseJson<FeedbackAssetEntry[]>(row.feedback_assets, []),
    ruleVersion: Number(row.rule_version ?? 1),
    createdAt: isoString(row.created_at),
    updatedAt: isoString(row.updated_at),
  };
}

/** Read the stored preference row for a user (clerk_id), or null when none. */
export async function qGetUserPreferences(userId: string): Promise<UserPreferencesRow | null> {
  const uid = await resolveUserId(userId);
  if (!uid) return null;
  const sql = getDb();
  const rows = await sql`
    SELECT * FROM user_preferences
    WHERE user_id = ${uid}
    LIMIT 1
  `;
  return rows.length > 0 ? mapUserPreferencesRow(rows[0]) : null;
}

/**
 * Upsert the full preference state for a user (clerk_id). The caller computes
 * the aggregated profile deterministically (src/ai/learning/profile.ts) and
 * this helper persists it. Creates the users row on demand (like qSaveProject).
 */
export async function qSaveUserPreferences(
  userId: string,
  prefs: {
    likes: number;
    dislikes: number;
    toneProfile: Record<string, number>;
    formatProfile: Record<string, number>;
    channelAffinity: Record<string, number>;
    feedbackAssets: FeedbackAssetEntry[];
    ruleVersion: number;
  },
): Promise<UserPreferencesRow | null> {
  const uid = await ensureUserRow(userId);
  const sql = getDb();
  const rows = await sql`
    INSERT INTO user_preferences
      (user_id, likes, dislikes, tone_profile, format_profile, channel_affinity, feedback_assets, rule_version)
    VALUES (
      ${uid}, ${prefs.likes}, ${prefs.dislikes},
      ${JSON.stringify(prefs.toneProfile)}, ${JSON.stringify(prefs.formatProfile)},
      ${JSON.stringify(prefs.channelAffinity)}, ${JSON.stringify(prefs.feedbackAssets)},
      ${prefs.ruleVersion}
    )
    ON CONFLICT (user_id) DO UPDATE SET
      likes = EXCLUDED.likes,
      dislikes = EXCLUDED.dislikes,
      tone_profile = EXCLUDED.tone_profile,
      format_profile = EXCLUDED.format_profile,
      channel_affinity = EXCLUDED.channel_affinity,
      feedback_assets = EXCLUDED.feedback_assets,
      rule_version = EXCLUDED.rule_version,
      updated_at = NOW()
    RETURNING *
  `;
  return rows.length > 0 ? mapUserPreferencesRow(rows[0]) : null;
}

/** Delete the preference row (reset). Returns true when a row was removed. */
export async function qResetUserPreferences(userId: string): Promise<boolean> {
  const uid = await resolveUserId(userId);
  if (!uid) return false;
  const sql = getDb();
  const rows = await sql`DELETE FROM user_preferences WHERE user_id = ${uid} RETURNING user_id`;
  return rows.length > 0;
}

// ── Serverseitiges Beta-Tracking (additiv) ──────────────────────────────────
// NUR user_id (Clerk-id) + event + created_at + harmlose metadata. Keine PII,
// keine Inhalte. Admin-Aggregate werden serverseitig berechnet und im Dashboard
// nur für die geprüfte Owner-Session ausgeliefert.

/** Record a beta-tracking event. Fire-and-forget from the caller's point of view. */
export async function qInsertTrackingEvent(
  userId: string,
  event: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  try {
    const sql = getDb();
    await sql`
      INSERT INTO tracking_events (user_id, event, metadata)
      VALUES (${userId}, ${event}, ${JSON.stringify(metadata ?? {})})
    `;
  } catch (err) {
    // Tracking must NEVER break the calling feature. Swallow + log only.
    console.error("[tracking] insert failed:", err);
  }
}

/** Hat dieser Nutzer schon irgendeine Zeile in `tracking_events`? */
export async function qTrackingUserHasEvents(userId: string): Promise<boolean> {
  const sql = getDb();
  const rows = await sql`
    SELECT EXISTS (SELECT 1 FROM tracking_events WHERE user_id = ${userId}) AS vorhanden
  `;
  return Boolean(rows[0]?.vorhanden);
}

/**
 * Erst-Login = Registrierung (Owner-Auftrag 2026-12-24): schreibt die
 * abgeleitete `user_registered`-Zeile mit `{"source":"first_login"}` — aber nur,
 * wenn es für diesen Nutzer noch keine `user_registered`-Zeile gibt (kein
 * Doppelzählen, auch nicht bei zwei gleichzeitigen Events). Gibt true zurück,
 * wenn eingefügt wurde.
 */
export async function qInsertFirstLoginRegistration(userId: string): Promise<boolean> {
  try {
    const sql = getDb();
    const rows = await sql`
      INSERT INTO tracking_events (user_id, event, metadata)
      SELECT ${userId}, 'user_registered', ${JSON.stringify({ source: "first_login" })}
      WHERE NOT EXISTS (
        SELECT 1 FROM tracking_events
        WHERE user_id = ${userId} AND event = 'user_registered'
      )
      RETURNING id
    `;
    return rows.length > 0;
  } catch (err) {
    console.error("[tracking] first-login registration insert failed:", err);
    return false;
  }
}

export interface TrackingReport {
  rangeDays: number | null;
  excludedUserIds: string[];
  uniqueUsers: number;
  newRegistrations: number;
  activeUsers: number;
  eventsByType: { event: string; count: number }[];
  lastActivity: { userId: string; lastActive: string; firstSeen: string; eventCount: number }[];
  funnel: { stage: string; users: number }[];
}

/**
 * Compute the admin aggregate in one pass. `rangeDays` = time window (null =
 * alltime). `excludeUserIds` = users excluded (e.g. owner test activity).
 */
export async function qGetTrackingReport(
  rangeDays: number | null,
  excludeUserIds: string[],
): Promise<TrackingReport> {
  const sql = getDb();
  const EXCL = excludeUserIds.length > 0 ? excludeUserIds : null;

  const uniqueUsersRow = await sql`
    SELECT COUNT(DISTINCT user_id) AS n FROM tracking_events
    WHERE 1=1 ${rangeDays == null ? sql`` : sql`AND created_at >= NOW() - make_interval(days => ${rangeDays})`}
      ${EXCL ? sql`AND user_id <> ALL(${EXCL})` : sql``}
  `;
  const newRegRow = await sql`
    SELECT COUNT(*) AS n FROM tracking_events
    WHERE event = 'user_registered'
      ${rangeDays == null ? sql`` : sql`AND created_at >= NOW() - make_interval(days => ${rangeDays})`}
      ${EXCL ? sql`AND user_id <> ALL(${EXCL})` : sql``}
  `;
  const activeRow = await sql`
    SELECT COUNT(DISTINCT user_id) AS n FROM tracking_events
    WHERE event <> 'user_registered'
      ${rangeDays == null ? sql`` : sql`AND created_at >= NOW() - make_interval(days => ${rangeDays})`}
      ${EXCL ? sql`AND user_id <> ALL(${EXCL})` : sql``}
  `;
  const byTypeRows = await sql`
    SELECT event, COUNT(*) AS n FROM tracking_events
    WHERE 1=1
      ${rangeDays == null ? sql`` : sql`AND created_at >= NOW() - make_interval(days => ${rangeDays})`}
      ${EXCL ? sql`AND user_id <> ALL(${EXCL})` : sql``}
    GROUP BY event ORDER BY n DESC
  `;
  const lastActivityRows = await sql`
    SELECT
      user_id AS "userId",
      MAX(created_at) AS "lastActive",
      MIN(created_at) AS "firstSeen",
      COUNT(*) AS "eventCount"
    FROM tracking_events
    WHERE 1=1
      ${rangeDays == null ? sql`` : sql`AND created_at >= NOW() - make_interval(days => ${rangeDays})`}
      ${EXCL ? sql`AND user_id <> ALL(${EXCL})` : sql``}
    GROUP BY user_id ORDER BY "lastActive" DESC
  `;
  // Funnel: leaky funnel over the stages we ACTUALLY record (see TRACKED_EVENTS).
  const stageQueries: { stage: string; where: unknown }[] = [
    {
      stage: "user_registered",
      where: sql`event = 'user_registered'`,
    },
    {
      stage: "project_created",
      where: sql`event = 'project_created'`,
    },
    {
      stage: "asset_created",
      where: sql`event IN ('image_generated', 'pinterest_pin_created')`,
    },
  ];
  const funnel: { stage: string; users: number }[] = [];
  for (const s of stageQueries) {
    const r = await sql`
      SELECT COUNT(DISTINCT user_id) AS n FROM tracking_events
      WHERE ${s.where as unknown as ReturnType<typeof sql>}
        ${rangeDays == null ? sql`` : sql`AND created_at >= NOW() - make_interval(days => ${rangeDays})`}
        ${EXCL ? sql`AND user_id <> ALL(${EXCL})` : sql``}
    `;
    funnel.push({ stage: s.stage, users: Number(r[0].n) });
  }

  return {
    rangeDays,
    excludedUserIds: excludeUserIds,
    uniqueUsers: Number(uniqueUsersRow[0].n),
    newRegistrations: Number(newRegRow[0].n),
    activeUsers: Number(activeRow[0].n),
    eventsByType: byTypeRows.map((r) => ({ event: String(r.event), count: Number(r.n) })),
    lastActivity: lastActivityRows.map((r) => ({
      userId: String(r.userId),
      lastActive: String(r.lastActive as Date),
      firstSeen: String(r.firstSeen as Date),
      eventCount: Number(r.eventCount),
    })),
    funnel,
  };
}

// ── Phase 8.2 Usage-/Limit-System (usage_monthly + generation_throttle) ──────
// Owner-Entscheidung 2026-09-12: Free = 5 Generierungen/Monat, Pro = 200/Monat.
// Owner-Entscheidung 2026-10-22 (ersetzt das Free-Monatslimit): Free = 3
// Generierungen EINMALIG pro Nutzer — sie liegen in der Pseudo-Periode 'once'
// (kein Rollover, kein Reset bei Kündigung), Pro bleibt 200/Monat.
// Der Zähler ist pro (user_id, period) — bei Pro ergibt sich der Monatswechsel
// automatisch über den 'YYYY-MM'-Schlüssel (kein Cleanup nötig), bei Free gibt
// es genau eine 'once'-Zeile pro Nutzer. Die Periode bestimmt ausschließlich
// usagePeriodForPlan() in src/lib/usage-guard.ts.

/** Monatszähler eines Nutzers lesen (clerk_id). Fehlende Zeile → 0. */
export async function qGetUsage(userId: string, period: string): Promise<number> {
  const uid = await resolveUserId(userId);
  if (!uid) return 0;
  const sql = getDb();
  const rows = await sql`
    SELECT count FROM usage_monthly WHERE user_id = ${uid} AND period = ${period} LIMIT 1
  `;
  return rows.length > 0 ? Number(rows[0].count) : 0;
}

/**
 * Zähler ATOMAR erhöhen, aber nur solange das Limit nicht erreicht ist
 * (konditionales ON CONFLICT DO UPDATE ... WHERE count < limit). Gibt die NEUE
 * Zählung zurück oder null, wenn das Limit bereits erreicht ist (Aufrufer wirft
 * dann UsageLimitError). Die konditionale Form macht auch PARALLELE
 * Generierungen (Strategie-/Paket-Kanäle) exakt begrenzt — das Limit kann nie
 * überschritten werden.
 */
export async function qIncrementUsage(
  userId: string,
  period: string,
  limit: number,
): Promise<number | null> {
  const uid = await ensureUserRow(userId);
  const sql = getDb();
  const rows = await sql`
    INSERT INTO usage_monthly (user_id, period, count)
    VALUES (${uid}, ${period}, 1)
    ON CONFLICT (user_id, period) DO UPDATE
      SET count = usage_monthly.count + 1, updated_at = NOW()
      WHERE usage_monthly.count < ${limit}
    RETURNING count
  `;
  return rows.length > 0 ? Number(rows[0].count) : null;
}

/** Fehlgeschlagene Generierung kompensieren: Zähler -1, mindestens 0. */
export async function qReleaseUsage(userId: string, period: string): Promise<void> {
  const uid = await resolveUserId(userId);
  if (!uid) return;
  const sql = getDb();
  await sql`
    UPDATE usage_monthly
    SET count = GREATEST(count - 1, 0), updated_at = NOW()
    WHERE user_id = ${uid} AND period = ${period} AND count > 0
  `;
}

/**
 * Aktiver Plan eines Nutzers: neuester aktiver subscriptions-Eintrag
 * (plan_tier 'free'/'pro'), sonst Default 'free'. Das ist die spätere
 * Anbindung an Stripe (Phase 8.1/8.3 schreibt hier 'pro' bei aktiver Zahlung).
 */
export async function qGetPlanTier(userId: string): Promise<'free' | 'pro'> {
  const uid = await resolveUserId(userId);
  if (!uid) return 'free';
  const sql = getDb();
  const rows = await sql`
    SELECT plan_tier FROM subscriptions
    WHERE user_id = ${uid} AND status = 'active'
    ORDER BY created_at DESC LIMIT 1
  `;
  return rows.length > 0 && rows[0].plan_tier === 'pro' ? 'pro' : 'free';
}

/**
 * Restkontingent = Limit − Verbrauch (nie negativ).
 * `limit` kommt vom Aufrufer (usage-guard → limitForPlan), damit die eine
 * Limit-Quelle erhalten bleibt und hier KEINE zweite, hartkodierte Zahl
 * existiert (Owner-Entscheidung 2026-10-22: Free 3 einmalig / Pro 200). Ein
 * Import von usage-guard wäre hier ein Zyklus (usage-guard importiert dieses
 * Modul).
 */
export async function qGetRemaining(
  userId: string,
  period: string,
  limit: number,
): Promise<number> {
  const used = await qGetUsage(userId, period);
  return Math.max(limit - used, 0);
}

/**
 * Drossel-Check-and-set (atomar): erlaubt, wenn der letzte Eintrag älter als
 * minIntervalMs ist (oder kein Eintrag existiert). Gibt true (erlaubt) bzw.
 * false (zu früh — der letzte Aufruf liegt innerhalb des Fensters) zurück.
 * minIntervalMs <= 0 → immer erlaubt (Tests/Drossel deaktiviert).
 */
export async function qTryThrottle(userId: string, minIntervalMs: number): Promise<boolean> {
  if (minIntervalMs <= 0) return true;
  const sql = getDb();
  const rows = await sql`
    INSERT INTO generation_throttle (user_id, last_at)
    VALUES (${userId}, NOW())
    ON CONFLICT (user_id) DO UPDATE
      SET last_at = NOW(), updated_at = NOW()
      WHERE generation_throttle.last_at <= NOW() - make_interval(secs => ${minIntervalMs / 1000})
    RETURNING user_id
  `;
  return rows.length > 0;
}

// ── FIX-BLOCK 1 (Owner-Auftrag 2026-10-08): Usage-Event-Ledger ────────────────
// Eine Zeile pro TATSÄCHLICH verbrauchter Generierung (netto) — damit ist jede
// Zähler-Zeile zuordenbar (welche Aktion hat gezählt). Geschrieben wird
// ausschließlich aus dem Usage-Guard (src/lib/usage-guard.ts), direkt nach dem
// atomaren Increment. Fail-soft: ein Log-Fehler darf eine Generierung NIE
// scheitern lassen. Die Tabelle wird lazy/idempotent angelegt, damit auch ein
// Deployment ohne vorherigen `initDb()`-Lauf lückenlos loggt (DDL steht
// zusätzlich kanonisch in src/db/schema.ts).
export interface UsageEventInput {
  action: string;
  /** Kontext ohne PII: Kanal/Content-Type/Modus. */
  detail?: string | null;
  /** Bezug zum Ergebnis (Projekt-/Content-UUID), wenn vorhanden. */
  contentId?: string | null;
  period?: string | null;
  /** Zählerstand NACH dem Increment. */
  countAfter?: number | null;
  limit?: number | null;
}

export interface UsageEventRow {
  id: string;
  userId: string;
  action: string;
  detail: string | null;
  contentId: string | null;
  period: string | null;
  countAfter: number | null;
  limitValue: number | null;
  createdAt: string;
}

let usageEventsTableReady: Promise<void> | null = null;
/** Legt usage_events + Indizes idempotent an (einmal pro Prozess). */
function ensureUsageEventsTable(): Promise<void> {
  if (!usageEventsTableReady) {
    usageEventsTableReady = (async () => {
      const sql = getDb();
      await sql`
        CREATE TABLE IF NOT EXISTS usage_events (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          user_id TEXT NOT NULL,
          action TEXT NOT NULL,
          detail TEXT,
          content_id TEXT,
          period TEXT,
          count_after INTEGER,
          limit_value INTEGER,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS idx_usage_events_user_created ON usage_events(user_id, created_at)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_usage_events_action_created ON usage_events(action, created_at)`;
    })().catch((err) => {
      // Nicht cachen, damit ein späterer Versuch erneut anlegt.
      usageEventsTableReady = null;
      throw err;
    });
  }
  return usageEventsTableReady;
}

/** Usage-Event schreiben (fire-and-forget, wirft NIE). */
export async function qInsertUsageEvent(userId: string, ev: UsageEventInput): Promise<void> {
  try {
    await ensureUsageEventsTable();
    const sql = getDb();
    await sql`
      INSERT INTO usage_events (user_id, action, detail, content_id, period, count_after, limit_value)
      VALUES (${userId}, ${ev.action}, ${ev.detail ?? null}, ${ev.contentId ?? null},
              ${ev.period ?? null}, ${ev.countAfter ?? null}, ${ev.limit ?? null})
    `;
  } catch (err) {
    console.error('[usage-events] insert failed:', err);
  }
}

/** Letzte Usage-Events eines Nutzers (Tests/Diagnose). Neueste zuerst. */
export async function qGetUsageEvents(userId: string, max = 50): Promise<UsageEventRow[]> {
  const sql = getDb();
  const rows = await sql`
    SELECT id, user_id, action, detail, content_id, period, count_after, limit_value, created_at
    FROM usage_events WHERE user_id = ${userId}
    ORDER BY created_at DESC, id DESC LIMIT ${max}
  `;
  return rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    action: String(r.action),
    detail: r.detail == null ? null : String(r.detail),
    contentId: r.content_id == null ? null : String(r.content_id),
    period: r.period == null ? null : String(r.period),
    countAfter: r.count_after == null ? null : Number(r.count_after),
    limitValue: r.limit_value == null ? null : Number(r.limit_value),
    createdAt: new Date(r.created_at as string).toISOString(),
  }));
}

// ── Phase 8.3 Stripe-Subscription-Sync (Webhook → subscriptions-Tabelle) ───────
// Owner-Entscheidung 2026-09-12: Pro = 19 €/Monat (200 Generierungen) bzw.
// 190 €/Jahr; kein „unbegrenzt"-Tarif. qGetPlanTier (oben, Phase 8.2) liest
// exakt diese Tabelle (neuester active-Eintrag) — der Webhook schreibt hier und
// der Usage-Guard schaltet damit automatisch Free-5/Pro-200 frei.
export interface SubscriptionRow {
  /** users-Tabelle UUID (FK der subscriptions-Zeile). */
  userId: string;
  /** Clerk-ID des Nutzers (JOIN über users.clerk_id). */
  clerkUserId: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  planTier: 'free' | 'pro';
  status: 'active' | 'cancelled' | 'expired';
  currentPeriodEnd: Date | null;
  /** P2: Kündigung zum Periodenende (Stripe `cancel_at_period_end`) — Zugriff bis currentPeriodEnd. */
  cancelAtPeriodEnd: boolean;
  /** P2: von Stripe terminierter Kündigungszeitpunkt (Stripe `cancel_at`) oder null. */
  cancelAt: Date | null;
}
export interface UpsertSubscriptionInput {
  /** Clerk-ID des Nutzers (client_reference_id/metadata.userId aus Stripe). */
  clerkUserId: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  planTier: 'free' | 'pro';
  status: 'active' | 'cancelled' | 'expired';
  /** Unix-Sekunden (Stripe-Zeitstempel) — wird zu TIMESTAMPTZ konvertiert. */
  currentPeriodEnd: number | null;
  /**
   * P2 Statusabbildung (2026-10-07): Kündigungszustand aus Stripe.
   *
   * `undefined` = das Event trifft KEINE Aussage über den Kündigungszustand
   *   (checkout.session.completed, invoice.paid — sie tragen den Zustand nicht)
   *   → die bestehenden DB-Werte bleiben unangetastet.
   * `{ ... }` = autoritative Aussage aus `customer.subscription.*`
   *   (cancelAt: null = keine terminierte Kündigung) → beide Spalten werden
   *   gesetzt, `cancel_at_period_end=false` löscht also eine alte Kündigung.
   */
  cancelState?: { cancelAtPeriodEnd: boolean; cancelAt: number | null };
}
function mapSubscriptionRow(row: Record<string, unknown>): SubscriptionRow {
  return {
    userId: String(row.user_id),
    clerkUserId: row.clerk_id == null ? null : String(row.clerk_id),
    stripeCustomerId: row.stripe_customer_id == null ? null : String(row.stripe_customer_id),
    stripeSubscriptionId: row.stripe_subscription_id == null ? null : String(row.stripe_subscription_id),
    planTier: row.plan_tier === 'pro' ? 'pro' : 'free',
    status:
      row.status === 'cancelled' || row.status === 'expired'
        ? row.status
        : 'active',
    currentPeriodEnd:
      row.current_period_end == null ? null : new Date(String(row.current_period_end)),
    cancelAtPeriodEnd: row.cancel_at_period_end === true,
    cancelAt: row.cancel_at == null ? null : new Date(String(row.cancel_at)),
  };
}
/**
 * Upsert einer Subscription aus einem Stripe-Event. Idempotent über den UNIQUE
 * Index stripe_subscription_id (Phase 8.3): wiederholte/Retry-Events aktualisieren
 * dieselbe Zeile statt eine zweite anzulegen. `clerkUserId` ist die Clerk-ID des
 * Nutzers (Stripe client_reference_id/metadata.userId); die users-Zeile wird bei
 * Bedarf angelegt (Neon-Konvention, identisch zu ensureUserRow überall).
 */
export async function qUpsertSubscription(input: UpsertSubscriptionInput): Promise<void> {
  if (!input.clerkUserId || !input.stripeSubscriptionId) {
    throw new Error('qUpsertSubscription requires clerkUserId and stripeSubscriptionId');
  }
  const uid = await ensureUserRow(input.clerkUserId);
  const sql = getDb();
  const periodEnd = input.currentPeriodEnd
    ? new Date(input.currentPeriodEnd * 1000)
    : null;
  // P2: Kündigungszustand. `undefined` → Spalten unverändert lassen (Event
  // trifft keine Aussage); vorhandenes Objekt → beide Spalten autoritativ setzen.
  const hasCancelState = input.cancelState !== undefined;
  const cancelAt =
    input.cancelState?.cancelAt != null
      ? new Date(input.cancelState.cancelAt * 1000)
      : null;
  await sql`
    INSERT INTO subscriptions (
      user_id, stripe_customer_id, stripe_subscription_id, plan_tier, status, current_period_end,
      cancel_at_period_end, cancel_at
    )
    VALUES (
      ${uid}, ${input.stripeCustomerId}, ${input.stripeSubscriptionId},
      ${input.planTier}, ${input.status}, ${periodEnd},
      ${input.cancelState?.cancelAtPeriodEnd ?? false}, ${cancelAt}
    )
    ON CONFLICT (stripe_subscription_id) DO UPDATE SET
      user_id = EXCLUDED.user_id,
      stripe_customer_id = COALESCE(EXCLUDED.stripe_customer_id, subscriptions.stripe_customer_id),
      plan_tier = EXCLUDED.plan_tier,
      status = EXCLUDED.status,
      current_period_end = COALESCE(EXCLUDED.current_period_end, subscriptions.current_period_end),
      cancel_at_period_end = CASE WHEN ${hasCancelState}::boolean
        THEN EXCLUDED.cancel_at_period_end ELSE subscriptions.cancel_at_period_end END,
      cancel_at = CASE WHEN ${hasCancelState}::boolean
        THEN EXCLUDED.cancel_at ELSE subscriptions.cancel_at END,
      updated_at = NOW()
  `;
}
/**
 * Aktuelle Clerk-ID der `users`-Zeile, die über einen Stripe-Kunden verknüpft
 * ist (Clerk-Migration, Plan §4.3). Der Stripe-Kunde ist instanz-neutral,
 * während `session.client_reference_id`/`metadata.userId` die beim Checkout
 * eingefrorene ALTE Clerk-ID tragen. Auflösungsreihenfolge im Webhook:
 * erst über `stripe_customer_id` (diese Funktion), dann über die Event-Clerk-ID.
 */
export async function qGetClerkIdByStripeCustomer(
  stripeCustomerId: string,
): Promise<string | null> {
  if (!stripeCustomerId) return null;
  const sql = getDb();
  const rows = await sql`
    SELECT u.clerk_id
    FROM subscriptions s
    JOIN users u ON u.id = s.user_id
    WHERE s.stripe_customer_id = ${stripeCustomerId}
      AND u.clerk_id IS NOT NULL
    ORDER BY s.created_at DESC
    LIMIT 1
  `;
  return rows.length > 0 && rows[0].clerk_id ? String(rows[0].clerk_id) : null;
}
/** Subscription per Stripe-Subscription-ID (für Event-Verarbeitung + Webhook-Retry). */
export async function qGetSubscriptionByStripeId(
  stripeSubscriptionId: string,
): Promise<SubscriptionRow | null> {
  const sql = getDb();
  const rows = await sql`
    SELECT s.*, u.clerk_id
    FROM subscriptions s
    JOIN users u ON u.id = s.user_id
    WHERE s.stripe_subscription_id = ${stripeSubscriptionId}
    ORDER BY s.created_at DESC LIMIT 1
  `;
  return rows.length > 0 ? mapSubscriptionRow(rows[0]) : null;
}
/** Neuester Abo-Zustand eines Nutzers (für Billing-UI/Status-Refresh). */
export async function qGetSubscriptionForUser(
  clerkUserId: string,
): Promise<SubscriptionRow | null> {
  const sql = getDb();
  const rows = await sql`
    SELECT s.*, u.clerk_id
    FROM subscriptions s
    JOIN users u ON u.id = s.user_id
    WHERE u.clerk_id = ${clerkUserId}
    ORDER BY s.created_at DESC LIMIT 1
  `;
  return rows.length > 0 ? mapSubscriptionRow(rows[0]) : null;
}
/** Stripe-Customer-ID eines Nutzers (Portal-Session; fail-closed → null). */
export async function qGetCustomerIdForUser(clerkUserId: string): Promise<string | null> {
  const row = await qGetSubscriptionForUser(clerkUserId);
  return row && row.stripeCustomerId ? row.stripeCustomerId : null;
}
/** Echte E-Mail eines Nutzers (Beta-Berechtigung wird über die E-Mail gematcht). */
export async function qGetUserEmailByClerkId(clerkUserId: string): Promise<string | null> {
  const sql = getDb();
  const rows = await sql`SELECT email FROM users WHERE clerk_id = ${clerkUserId} LIMIT 1`;
  return rows.length > 0 && rows[0].email ? String(rows[0].email) : null;
}

// ── ENTWURF 2026-10-24: Widerrufs-Zustimmung im Checkout ─────────────────────
// Nachweis der ausdrücklichen Zustimmung zum vorzeitigen Beginn
// (§§ 356 Abs. 4/5, 357a Abs. 1 BGB). user_id = Clerk-ID als TEXT (kein FK),
// damit der Nachweis eine Konto-Löschung überlebt. Fail-closed im Aufrufer:
// `null` bedeutet „nicht dokumentiert" → dort wird der Checkout abgebrochen.

export interface CheckoutConsentInput {
  kind: string;
  textVersion: string;
  clerkUserId: string;
  priceLookupKey: string | null;
  /** ISO-Zeitpunkt der Zustimmung. */
  acceptedAt: string;
}

/** Schreibt den Zustimmungs-Nachweis und liefert seine ID (null = nicht geschrieben). */
export async function qInsertCheckoutConsent(
  c: CheckoutConsentInput,
): Promise<string | null> {
  const sql = getDb();
  const rows = await sql`
    INSERT INTO checkout_consents (user_id, kind, text_version, price_lookup_key, accepted_at)
    VALUES (${c.clerkUserId}, ${c.kind}, ${c.textVersion}, ${c.priceLookupKey},
            ${c.acceptedAt}::timestamptz)
    RETURNING id
  `;
  return rows.length > 0 ? String(rows[0].id) : null;
}

/** Hängt die Stripe-Checkout-Session an den Nachweis (fail-soft im Aufrufer). */
export async function qSetCheckoutConsentSession(
  consentId: string,
  sessionId: string,
): Promise<boolean> {
  const sql = getDb();
  const rows = await sql`
    UPDATE checkout_consents
       SET checkout_session_id = ${sessionId}
     WHERE id = ${consentId}::uuid
    RETURNING id
  `;
  return rows.length > 0;
}

/** Jüngster Zustimmungs-Nachweis eines Nutzers (für Support/Prüfung). */
export async function qGetLatestCheckoutConsent(clerkUserId: string): Promise<{
  id: string;
  kind: string;
  textVersion: string;
  priceLookupKey: string | null;
  checkoutSessionId: string | null;
  acceptedAt: string;
} | null> {
  const sql = getDb();
  const rows = await sql`
    SELECT id, kind, text_version, price_lookup_key, checkout_session_id, accepted_at
      FROM checkout_consents
     WHERE user_id = ${clerkUserId}
     ORDER BY accepted_at DESC
     LIMIT 1
  `;
  if (rows.length === 0) return null;
  const r = rows[0] as Record<string, unknown>;
  return {
    id: String(r.id),
    kind: String(r.kind),
    textVersion: String(r.text_version),
    priceLookupKey: r.price_lookup_key ? String(r.price_lookup_key) : null,
    checkoutSessionId: r.checkout_session_id ? String(r.checkout_session_id) : null,
    acceptedAt: new Date(r.accepted_at as string).toISOString(),
  };
}


/**
 * Zähler um MEHRERE Einheiten atomar erhöhen (Modul 2, 2026-12-01): ein
 * Kampagnen-Paket kostet 2 Einheiten mit Foto, 3 ohne (`paketEinheiten`),
 * in EINEM Vorgang. Die Bedingung
 * `count + n <= limit` hält auch parallele Läufe exakt unter dem Limit —
 * es gibt weiterhin genau eine Sperre. Rückgabe null = nicht genug übrig.
 */
export async function qIncrementUsageBy(
  userId: string,
  period: string,
  limit: number,
  units: number,
): Promise<number | null> {
  const uid = await ensureUserRow(userId);
  const n = Math.max(1, Math.min(Math.trunc(Number(units) || 1), 10));
  const sql = getDb();
  const rows = await sql`
    INSERT INTO usage_monthly (user_id, period, count)
    VALUES (${uid}, ${period}, ${n})
    ON CONFLICT (user_id, period) DO UPDATE
      SET count = usage_monthly.count + ${n}, updated_at = NOW()
      WHERE usage_monthly.count + ${n} <= ${limit}
    RETURNING count
  `;
  return rows.length > 0 ? Number(rows[0].count) : null;
}

// ── Bildpaket (Owner-Entscheid 2026-12-02): gekauftes Guthaben ───────────────
// Tabelle `image_credits` (src/db/schema-bildpaket.ts). Verrechnet wird ZUERST
// das laufende Kontingent (`usage_monthly`), erst wenn das erschöpft ist, greift
// dieses Guthaben — die Reihenfolge setzt der Aufrufer (usage-guard bzw.
// Paket-Buchung), hier liegt nur die atomare Guthaben-Mechanik.
// Keine Fremdschlüssel, `clerk_id` ist die Clerk-ID als TEXT (wie usage_monthly).

/** Ergebnis eines atomaren Guthaben-Verbrauchs (eine Einheit). */
export interface ImageCreditConsumption {
  /** Primärschlüssel der Zeile — nötig für die Kompensation. */
  id: number;
  imagesTotal: number;
  /** Zählerstand NACH dem Verbrauch. */
  imagesUsed: number;
}

/**
 * Guthaben gutschreiben (Webhook). Idempotent über `stripe_session_id`:
 * ein zweites `checkout.session.completed` mit derselben Session-ID schreibt
 * KEINE zweite Zeile (ON CONFLICT DO NOTHING) und erzeugt kein Gratis-Guthaben.
 *
 * @returns true, wenn die Zeile NEU entstanden ist; false bei einem Duplikat.
 */
export async function qInsertImageCredit(
  clerkId: string,
  imagesTotal: number,
  stripeSessionId: string,
): Promise<boolean> {
  if (!clerkId || !stripeSessionId) return false;
  const total = Math.trunc(Number(imagesTotal));
  if (!Number.isFinite(total) || total <= 0) return false;
  const sql = getDb();
  const rows = await sql`
    INSERT INTO image_credits (clerk_id, images_total, stripe_session_id)
    VALUES (${clerkId}, ${total}, ${stripeSessionId})
    ON CONFLICT (stripe_session_id) DO NOTHING
    RETURNING id
  `;
  return rows.length > 0;
}

/**
 * EINE Einheit Guthaben atomar verbrauchen.
 *
 * Ein einziges UPDATE mit Unterabwahl: es trifft genau eine Zeile, die noch
 * offenes Guthaben hat (älteste zuerst), und prüft die Grenze am Ende der
 * Anweisung ERNEUT (`AND images_used < images_total`) — damit kann auch ein
 * paralleler Aufruf das Guthaben nie überziehen. Keine Zeile → null (kein
 * Guthaben vorhanden, der Aufrufer sperrt wie bisher).
 */
export async function qConsumeImageCredit(
  clerkId: string,
): Promise<ImageCreditConsumption | null> {
  if (!clerkId) return null;
  const sql = getDb();
  const rows = await sql`
    UPDATE image_credits
    SET images_used = images_used + 1
    WHERE id = (
      SELECT id FROM image_credits
      WHERE clerk_id = ${clerkId} AND images_used < images_total
      ORDER BY created_at ASC, id ASC
      LIMIT 1
    )
    AND images_used < images_total
    RETURNING id, images_total, images_used
  `;
  if (rows.length === 0) return null;
  const row = rows[0] as Record<string, unknown>;
  return {
    id: Number(row.id),
    imagesTotal: Number(row.images_total),
    imagesUsed: Number(row.images_used),
  };
}

/**
 * Verbrauchte Einheit zurückgeben (gescheiterte Generierung, wie qReleaseUsage).
 * Mindestens 0 — eine Kompensation darf nie unter null zählen.
 */
export async function qReleaseImageCredit(creditId: number): Promise<void> {
  const id = Math.trunc(Number(creditId));
  if (!Number.isFinite(id) || id <= 0) return;
  const sql = getDb();
  await sql`
    UPDATE image_credits
    SET images_used = GREATEST(images_used - 1, 0)
    WHERE id = ${id} AND images_used > 0
  `;
}

/** Restguthaben eines Nutzers (Bilder) und gekaufte Gesamtmenge. */
export async function qGetImageCredits(
  clerkId: string,
): Promise<{ remaining: number; total: number }> {
  if (!clerkId) return { remaining: 0, total: 0 };
  const sql = getDb();
  const rows = await sql`
    SELECT
      COALESCE(SUM(images_total - images_used), 0) AS remaining,
      COALESCE(SUM(images_total), 0) AS total
    FROM image_credits WHERE clerk_id = ${clerkId}
  `;
  const row = (rows[0] ?? {}) as Record<string, unknown>;
  return {
    remaining: Math.max(0, Number(row.remaining ?? 0)),
    total: Math.max(0, Number(row.total ?? 0)),
  };
}
