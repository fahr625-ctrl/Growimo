// ─────────────────────────────────────────────────────────────────────────────
// Modul 1 (2026-12-01) — Brand Kit: Speichern und Laden in der Datenbank
// ─────────────────────────────────────────────────────────────────────────────
// Warum: bis 2026-11-30 lag das Markenprofil NUR im `localStorage` des Browsers
// (store/brand.ts) — kein Geräte-Sync, keine Datenbank. Hier liegt es jetzt je
// Clerk-Nutzer in `brand_kits` (eine Zeile, Primärschlüssel = Clerk-ID).
//
// Reihenfolge: Identität aus dem Request (fail-closed) → Eingabe prüfen →
// schreiben → LESEND zurückgeben. Der Client zeigt nur, was nachweislich in der
// DB steht. Ein Schreibfehler wird als Fehler geworfen und im UI ehrlich
// gemeldet — es gibt kein „Gespeichert" ohne DB-Zeile.
//
// Identität kommt AUSSCHLIESSLICH aus der Sitzung (`requireUserIdFromServerFn`)
// — eine ID aus dem Client wird nie übernommen.
// ─────────────────────────────────────────────────────────────────────────────

import { createServerFn } from '@tanstack/react-start';
import {
  isBrandFontStyle,
  isBrandTonality,
  isHexColor,
  normalizeBrandProfile,
  type BrandProfile,
} from '~/store/brand';

/** SQL-Executor (Neon-Tag). Injizierbar, damit Tests ohne Prod-Schreibzugriff laufen. */
export type BrandKitSqlTag = (
  strings: TemplateStringsArray,
  ...params: unknown[]
) => Promise<Record<string, unknown>[]>;

export interface BrandKitRecord {
  profile: BrandProfile;
  /** `updated_at` der Zeile (ISO) — nicht die Client-Uhrzeit. */
  updatedAt: string;
}

export class BrandKitError extends Error {
  code: 'invalid_input' | 'db';
  errors?: string[];
  constructor(code: BrandKitError['code'], message: string, errors?: string[]) {
    super(message);
    this.name = 'BrandKitError';
    this.code = code;
    this.errors = errors;
  }
}

/**
 * Prüft die strukturierten Felder. Leer ist erlaubt (keine Farbe), ungültig
 * nicht: ein kaputter Hex-Wert wird abgelehnt statt still übernommen.
 */
export function validateBrandKitInput(input: Partial<BrandProfile>): string[] {
  const errors: string[] = [];
  if (input.primaryColor && !isHexColor(input.primaryColor)) errors.push('primaryColor');
  if (input.secondaryColor && !isHexColor(input.secondaryColor)) errors.push('secondaryColor');
  if (input.fontStyle !== undefined && !isBrandFontStyle(input.fontStyle)) errors.push('fontStyle');
  if (input.tonality !== undefined && !isBrandTonality(input.tonality)) errors.push('tonality');
  return errors;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function productList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === 'string');
    } catch {
      return [];
    }
  }
  return [];
}

/** DB-Zeile → Profil (durch dieselbe Normalisierung wie das localStorage-Profil). */
export function brandKitRowToRecord(row: Record<string, unknown>): BrandKitRecord {
  const profile = normalizeBrandProfile({
    brandName: text(row.brand_name),
    website: text(row.website),
    tagline: text(row.tagline),
    tone: text(row.tone),
    targetAudience: text(row.target_audience),
    uniqueSellingPoint: text(row.unique_selling_point),
    offerings: text(row.offerings),
    mainGoal: text(row.main_goal),
    statusChallenge: text(row.status_challenge),
    brandColors: text(row.brand_colors),
    competitors: text(row.competitors),
    products: productList(row.products),
    avoidTopics: text(row.avoid_topics),
    neverClaim: text(row.never_claim),
    brandVoice: text(row.brand_voice),
    logo: text(row.logo),
    fontId: text(row.font_id) as BrandProfile['fontId'],
    primaryColor: text(row.primary_color),
    secondaryColor: text(row.secondary_color),
    fontStyle: text(row.font_style) as BrandProfile['fontStyle'],
    tonality: text(row.tonality) as BrandProfile['tonality'],
    enabled: row.enabled !== false,
    lastUpdated: text(row.updated_at),
  });
  return { profile, updatedAt: text(row.updated_at) };
}

/** Gespeichertes Brand Kit lesen — `null`, wenn der Nutzer noch keins hat. */
export async function readBrandKit(
  sql: BrandKitSqlTag,
  clerkId: string,
): Promise<BrandKitRecord | null> {
  // Spaltenliste steht ausgeschrieben im SQL (kein zusammengebauter Text).
  const rows = await sql`
    SELECT clerk_id, brand_name, website, tagline, tone, target_audience,
           unique_selling_point, offerings, main_goal, status_challenge,
           brand_colors, competitors, products, avoid_topics, never_claim,
           brand_voice, logo, font_id, enabled, primary_color, secondary_color,
           font_style, tonality, updated_at
    FROM brand_kits
    WHERE clerk_id = ${clerkId}
    LIMIT 1
  `;
  return rows.length > 0 ? brandKitRowToRecord(rows[0]) : null;
}

/**
 * Brand Kit schreiben (eine Zeile je Clerk-Nutzer) und den GESPEICHERTEN Stand
 * zurückgeben. Schlägt das Schreiben fehl, wird der Fehler geworfen — nicht
 * geschluckt.
 */
export async function writeBrandKit(
  sql: BrandKitSqlTag,
  clerkId: string,
  profile: BrandProfile,
): Promise<BrandKitRecord | null> {
  const primary = isHexColor(profile.primaryColor) ? profile.primaryColor.toLowerCase() : null;
  const secondary = isHexColor(profile.secondaryColor)
    ? profile.secondaryColor.toLowerCase()
    : null;
  const products = JSON.stringify(Array.isArray(profile.products) ? profile.products : []);
  const rows = await sql`
    INSERT INTO brand_kits (
      clerk_id, brand_name, website, tagline, tone, target_audience,
      unique_selling_point, offerings, main_goal, status_challenge,
      brand_colors, competitors, products, avoid_topics, never_claim,
      brand_voice, logo, font_id, enabled, primary_color, secondary_color,
      font_style, tonality, updated_at
    ) VALUES (
      ${clerkId}, ${profile.brandName ?? ''}, ${profile.website ?? ''}, ${profile.tagline ?? ''},
      ${profile.tone ?? ''}, ${profile.targetAudience ?? ''}, ${profile.uniqueSellingPoint ?? ''},
      ${profile.offerings ?? ''}, ${profile.mainGoal ?? ''}, ${profile.statusChallenge ?? ''},
      ${profile.brandColors ?? ''}, ${profile.competitors ?? ''}, ${products}::jsonb,
      ${profile.avoidTopics ?? ''}, ${profile.neverClaim ?? ''}, ${profile.brandVoice ?? ''},
      ${profile.logo ?? ''}, ${profile.fontId ?? ''}, ${profile.enabled !== false},
      ${primary}, ${secondary}, ${profile.fontStyle ?? 'modern'}, ${profile.tonality ?? 'du'},
      NOW()
    )
    ON CONFLICT (clerk_id) DO UPDATE SET
      brand_name = EXCLUDED.brand_name,
      website = EXCLUDED.website,
      tagline = EXCLUDED.tagline,
      tone = EXCLUDED.tone,
      target_audience = EXCLUDED.target_audience,
      unique_selling_point = EXCLUDED.unique_selling_point,
      offerings = EXCLUDED.offerings,
      main_goal = EXCLUDED.main_goal,
      status_challenge = EXCLUDED.status_challenge,
      brand_colors = EXCLUDED.brand_colors,
      competitors = EXCLUDED.competitors,
      products = EXCLUDED.products,
      avoid_topics = EXCLUDED.avoid_topics,
      never_claim = EXCLUDED.never_claim,
      brand_voice = EXCLUDED.brand_voice,
      logo = EXCLUDED.logo,
      font_id = EXCLUDED.font_id,
      enabled = EXCLUDED.enabled,
      primary_color = EXCLUDED.primary_color,
      secondary_color = EXCLUDED.secondary_color,
      font_style = EXCLUDED.font_style,
      tonality = EXCLUDED.tonality,
      updated_at = NOW()
    RETURNING clerk_id, brand_name, website, tagline, tone, target_audience,
              unique_selling_point, offerings, main_goal, status_challenge,
              brand_colors, competitors, products, avoid_topics, never_claim,
              brand_voice, logo, font_id, enabled, primary_color, secondary_color,
              font_style, tonality, updated_at
  `;
  return rows.length > 0 ? brandKitRowToRecord(rows[0]) : null;
}

// ── ServerFn-Hüllen (Sitzung → Clerk-ID) ─────────────────────────────────────

async function resolveClerkId(): Promise<string> {
  const { requireUserIdFromServerFn } = await import('~/lib/usage-guard');
  return await requireUserIdFromServerFn();
}

async function defaultSql(): Promise<BrandKitSqlTag> {
  const { getDb } = await import('~/db/index');
  return getDb() as unknown as BrandKitSqlTag;
}

/** Brand Kit des angemeldeten Nutzers laden (`null` = noch keins gespeichert). */
export const brandGet = createServerFn({ method: 'GET' }).handler(
  async (): Promise<BrandKitRecord | null> => {
    const clerkId = await resolveClerkId();
    const sql = await defaultSql();
    return readBrandKit(sql, clerkId);
  },
);

/** Brand Kit des angemeldeten Nutzers speichern; gibt den gespeicherten Stand zurück. */
export const brandSave = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input as Partial<BrandProfile>)
  .handler(async ({ data }): Promise<BrandKitRecord> => {
    const errors = validateBrandKitInput(data);
    if (errors.length > 0) {
      throw new BrandKitError(
        'invalid_input',
        'Ungültige Brand-Kit-Angaben — bitte prüfen.',
        errors,
      );
    }
    const clerkId = await resolveClerkId();
    const sql = await defaultSql();
    const saved = await writeBrandKit(sql, clerkId, normalizeBrandProfile(data));
    if (!saved) throw new BrandKitError('db', 'Brand Kit wurde nicht gespeichert.');
    return saved;
  });
