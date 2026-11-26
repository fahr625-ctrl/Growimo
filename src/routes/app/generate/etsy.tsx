import { seoHead } from "~/lib/seo";
import { createFileRoute, useSearch } from '@tanstack/react-router';
import { QuickGeneratorPage, type QuickGeneratorProps } from '~/components/QuickGenerator';
import { EtsyMockupBild } from '~/components/EtsyMockupBild';
import { EtsyProduktbilder } from '~/components/EtsyProduktbilder';

export const Route = createFileRoute('/app/generate/etsy')({
  head: () => seoHead({ titleKey: 'meta_app_generate_etsy_title' }),
  validateSearch: (search: Record<string, unknown>) => ({
    idea: typeof search.idea === 'string' ? search.idea : undefined,
  }),
  component: EtsyPage,
});

// ── Fünf-Bilder-Block: ausgeblendet, nicht gelöscht (Owner-Auftrag 2026-11-25) ─
// Der Block `EtsyProduktbilder` bleibt vollständig im Code. Statt fünf Bildern
// steht unter dem Listing genau EIN freiwilliges Produktbild
// (`EtsyMockupBild`). Zum Zurückholen: diese eine Konstante auf true setzen.
const FUNF_BILDER_BLOCK_ANZEIGEN = false;

const PROPS: QuickGeneratorProps = {
  contentType: 'etsy_listing',
  titleKey: 'gen_etsy_title',
  subtitleKey: 'gen_etsy_subtitle',
  ctaKey: 'gen_generate_etsy',
  icon: '🛍️',
  accent: 'from-orange-100 to-amber-100',
  loadingKeys: ['loading_analyze', 'loading_research', 'loading_etsy', 'loading_finalize'],
  // Unter dem fertigen Listing steht NUR die eine freiwillige Schaltfläche
  // „Mockup erstellen" (ein KI-Bild, 1 Einheit, Dauer vor dem Klick). Die
  // frühere Karte „Listing-Bild / Zum Mockup-Ablauf" ist entfernt (Owner
  // 2026-11-25) — der Komponent `EtsyListingBild` bleibt im Code, wird hier
  // aber nicht mehr gerendert. Der Fünf-Bilder-Block ist nur ausgeblendet.
  extraSlot: ({ hatListing, produktIdee, projectId }) => (
    <>
      <div className="mt-4">
        <EtsyMockupBild
          hatListing={hatListing}
          produktIdee={produktIdee}
          projectId={projectId}
        />
      </div>
      {FUNF_BILDER_BLOCK_ANZEIGEN ? (
        <div className="mt-4">
          <EtsyProduktbilder
            hatListing={hatListing}
            produktIdee={produktIdee}
            projectId={projectId}
          />
        </div>
      ) : null}
    </>
  ),
};

function EtsyPage() {
  const { idea } = useSearch({ from: '/app/generate/etsy' });
  return <QuickGeneratorPage props={{ ...PROPS, initialIdea: idea }} />;
}
