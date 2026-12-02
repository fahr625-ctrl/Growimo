#!/usr/bin/env python3
"""Modul 2: kleine Anhänge (Queries, i18n de/en, Sidebar) in einem Lauf."""
import io, re, sys

ROOT = '/home/team/shared/site'

def read(p):
    with io.open(p, encoding='utf-8') as f:
        return f.read()

def write(p, s):
    with io.open(p, 'w', encoding='utf-8') as f:
        f.write(s)

# ── 1) queries.ts: Zähler um N Einheiten erhöhen (eine Sperre, atomar) ────────
q = read(f'{ROOT}/src/db/queries.ts')
if 'qIncrementUsageBy' not in q:
    q += '''
/**
 * Zähler um MEHRERE Einheiten atomar erhöhen (Modul 2, 2026-12-01): ein
 * Kampagnen-Paket kostet 2 Einheiten in EINEM Vorgang. Die Bedingung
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
'''
    write(f'{ROOT}/src/db/queries.ts', q)
    print('queries.ts: qIncrementUsageBy ergänzt')
else:
    print('queries.ts: schon da')

# ── 2) i18n de/en ────────────────────────────────────────────────────────────
DE = {
 'paket_title': 'Komplettes Kampagnen-Paket',
 'paket_intro': 'Eine Produkt-Idee, ein Foto, ein Knopf: drei Pins, Etsy-Titel, Beschreibung und 13 geprüfte Tags.',
 'paket_feld_idee': 'Produkt-Idee',
 'paket_feld_idee_placeholder': 'z. B. handgegossene Sojawachskerze im Glas, Anlass Adventszeit',
 'paket_feld_foto': 'Produktfoto (für das Mockup)',
 'paket_foto_waehlen': 'Foto wählen',
 'paket_foto_wechseln': 'Anderes Foto wählen',
 'paket_foto_entfernen': 'Foto entfernen',
 'paket_foto_optional': 'Ohne Foto entstehen die drei Pins und die Etsy-Daten trotzdem — nur das Mockup braucht dein Foto.',
 'paket_kosten': 'Kostet %d Einheiten — gebucht wird erst, wenn das Paket fertig ist.',
 'paket_dauer': 'Dauer: meist 30 bis 60 Sekunden.',
 'paket_knopf': 'Komplettes Paket erstellen',
 'paket_laeuft': 'Paket wird erstellt …',
 'paket_phase_laeuft': 'Text, drei Pins und Mockup werden erstellt',
 'paket_etsy_block': 'Etsy-Daten',
 'paket_titel': 'SEO-Titel',
 'paket_beschreibung': 'Beschreibung',
 'paket_tags': 'Etsy-Tags: %d von %s (je höchstens 20 Zeichen)',
 'paket_tags_zu_lang': 'Zu lang für Etsy (über 20 Zeichen): %s',
 'paket_pins_block': 'Drei Pinterest-Pins',
 'paket_pin': 'Pin %d',
 'paket_pin_fehler': 'Pin %d konnte nicht erstellt werden.',
 'paket_pin_kein_foto': 'Ohne Foto entsteht kein Pin-Bild.',
 'paket_keywords': 'Keywords',
 'paket_kopieren': 'Kopieren',
 'paket_kopiert': 'Kopiert',
 'paket_download_png': 'PNG herunterladen',
 'paket_mockup_block': 'Produkt-Mockup',
 'paket_mockup_ohne_foto': 'Für das Mockup brauchen wir dein Produktfoto.',
 'paket_verbleibend': 'Verbleibende Einheiten: %d',
 'paket_hinweise_titel': 'Angepasst, damit es den Grenzen entspricht:',
 'paket_hinweis_gekuerzt': '%s%s wurde an der Wortgrenze gekürzt.',
 'paket_hinweis_ergaenzt': '%s%s wurde aus dem gelieferten Text ergänzt.',
 'paket_hinweis_ersetzt': '%s%s wurde ersetzt.',
 'paket_hinweis_unvollstaendig': '%s%s ist unvollständig (%d).',
 'paket_feldname_etsy_titel': 'Etsy-Titel',
 'paket_feldname_etsy_beschreibung': 'Etsy-Beschreibung',
 'paket_feldname_etsy_tags': 'Etsy-Tags',
 'paket_feldname_pin_titel': 'Pin-Titel',
 'paket_feldname_pin_beschreibung': 'Pin-Beschreibung',
 'paket_feldname_pin_keywords': 'Keywords',
 'paket_feldname_pin_overlay': 'Pin-Text',
 'paket_fehler_allgemein': 'Das Paket konnte nicht erstellt werden. Es wurde nichts gebucht.',
 'sidebar_paket': 'Komplettes Paket',
 'meta_app_paket_title': 'Komplettes Kampagnen-Paket — Growimo',
}

EN = {
 'paket_title': 'Complete campaign package',
 'paket_intro': 'One product idea, one photo, one button: three pins, Etsy title, description and 13 checked tags.',
 'paket_feld_idee': 'Product idea',
 'paket_feld_idee_placeholder': 'e.g. hand-poured soy wax candle in a glass, Advent season',
 'paket_feld_foto': 'Product photo (for the mockup)',
 'paket_foto_waehlen': 'Choose photo',
 'paket_foto_wechseln': 'Choose another photo',
 'paket_foto_entfernen': 'Remove photo',
 'paket_foto_optional': 'Without a photo you still get the three pins and the Etsy data — only the mockup needs your photo.',
 'paket_kosten': 'Costs %d units — charged only when the package is finished.',
 'paket_dauer': 'Takes about 30 to 60 seconds.',
 'paket_knopf': 'Create complete package',
 'paket_laeuft': 'Creating package …',
 'paket_phase_laeuft': 'Text, three pins and mockup are being created',
 'paket_etsy_block': 'Etsy data',
 'paket_titel': 'SEO title',
 'paket_beschreibung': 'Description',
 'paket_tags': 'Etsy tags: %d of %s (max. 20 characters each)',
 'paket_tags_zu_lang': 'Too long for Etsy (over 20 characters): %s',
 'paket_pins_block': 'Three Pinterest pins',
 'paket_pin': 'Pin %d',
 'paket_pin_fehler': 'Pin %d could not be created.',
 'paket_pin_kein_foto': 'No pin image without a photo.',
 'paket_keywords': 'Keywords',
 'paket_kopieren': 'Copy',
 'paket_kopiert': 'Copied',
 'paket_download_png': 'Download PNG',
 'paket_mockup_block': 'Product mockup',
 'paket_mockup_ohne_foto': 'For the mockup we need your product photo.',
 'paket_verbleibend': 'Remaining units: %d',
 'paket_hinweise_titel': 'Adjusted to fit the limits:',
 'paket_hinweis_gekuerzt': '%s%s was shortened at a word boundary.',
 'paket_hinweis_ergaenzt': '%s%s was completed from the generated text.',
 'paket_hinweis_ersetzt': '%s%s was replaced.',
 'paket_hinweis_unvollstaendig': '%s%s is incomplete (%d).',
 'paket_feldname_etsy_titel': 'Etsy title',
 'paket_feldname_etsy_beschreibung': 'Etsy description',
 'paket_feldname_etsy_tags': 'Etsy tags',
 'paket_feldname_pin_titel': 'Pin title',
 'paket_feldname_pin_beschreibung': 'Pin description',
 'paket_feldname_pin_keywords': 'Keywords',
 'paket_feldname_pin_overlay': 'Pin text',
 'paket_fehler_allgemein': 'The package could not be created. Nothing was charged.',
 'sidebar_paket': 'Complete package',
 'meta_app_paket_title': 'Complete campaign package — Growimo',
}

def insert_keys(path, keys):
    src = read(path)
    marker = '} as const;'
    idx = src.rfind(marker)
    if idx < 0:
        print(f'{path}: ANKER FEHLT'); sys.exit(1)
    add = []
    for k, v in keys.items():
        if re.search(r'(?m)^\s*%s:' % re.escape(k), src):
            continue
        add.append("  %s: '%s'," % (k, v.replace("'", "\\'")))
    if not add:
        print(f'{path}: alle Keys vorhanden')
        return
    src = src[:idx] + '\n'.join(add) + '\n' + src[idx:]
    write(path, src)
    print(f'{path}: {len(add)} Keys ergänzt')

insert_keys(f'{ROOT}/src/i18n/de.ts', DE)
insert_keys(f'{ROOT}/src/i18n/en.ts', EN)

# ── 3) Sidebar-Eintrag direkt nach „Kampagne" ────────────────────────────────
app = read(f'{ROOT}/src/routes/app.tsx')
if '"/app/paket"' not in app:
    anchor = app.find('to: "/app/kampagne",')
    if anchor < 0:
        print('app.tsx: Kampagne-Anker fehlt'); sys.exit(1)
    close = app.find('    },\n', anchor)
    if close < 0:
        print('app.tsx: Blockende fehlt'); sys.exit(1)
    block = '''    {
      // Modul 2 (2026-12-01): ein Feld, ein Foto, ein Knopf — das komplette Paket.
      label: t.sidebar_paket,
      to: "/app/paket",
      icon: (active: boolean) => (
        <svg className={`h-5 w-5 ${active ? "text-blue-600" : "text-gray-400"}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 7.5l-9-4.5-9 4.5 9 4.5 9-4.5z" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 7.5v9l9 4.5 9-4.5v-9M12 12v9" />
        </svg>
      ),
    },
'''
    app = app[:close + len('    },\n')] + block + app[close + len('    ,\n') if False else close + len('    },\n'):]
    write(f'{ROOT}/src/routes/app.tsx', app)
    print('app.tsx: Sidebar-Eintrag ergänzt')
else:
    print('app.tsx: Eintrag schon da')
