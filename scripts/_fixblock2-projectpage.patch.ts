// FIX-BLOCK 2: Patch-Skript für die Projektseite (EditFile kann die Datei wegen
// des `$` im Dateinamen nicht öffnen — Shell-Expansion).
const PATH = 'src/routes/app/projects/$projectId.tsx';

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

apply(
  'import',
  `import { getBrandProfile } from '~/store/brand';`,
  `import { getBrandProfile } from '~/store/brand';
// FIX-BLOCK 2 (2026-10-08): echter Datei-Export (Markdown) — vorher toter Code.
import { exportFileName, exportMarkdown } from '~/utils/export';`,
);

apply(
  'project-download handler',
  `function ProjectDetailContent({ project, contents }: { project: Project; contents: StoredContent[] }) {
  const { t, locale } = useTranslation();
  const briefContext = project.metadata?.brief ? summarizeBrief(project.metadata.brief as Record<string, string>, locale === "en" ? "en" : "de") : undefined;
  return (`,
  `function ProjectDetailContent({ project, contents }: { project: Project; contents: StoredContent[] }) {
  const { t, locale } = useTranslation();
  const briefContext = project.metadata?.brief ? summarizeBrief(project.metadata.brief as Record<string, string>, locale === "en" ? "en" : "de") : undefined;
  // FIX-BLOCK 2 (2026-10-08): das ganze Projekt (alle Kanäle) als Markdown-Datei.
  // 0 Generierungen — reiner Datei-Export aus bereits vorhandenen Ergebnissen.
  const handleDownloadProject = () => {
    try {
      exportMarkdown(project, contents, {
        filename: exportFileName(project.title, locale === 'en' ? 'project' : 'projekt', 'md'),
        locale: locale === 'en' ? 'en' : 'de',
      });
    } catch (err) {
      console.error('Project export failed:', err);
      window.alert(t.proj_export_error);
    }
  };
  return (`,
);

apply(
  'header button',
  `            ) : null;
          })}
        </div>
      </div>
      {/* Stabilisierung Schritt 4 (Punkt 6): klarer Einstieg in die TikTok-`,
  `            ) : null;
          })}
        </div>
        {contents.length > 0 && (
          <div className="mt-4">
            <button
              type="button"
              data-testid="project-download-md"
              onClick={handleDownloadProject}
              className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition-all hover:border-blue-300 hover:bg-blue-50"
            >
              📥 {t.proj_export_project}
            </button>
          </div>
        )}
      </div>
      {/* Stabilisierung Schritt 4 (Punkt 6): klarer Einstieg in die TikTok-`,
);

apply(
  'ContentCard props',
  `function ContentCard({ content, productIdea, strategyContext }: { content: StoredContent; productIdea?: string; strategyContext?: string }) {
  const { t } = useTranslation();`,
  `function ContentCard({ content, project, productIdea, strategyContext }: { content: StoredContent; project: Project; productIdea?: string; strategyContext?: string }) {
  const { t, locale } = useTranslation();`,
);

apply(
  'ContentCard call',
  `              <ContentCard
                key={content.id}
                content={content}
                productIdea={project.productIdea}
                strategyContext={briefContext}
              />`,
  `              <ContentCard
                key={content.id}
                content={content}
                project={project}
                productIdea={project.productIdea}
                strategyContext={briefContext}
              />`,
);

apply(
  'content download handler',
  `    setCopied(true);
    try { trackEvent('content_exported'); } catch {}
    setTimeout(() => setCopied(false), 2000);
  };`,
  `    setCopied(true);
    try { trackEvent('content_exported'); } catch {}
    setTimeout(() => setCopied(false), 2000);
  };

  // FIX-BLOCK 2 (2026-10-08): das aktuelle Ergebnis als Markdown-Datei
  // (growimo-<projekt>-<typ>.md) — gleiche Engine wie copyAllFormatted.
  const handleDownload = (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      exportMarkdown(project, [display], {
        filename: exportFileName(project.title, display.contentType, 'md'),
        locale: locale === 'en' ? 'en' : 'de',
      });
      try { trackEvent('content_exported'); } catch {}
    } catch (err) {
      console.error('Export failed:', err);
      window.alert(t.proj_export_error);
    }
  };`,
);

apply(
  'card footer button',
  `          <div className="mt-4 flex justify-end">
            <button type="button" onClick={handleCopy} className={\`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all \${copied ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}\`}>`,
  `          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={handleDownload} data-testid="content-download-md" className="inline-flex items-center gap-1.5 rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-600 transition-all hover:bg-gray-200">
              📥 {t.proj_export_download}
            </button>
            <button type="button" onClick={handleCopy} className={\`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all \${copied ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}\`}>`,
);

await Bun.write(PATH, src);
console.log('geschrieben:', PATH, src.length, 'Zeichen');
