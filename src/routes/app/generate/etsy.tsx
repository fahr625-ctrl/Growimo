import { seoHead } from "~/lib/seo";
import { createFileRoute, useSearch } from '@tanstack/react-router';
import { QuickGeneratorPage, type QuickGeneratorProps } from '~/components/QuickGenerator';
import { EtsyListingBild } from '~/components/EtsyListingBild';
import { EtsyProduktbilder } from '~/components/EtsyProduktbilder';

export const Route = createFileRoute('/app/generate/etsy')({
  head: () => seoHead({ titleKey: 'meta_app_generate_etsy_title' }),
  validateSearch: (search: Record<string, unknown>) => ({
    idea: typeof search.idea === 'string' ? search.idea : undefined,
  }),
  component: EtsyPage,
});

const PROPS: QuickGeneratorProps = {
  contentType: 'etsy_listing',
  titleKey: 'gen_etsy_title',
  subtitleKey: 'gen_etsy_subtitle',
  ctaKey: 'gen_generate_etsy',
  icon: '🛍️',
  accent: 'from-orange-100 to-amber-100',
  loadingKeys: ['loading_analyze', 'loading_research', 'loading_etsy', 'loading_finalize'],
  // Listing-Bild aus dem Mockup-Ablauf (2026-11-25) — reine Komposition,
  // keine Einheit, kein KI-Aufruf. Steht auch ohne Listing als klarer Hinweis.
  // Darunter der freiwillige Block „Fünf Produktbilder" — vorbereitet, aber
  // NICHT freigeschaltet (Owner 25.11., D1/D2): sichtbarer Preis, sichtbare
  // Dauer, sichtbare Sperre, kein Aufruf.
  extraSlot: ({ hatListing, produktIdee, projectId }) => (
    <>
      <EtsyListingBild hatListing={hatListing} />
      <div className="mt-4">
        <EtsyProduktbilder
          hatListing={hatListing}
          produktIdee={produktIdee}
          projectId={projectId}
        />
      </div>
    </>
  ),
};

function EtsyPage() {
  const { idea } = useSearch({ from: '/app/generate/etsy' });
  return <QuickGeneratorPage props={{ ...PROPS, initialIdea: idea }} />;
}
