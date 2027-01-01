// ─────────────────────────────────────────────────────────────────────────────
// Foto-zu-Pin → Freischaltung nach der kostenlosen Registrierung
// ─────────────────────────────────────────────────────────────────────────────
// Owner-Auftrag 2026-12-24: Ohne Konto zeigt die Gratis-Box nur die Vorschau
// (Pin mit Wasserzeichen + die ersten 3 der 13 Etsy-Tags). Download in voller
// Auflösung, alle 13 Tags und die Etsy-Beschreibung gibt es erst mit einer
// Clerk-Sitzung — und NUR über die eigene `foto_pins`-Zeile (Token), nie über
// einen Rate-Parameter. Es wird keine Einheit gebucht und kein Modellaufruf
// gemacht: die Texte und das Originalbild liegen seit dem Lauf in der Zeile
// (7 Tage gültig, Owner-Auftrag 2027-01-01).
// Server-Module werden erst INNERHALB der Hülle geladen (kein `node:*`/`sharp`
// im Client-Graphen).
// ─────────────────────────────────────────────────────────────────────────────

import { createServerFn } from '@tanstack/react-start';

export interface FotoPinFreigabeInput {
  token?: string;
}

export interface FotoPinFreigabeAntwort {
  token: string;
  /**
   * Das ORIGINALBILD ohne Wasserzeichen (volle Auflösung) als data-URL
   * (Owner-Auftrag 2027-01-01). Es verlässt den Server ausschließlich hier —
   * mit Clerk-Sitzung und eigenem Token, nie über die öffentliche Bild-Route.
   */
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
    const { liesFreigabe, liesFreigabeBild, markiereFreigegeben, schreibePinTexte } = await import('./speicher');
    try {
      const inhalt = await liesFreigabe(getDb() as never, token);
      if (!inhalt) return null;
      const bild = await liesFreigabeBild(getDb() as never, token);
      if (!bild) return null;
      // Owner-Befund 01.01.: Vor der Anmeldung erzeugt die Startseiten-Vorschau
      // nur das eine Studio-Bild. Überschrift/Unterzeile + 13 Etsy-Tags +
      // Beschreibung entstehen hier — mit Clerk-Sitzung + Token, ohne Einheit —
      // und werden in die Zeile geschrieben, damit sie nicht bei jedem Aufruf
      // neu kosten. Fällt ein Textaufruf aus, bleibt die Vorschau trotzdem.
      if (!inhalt.headline && inhalt.tags.length === 0) {
        try {
          const { erzeugePinText } = await import('./kern');
          const { erzeugeEtsyTexte } = await import('./etsy-text');
          const name = inhalt.produktName || '';
          const text = await erzeugePinText(name);
          const etsy = await erzeugeEtsyTexte(name);
          inhalt.headline = text.headline;
          inhalt.unterzeile = text.unterzeile;
          inhalt.tags = etsy.tags;
          inhalt.beschreibung = etsy.beschreibung;
          await schreibePinTexte(getDb() as never, token, {
            headline: inhalt.headline,
            unterzeile: inhalt.unterzeile,
            tags: inhalt.tags,
            beschreibung: inhalt.beschreibung,
          });
        } catch {
          /* Texte sind Zugabe — das Bild bleibt freigeschaltet */
        }
      }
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
        bild,
        ...inhalt,
      };
    } catch {
      // Kein Inhalt ist kein Fehler — die Box zeigt dann die gesperrte Vorschau.
      return null;
    }
  });
