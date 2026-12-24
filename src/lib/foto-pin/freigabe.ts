// ─────────────────────────────────────────────────────────────────────────────
// Foto-zu-Pin → Freischaltung nach der kostenlosen Registrierung
// ─────────────────────────────────────────────────────────────────────────────
// Owner-Auftrag 2026-12-24: Ohne Konto zeigt die Gratis-Box nur die Vorschau
// (Pin mit Wasserzeichen + die ersten 3 der 13 Etsy-Tags). Download in voller
// Auflösung, alle 13 Tags und die Etsy-Beschreibung gibt es erst mit einer
// Clerk-Sitzung — und NUR über die eigene `foto_pins`-Zeile (Token), nie über
// einen Rate-Parameter. Es wird keine Einheit gebucht und kein Modellaufruf
// gemacht: die Texte liegen seit dem Lauf in der Zeile (24 Stunden gültig).
// Server-Module werden erst INNERHALB der Hülle geladen (kein `node:*`/`sharp`
// im Client-Graphen).
// ─────────────────────────────────────────────────────────────────────────────

import { createServerFn } from '@tanstack/react-start';

export interface FotoPinFreigabeInput {
  token?: string;
}

export interface FotoPinFreigabeAntwort {
  token: string;
  /** Das fertige Pin-PNG (1000 × 1500) — dieselbe Route, per Token. */
  bild: string;
  produktName: string;
  headline: string;
  unterzeile: string | null;
  tags: string[];
  beschreibung: string;
}

/** Ein Token sieht wie eine UUID ohne Bindestriche aus (32 Hex-Zeichen). */
const TOKEN_RE = /^[a-f0-9]{16,64}$/i;

export const loadFotoPinFreigabe = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input as FotoPinFreigabeInput)
  .handler(async ({ data }): Promise<FotoPinFreigabeAntwort | null> => {
    const token = typeof data?.token === 'string' ? data.token.trim() : '';
    if (!TOKEN_RE.test(token)) return null;

    const { requireUserIdFromServerFn } = await import('~/lib/usage-guard');
    await requireUserIdFromServerFn();

    const { initDb, dbSchemaReady } = await import('~/db/init');
    await initDb();
    if (!dbSchemaReady()) return null;

    const { getDb } = await import('~/db/index');
    const { liesFreigabe, markiereFreigegeben } = await import('./speicher');
    try {
      const inhalt = await liesFreigabe(getDb() as never, token);
      if (!inhalt) return null;
      // Status für die Admin-Ansicht („Freigeschaltet"): erster erfolgreicher
      // Abruf der gesperrten Inhalte. Best-effort — ein Fehler hier darf die
      // Freigabe selbst nicht verhindern. Keine Einheit, kein Modellaufruf.
      try {
        await markiereFreigegeben(getDb() as never, token);
      } catch {
        /* Status ist nur Anzeige */
      }
      return {
        token,
        bild: `/api/foto-pin?t=${token}`,
        ...inhalt,
      };
    } catch {
      // Kein Inhalt ist kein Fehler — die Box zeigt dann die gesperrte Vorschau.
      return null;
    }
  });
