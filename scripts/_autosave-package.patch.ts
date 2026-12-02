// tmp patch: Auto-Save nach Paket-Lauf in src/routes/app/package.tsx
import { readFileSync, writeFileSync } from 'fs';
const P = 'src/routes/app/package.tsx';
let s = readFileSync(P, 'utf8');
const pairs: Array<[string, string]> = [];

// R1 — Imports
pairs.push([
  `import { resolveInitialIdea } from '~/lib/idea-priority';
import { getBrandContext } from '~/store/brand';`,
  `import { resolveInitialIdea } from '~/lib/idea-priority';
import { getBrandContext } from '~/store/brand';
import {
  LAST_SAVED_PACKAGE_STORAGE_KEY,
  parseLastSavedPackage,
  shouldAutoSavePackage,
  type LastSavedPackage,
  type PackageAutoSaveStatus,
} from '~/lib/package-autosave';`,
]);

// R2 — gemeinsamer Content-Builder (pure, identisch für beide Auslöser)
pairs.push([
  `  { key: 'newsletter', contentType: 'email_newsletter', icon: '📧', color: 'bg-yellow-100 text-yellow-700' },
];`,
  `  { key: 'newsletter', contentType: 'email_newsletter', icon: '📧', color: 'bg-yellow-100 text-yellow-700' },
];

// Kanal-Assets → persistierbare generated_content-Einträge. Bewusst IDENTISCH für
// „Als Projekt speichern" und den Auto-Save (Owner-Auftrag 2026-10-01: Auto-Save
// nutzt dieselbe Speicherlogik, nur automatisch ausgelöst). Pure Funktion.
function buildPackageContents(channels: MarketingPackage['channels']) {
  return CHANNEL_META.map(({ key, contentType }) => {
    const c = channels[key];
    if (!c) return null;
    return {
      contentType,
      title: c.title,
      body: c.body,
      metadata: {
        ...(c.metadata ?? {}),
        score: c.score ?? undefined,
      },
    };
  }).filter((c): c is NonNullable<typeof c> => c !== null);
}`,
]);

// R3 — State + Refs
pairs.push([
  `  const [savedProjectId, setSavedProjectId] = useState<string | null>(null);
  const [showUpsell, setShowUpsell] = useState(false);`,
  `  const [savedProjectId, setSavedProjectId] = useState<string | null>(null);
  // Auto-Save (Owner-Entscheid 2026-10-01): Status + Merker für den UI-Hinweis.
  const [autoSaveStatus, setAutoSaveStatus] = useState<PackageAutoSaveStatus>('idle');
  const [lastSaved, setLastSaved] = useState<LastSavedPackage | null>(null);
  // Refs: die Auto-Save-Entscheidung muss IMMER den aktuellen Stand sehen — ein
  // während des Laufs geklicktes manuelles Speichern darf kein Duplikat erzeugen.
  const runSeqRef = useRef(0);
  const autoSavedRunRef = useRef<number | null>(null);
  const savedProjectRef = useRef<string | null>(null);
  const saveInFlightRef = useRef(false);
  const [showUpsell, setShowUpsell] = useState(false);`,
]);

// R4 — Merker laden (nur UI, fail-closed)
pairs.push([
  `    const resolved = resolveInitialIdea(initialIdea, draftIdea);
    if (resolved.idea) setProductIdea(resolved.idea);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);`,
  `    const resolved = resolveInitialIdea(initialIdea, draftIdea);
    if (resolved.idea) setProductIdea(resolved.idea);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-Save-Hinweis: merken, welches Paket zuletzt gesichert wurde (nur UI —
  // die Persistenz selbst liegt in der DB). Fail-closed bei kaputtem Storage.
  useEffect(() => {
    try {
      setLastSaved(parseLastSavedPackage(localStorage.getItem(LAST_SAVED_PACKAGE_STORAGE_KEY)));
    } catch {
      // ignore storage errors
    }
  }, []);`,
]);

// R5 — ein Speicher-Pfad für manuell + automatisch
pairs.push([
  `  // ── Save package as a project (all channels persisted like QuickGenerator) ──
  const handleSaveProject = useCallback(async () => {
    if (!pkg) return;
    const uid = user?.id ?? 'anonymous';
    const title = productIdea.length > 50 ? productIdea.slice(0, 50) + '...' : productIdea;

    const contents = CHANNEL_META.map(({ key, contentType }) => {
      const c = pkg.channels[key];
      if (!c) return null;
      return {
        contentType,
        title: c.title,
        body: c.body,
        metadata: {
          ...(c.metadata ?? {}),
          score: c.score ?? undefined,
        },
      };
    }).filter((c): c is NonNullable<typeof c> => c !== null);

    if (contents.length === 0) return;

    try {
      const saved = await saveProject(
        uid,
        {
          userId: uid,
          title,
          productIdea,
          contentTypes: contents.map((c) => c.contentType),
          status: 'completed',
          // F6: Strategie-Brief wird mit dem Projekt persistiert (metadata.brief).
          metadata: hasBriefAnswers(brief) ? { brief } : undefined,
        },
        contents,
      );
      setSavedProjectId(saved.id);
    } catch (err) {
      console.error('saveProject failed:', err);
    }
  }, [pkg, productIdea, user?.id, brief]);`,
  `  // ── Speichern (manuell UND automatisch — derselbe Pfad) ────────────────────
  // EIN Pfad für beide Auslöser: identische Tabellen/Struktur (projects +
  // generated_content) und KEIN usage-guard/-increment — Speichern kostet
  // weiterhin 0 Generierungen (bestehende Zähl-Regel). \`auto\` steuert nur den
  // UI-Merker, nicht die Persistenz.
  const persistPackage = useCallback(
    async (channels: MarketingPackage['channels'], auto: boolean): Promise<boolean> => {
      const uid = user?.id ?? 'anonymous';
      const title = productIdea.length > 50 ? productIdea.slice(0, 50) + '...' : productIdea;
      const contents = buildPackageContents(channels);
      if (contents.length === 0) return false;
      // Duplikat-Schutz: kein zweiter Speichervorgang, solange einer läuft.
      if (saveInFlightRef.current) return false;
      saveInFlightRef.current = true;
      try {
        const saved = await saveProject(
          uid,
          {
            userId: uid,
            title,
            productIdea,
            contentTypes: contents.map((c) => c.contentType),
            status: 'completed',
            // F6: Strategie-Brief wird mit dem Projekt persistiert (metadata.brief).
            metadata: hasBriefAnswers(brief) ? { brief } : undefined,
          },
          contents,
        );
        savedProjectRef.current = saved.id;
        setSavedProjectId(saved.id);
        const entry: LastSavedPackage = {
          projectId: saved.id,
          title,
          savedAt: new Date().toISOString(),
          auto,
        };
        setLastSaved(entry);
        try {
          localStorage.setItem(LAST_SAVED_PACKAGE_STORAGE_KEY, JSON.stringify(entry));
        } catch {
          // ignore storage errors — der DB-Eintrag ist der eigentliche Beleg
        }
        return true;
      } finally {
        saveInFlightRef.current = false;
      }
    },
    [productIdea, user?.id, brief],
  );

  // Manuell: „Als Projekt speichern" bleibt funktional, ist aber nicht mehr
  // Voraussetzung. Ist schon gespeichert (manuell ODER per Auto-Save), entsteht
  // KEIN zweites Projekt (Idempotenz, Owner-Auftrag 2026-10-01).
  const handleSaveProject = useCallback(async () => {
    if (!pkg || savedProjectRef.current) return;
    try {
      await persistPackage(pkg.channels, false);
    } catch (err) {
      console.error('saveProject failed:', err);
    }
  }, [pkg, persistPackage]);`,
]);

// R6a — Lauf-Reset
pairs.push([
  `    setIsLoading(true);
    setPkg(null);
    setSavedProjectId(null);
    const startedAt = Date.now();`,
  `    setIsLoading(true);
    setPkg(null);
    setSavedProjectId(null);
    // Neuer Lauf: Auto-Save-Zustand zurücksetzen (je Lauf genau eine Chance).
    const runId = ++runSeqRef.current;
    savedProjectRef.current = null;
    setAutoSaveStatus('idle');
    const startedAt = Date.now();`,
]);

// R6b — Auto-Save nach vollständigem Lauf
pairs.push([
  `      const okCount = Object.values(acc).filter(Boolean).length;
      recordGeneration(uid);`,
  `      const okCount = Object.values(acc).filter(Boolean).length;
      recordGeneration(uid);
      // ── AUTO-SAVE nach vollständigem Paket-Lauf (Owner-Entscheid 2026-10-01) ──
      // Erst hier ist der Lauf fertig (alle 5 Kanäle settled) — nicht nach
      // einzelnen Kanälen, nicht bei Teilergebnissen. Der Aufruf läuft NICHT
      // durch den usage-guard und kostet daher 0 Generierungen.
      if (
        shouldAutoSavePackage({
          runFinished: true,
          successfulChannels: okCount,
          alreadySaved:
            savedProjectRef.current !== null || autoSavedRunRef.current === runId,
          saveInFlight: saveInFlightRef.current,
        })
      ) {
        autoSavedRunRef.current = runId;
        setAutoSaveStatus('saving');
        try {
          const stored = await persistPackage(acc, true);
          setAutoSaveStatus(stored ? 'saved' : 'idle');
        } catch (err) {
          console.error('[package] auto-save failed:', err);
          setAutoSaveStatus('idle');
        }
      }`,
]);

// R6c — deps
pairs.push([
  `  }, [productIdea, user?.id, locale, brief]);`,
  `  }, [productIdea, user?.id, locale, brief, persistPackage]);`,
]);

// R7 — Button + Auto-Save-Hinweis
pairs.push([
  `            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleSaveProject}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-600 to-purple-700 px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-fuchsia-200 transition-all hover:from-fuchsia-700 hover:to-purple-800 hover:shadow-lg hover:-translate-y-0.5"
              >
                {t.package_save_project}
              </button>`,
  `            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleSaveProject}
                disabled={Boolean(savedProjectId) || autoSaveStatus === 'saving'}
                className={\`inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-md transition-all disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0 \${
                  savedProjectId
                    ? 'bg-emerald-600 shadow-emerald-200'
                    : 'bg-gradient-to-r from-fuchsia-600 to-purple-700 shadow-fuchsia-200 hover:from-fuchsia-700 hover:to-purple-800 hover:shadow-lg hover:-translate-y-0.5'
                }\`}
              >
                {savedProjectId ? t.package_saved_done : t.package_save_project}
              </button>
              {autoSaveStatus === 'saving' && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-200 bg-fuchsia-50 px-3 py-1.5 text-xs font-semibold text-fuchsia-700">
                  {t.package_autosaving}
                </span>
              )}
              {autoSaveStatus === 'saved' && (
                <span
                  data-testid="package-autosave-hint"
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700"
                >
                  {t.package_autosaved}
                </span>
              )}`,
]);

// R8 — Merker-Karte (nach Reload sichtbar)
pairs.push([
  `      {/* Input card */}
      <div className="mb-6 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">`,
  `      {/* Auto-Save-Merker: nach Reload/Neuaufruf bleibt sichtbar, dass das Paket
          gesichert ist (die Persistenz selbst liegt in der DB) */}
      {lastSaved && !pkg && (
        <div
          data-testid="package-last-saved"
          className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4"
        >
          <div className="min-w-0">
            <p className="text-sm font-semibold text-emerald-800">{t.package_last_saved_title}</p>
            <p className="mt-0.5 truncate text-xs text-emerald-700">{lastSaved.title}</p>
          </div>
          <Link
            to="/app/projects/$projectId"
            params={{ projectId: lastSaved.projectId }}
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-300 bg-white px-4 py-2 text-sm font-semibold text-emerald-700 shadow-sm transition-all hover:bg-emerald-100"
          >
            {t.package_saved_link}
          </Link>
        </div>
      )}

      {/* Input card */}
      <div className="mb-6 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">`,
]);

for (const [i, [old, nw]] of pairs.entries()) {
  const count = s.split(old).length - 1;
  if (count !== 1) {
    console.log(`FAIL R${i + 1}: matches=${count}`);
    process.exit(1);
  }
  s = s.replace(old, nw);
  console.log(`OK R${i + 1}`);
}
writeFileSync(P, s);
console.log('WRITTEN', P, s.length);
