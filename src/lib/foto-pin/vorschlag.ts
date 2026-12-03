// ─────────────────────────────────────────────────────────────────────────────
// Foto-zu-Pin → Paket-Tool: Übergabe von Foto und Produktname
// ─────────────────────────────────────────────────────────────────────────────
// Der CTA unter dem fertigen Pin führt auf `/app/paket?fotopin=<token>`. Nach
// der Anmeldung löst das Paket-Tool den Token hier ein und belegt die Felder
// vor: Produktname in die Produkt-Idee, das Foto in die Foto-Auswahl.
//
// Regeln:
//   · Nur der ANGEMELDETE Nutzer löst ein (Clerk-ID aus der Sitzung) — der
//     Token allein genügt nicht.
//   · Nur lesend: es wird nichts gelöscht und keine Einheit gebucht. Der Lauf
//     startet wie immer erst per Klick.
//   · Nach 24 Stunden ist der Token abgelaufen (die Zeile ist dann weg).
// Server-Module werden erst INNERHALB der Hülle geladen, damit `node:*` und
// `sharp` nicht in den Client-Graphen geraten.
// ─────────────────────────────────────────────────────────────────────────────

import { createServerFn } from '@tanstack/react-start';

import type { FotoPinVorschlag } from './speicher';

export interface FotoPinVorschlagInput {
  token?: string;
}

/** Ein Token sieht wie eine UUID ohne Bindestriche aus (32 Hex-Zeichen). */
const TOKEN_RE = /^[a-f0-9]{16,64}$/i;

export const loadFotoPinVorschlag = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input as FotoPinVorschlagInput)
  .handler(async ({ data }): Promise<FotoPinVorschlag | null> => {
    const token = typeof data?.token === 'string' ? data.token.trim() : '';
    if (!TOKEN_RE.test(token)) return null;

    const { requireUserIdFromServerFn } = await import('~/lib/usage-guard');
    await requireUserIdFromServerFn();

    const { initDb, dbSchemaReady } = await import('~/db/init');
    await initDb();
    if (!dbSchemaReady()) return null;

    const { getDb } = await import('~/db/index');
    const { liesVorschlag } = await import('./speicher');
    try {
      return await liesVorschlag(getDb() as never, token);
    } catch {
      // Kein Vorschlag ist kein Fehler — die Seite bleibt im Eingabe-Zustand.
      return null;
    }
  });
