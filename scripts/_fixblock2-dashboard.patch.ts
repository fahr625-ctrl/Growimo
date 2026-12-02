// FIX-BLOCK 2: Dashboard-Patch (Text-Export) — Muster wie projectpage.patch.ts.
const PATH = 'src/routes/app/index.tsx';
let src = await Bun.file(PATH).text();

const apply = (label: string, from: string, to: string) => {
  const count = src.split(from).length - 1;
  if (count !== 1) {
    console.error(`ABBRUCH: Muster "${label}" ${count}x gefunden (erwartet 1)`);
    process.exit(1);
  }
  src = src.replace(from, to);
  console.log(`ok: ${label}`);
};

for (const need of ['const { t, locale } = useTranslation();', 'import { trackEvent } from "~/store/analytics";']) {
  if (!src.includes(need)) {
    console.error(`ABBRUCH: Voraussetzung fehlt: ${need}`);
    process.exit(1);
  }
}

apply(
  'import',
  `import { timeAgo as timeAgoFromLib } from "~/lib/date";`,
  `import { timeAgo as timeAgoFromLib } from "~/lib/date";
// FIX-BLOCK 2 (2026-10-08): echter Datei-Export (Markdown) statt PDF-Alert.
import { exportFileName, exportMarkdown } from "~/utils/export";`,
);

apply(
  'export handler',
  `  const handleDelete = async (projectId: string) => {`,
  `  // FIX-BLOCK 2 (2026-10-08): Projekt als Markdown-Datei herunterladen.
  // Die Ergebnisse werden frisch aus der DB geladen (reiner Export,
  // 0 Generierungen — es wird nichts neu erzeugt).
  const [exportingId, setExportingId] = useState<string | null>(null);
  const handleExportProject = async (project: Project) => {
    if (exportingId) return;
    setExportingId(project.id);
    try {
      const contents = await getProjectContent(project.id);
      if (contents.length === 0) {
        window.alert(t.proj_export_empty);
        return;
      }
      exportMarkdown(project, contents, {
        filename: exportFileName(project.title, locale === "en" ? "project" : "projekt", "md"),
        locale: locale === "en" ? "en" : "de",
      });
      try { trackEvent("content_exported"); } catch { /* Analytics ist optional */ }
    } catch (err) {
      console.error("Project export failed:", err);
      window.alert(t.proj_export_error);
    } finally {
      setExportingId(null);
    }
  };

  const handleDelete = async (projectId: string) => {`,
);

apply(
  'toolbar button',
  `            <button type="button" onClick={() => window.alert(t.common_coming_soon)} className="flex items-center justify-center gap-2 rounded-xl border border-gray-200 px-3 py-3 text-sm font-semibold text-gray-700 transition hover:border-blue-300 hover:bg-blue-50"><span>📄</span> {t.dashboard_download_pdf}</button>`,
  `            <button type="button" data-testid="dashboard-export-md" title={t.proj_export_latest_hint} onClick={() => void handleExportProject(baseProjects[0])} disabled={exportingId !== null} className="flex items-center justify-center gap-2 rounded-xl border border-gray-200 px-3 py-3 text-sm font-semibold text-gray-700 transition hover:border-blue-300 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"><span>📥</span> {exportingId ? t.common_loading : t.proj_export_md}</button>`,
);

apply(
  'ProjectCard invocation',
  `                  onDelete={() => handleDelete(project.id)}
                />`,
  `                  onDelete={() => handleDelete(project.id)}
                  onDownload={() => void handleExportProject(project)}
                  exporting={exportingId === project.id}
                />`,
);

apply(
  'ProjectCard props',
  `function ProjectCard({
  project,
  isMenuOpen,
  onToggleMenu,
  onFavorite,
  onDuplicate,
  onDelete,
}: {
  project: Project;
  isMenuOpen: boolean;
  onToggleMenu: () => void;
  onFavorite: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {`,
  `function ProjectCard({
  project,
  isMenuOpen,
  onToggleMenu,
  onFavorite,
  onDuplicate,
  onDelete,
  onDownload,
  exporting,
}: {
  project: Project;
  isMenuOpen: boolean;
  onToggleMenu: () => void;
  onFavorite: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onDownload: () => void;
  exporting: boolean;
}) {`,
);

apply(
  'ProjectCard button',
  `        {/* Product idea preview */}
        <p className="mt-3 line-clamp-2 text-xs text-gray-400">
          {project.productIdea}
        </p>
      </Link>
    </div>`,
  `        {/* Product idea preview */}
        <p className="mt-3 line-clamp-2 text-xs text-gray-400">
          {project.productIdea}
        </p>
      </Link>

      {/* FIX-BLOCK 2 (2026-10-08): echter Markdown-Export dieses Projekts —
          ersetzt den früheren „PDF herunterladen"-Alert-Platzhalter. */}
      <button
        type="button"
        data-testid="project-card-download"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onDownload();
        }}
        disabled={exporting}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-gray-200 px-3 py-2 text-xs font-semibold text-gray-600 transition hover:border-blue-300 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {exporting ? t.common_loading : \`📥 \${t.proj_export_download}\`}
      </button>
    </div>`,
);

await Bun.write(PATH, src);
console.log('geschrieben:', PATH, src.length, 'Zeichen');
