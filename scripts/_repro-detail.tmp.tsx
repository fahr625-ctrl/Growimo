/**
 * Deterministic reproduction harness for the "Cannot read properties of
 * undefined (reading 'replace')" crash on the project detail page.
 *
 * Pulls the REAL production rows for the affected projects, maps them exactly
 * like src/store/projects.ts does, and renders the real component chain
 * (ProjectDetailContent-equivalent glue + ContentCard + ScoreBadge +
 * ScoreCard(defaultExpanded) + VariantPicker + ActionPlanCard + PrioritizeCard
 * + ImageStudio) with ReactDOMServer in both locales.
 */
import { renderToString } from 'react-dom/server';
import React from 'react';
import { de as deT } from '~/i18n/de';
import { en as enT } from '~/i18n/en';
import { I18nProvider } from '~/i18n';
import { ScoreCard, scoreFromMetadata } from '~/components/ScoreCard';
import { ScoreBadge } from '~/components/ScoreBadge';
import { VariantPicker } from '~/components/VariantPicker';
import { ActionPlanCard } from '~/components/ActionPlanCard';
import { PrioritizeCard } from '~/components/PrioritizeCard';
import { ImageStudio } from '~/components/ImageStudio';
import { contentTypeLabel } from '~/lib/content-types';
import { summarizeBrief } from '~/ai/strategy-brief';
import { extractStrategyImage } from '~/lib/strategy-image';
import { qGetProjectsByUser, qGetProjectContent } from '~/db/queries';
import type { Project, StoredContent, ContentType } from '~/store/projects';
import type { RawProject, RawContent } from '~/db/queries';

const OWNER = 'user_3H2trJXHwzXmJF2XTGQ2PMEwjkD';
const SHORTS = ['513b8cf5', '0318bd50', 'ba3a9636', '6f09d703'];

function toContent(raw: RawContent): StoredContent {
  return { ...raw, createdAt: new Date(raw.createdAt) };
}
function toProject(raw: RawProject): Project {
  return {
    id: raw.id,
    userId: raw.userId,
    title: raw.title == null ? '' : String(raw.title),
    productIdea: raw.productIdea == null ? '' : String(raw.productIdea),
    contentTypes: Array.isArray(raw.contentTypes) ? raw.contentTypes : [],
    status: (raw.status as Project['status']) || 'completed',
    createdAt: new Date(raw.createdAt),
    favorite: Boolean(raw.favorite),
    versions: Array.isArray(raw.versions)
      ? raw.versions.map((v) => (Array.isArray(v) ? v.map(toContent) : []))
      : [],
    metadata: raw.metadata,
  };
}

let step = 'init';
try {
  // ── 1) load every project of the owner, filter to the reported shorts ──
  step = 'db:projects';
  const rawProjects = await qGetProjectsByUser(OWNER);
  const wanted = process.env.REPRO_ALL === '1' ? rawProjects : rawProjects.filter((p) => SHORTS.some((s) => p.id.startsWith(s)));
  console.log(`[repro] owner projects total=${rawProjects.length}, matching shorts=${wanted.map((p) => p.id.slice(0, 8)).join(',')}`);

  for (const rawP of wanted) {
    step = `db:content:${rawP.id}`;
    const rawContents = await qGetProjectContent(rawP.id);
    const project = toProject(rawP);
    const contents = rawContents.map(toContent);
    console.log(`[repro] project ${project.id} "${project.title}" contents=${contents.length}`);

    for (const locale of ['de', 'en'] as const) {
      step = `render:ProjectDetailContent:${project.id}:${locale}`;
      // mirrors ProjectDetailContent (src/routes/app/projects/$projectId.tsx)
      const briefContext = project.metadata?.brief
        ? summarizeBrief(project.metadata.brief as Record<string, string>, locale === 'en' ? 'en' : 'de')
        : undefined;
      const prioritizeAssets = contents.map((c) => ({
        channel: c.contentType,
        assetId: c.id,
        qualityScore: scoreFromMetadata(c.metadata)?.total ?? null,
        title: c.title,
      }));
      const tree = (
        <I18nProvider>
          <div>
            <h1>{project.title}</h1>
            <p>{project.productIdea}</p>
            {contents.map((content) => {
              // mirrors ContentCard initial render (expanded=true)
              const display = content;
              const score = scoreFromMetadata(display.metadata);
              const strategyImage = extractStrategyImage(display.body, display.contentType);
              return (
                <I18nProvider key={display.id}>
                  <div data-card={display.id}>
                    <p>{contentTypeLabel(locale === 'en' ? enT : deT, display.contentType)}</p>
                    <p>{display.title}</p>
                    {score != null && score.total !== undefined && <ScoreBadge total={score.total} size="sm" />}
                    <pre>{display.body}</pre>
                    {strategyImage ? <div data-studio-btn /> : null}
                    {/* showScore=true path — ScoreCard with REAL metadata */}
                    <ScoreCard
                      score={score}
                      defaultExpanded
                      content={{
                        contentType: display.contentType,
                        title: display.title,
                        body: display.body,
                        metadata: display.metadata ?? {},
                        score: score ?? undefined,
                      }}
                      productIdea={project.productIdea}
                      strategyContext={briefContext}
                      assetId={display.id}
                    />
                    <VariantPicker
                      content={{
                        contentType: display.contentType,
                        title: display.title,
                        body: display.body,
                        metadata: display.metadata ?? {},
                        score: score ?? undefined,
                      }}
                      productIdea={project.productIdea}
                      strategyContext={briefContext}
                      onAdopt={() => {}}
                    />
                    <ActionPlanCard
                      asset={{
                        channel: display.contentType,
                        title: display.title,
                        body: display.body,
                        metadata: display.metadata ?? {},
                      }}
                    />
                  </div>
                </I18nProvider>
              );
            })}
            {contents.length > 0 && (
              <PrioritizeCard assets={prioritizeAssets} productIdea={project.productIdea} />
            )}
            {contents.length > 0 && <ImageStudio productIdea={project.productIdea} />}
          </div>
        </I18nProvider>
      );
      const html = renderToString(tree);
      console.log(`[repro] OK ${step} htmlLen=${html.length}`);
    }
  }
  console.log('[repro] ALL RENDER PASSED — no crash in the detail render chain with real data');
  process.exit(0);
} catch (err) {
  console.error(`[repro] CRASH at step=${step}`);
  console.error(err);
  process.exit(42);
}
