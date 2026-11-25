// Prüf-Harness (kein Produktivcode, kein bezahlter Aufruf):
//  1. rendert die Etsy-Karte „Ein Produktbild (optional)" als HTML und prüft,
//     dass genau EINE Schaltfläche „Mockup erstellen" entsteht, Kosten und
//     Dauer davor stehen und der Knopf ohne Listing/ohne Idee gesperrt ist,
//  2. prüft das harte Zeitlimit `mitZeitlimit`: ein Lauf ohne Ergebnis endet
//     nach dem Limit als Fehler (kein Hängen), der Stream wird abgebrochen.
import { mock } from 'bun:test';

// Router: fester Pfad statt Router-Provider (nur die Anzeige-Quelle fragt ihn).
// Alles andere des Moduls bleibt echt, sonst brechen fremde Importe.
const realRouter = await import('@tanstack/react-router');
mock.module('@tanstack/react-router', () => ({
  ...realRouter,
  useRouterState: () => '/app/generate/etsy',
}));

// Clerk ohne Provider: fester Nutzer, keine Netzverbindung.
mock.module('@clerk/clerk-react', () => ({
  useUser: () => ({ user: { id: 'user_test' }, isLoaded: true, isSignedIn: true }),
}));

const { renderToStaticMarkup } = await import('react-dom/server');
const { createElement } = await import('react');
const { EtsyMockupBild, ETSY_MOCKUP_BILD_ZEITLIMIT_MS, EtsyMockupZeitlimitError, mitZeitlimit } =
  await import('../src/components/EtsyMockupBild');

const fehler: string[] = [];
function check(name: string, ok: boolean, extra = '') {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) fehler.push(name);
}

const ohneListing = renderToStaticMarkup(
  createElement(EtsyMockupBild, { hatListing: false, produktIdee: 'Kerze im Glas', projectId: null }),
);
const mitListing = renderToStaticMarkup(
  createElement(EtsyMockupBild, { hatListing: true, produktIdee: 'Kerze im Glas', projectId: null }),
);
const leer = renderToStaticMarkup(
  createElement(EtsyMockupBild, { hatListing: true, produktIdee: '   ', projectId: null }),
);

const buttonTag = (html: string) => html.match(/<button[^>]*etsy-mockup-bild-start[^>]*>/)?.[0] ?? '';
const hasDisabled = (html: string) => /disabled=""/.test(buttonTag(html));
const not = (v: boolean) => v === false;
const buttons = (html: string) => html.match(/<button/g)?.length ?? 0;
check('genau eine Schaltfläche', buttons(mitListing) === 1, `buttons=${buttons(mitListing)}`);
check('Beschriftung „Mockup erstellen"', mitListing.includes('Mockup erstellen'));
check(
  'Kostenhinweis vor dem Klick',
  mitListing.includes('Einheit') && mitListing.includes('etsy-mockup-bild-kosten'),
);
check('Dauer vor dem Klick', mitListing.includes('1–2 Minuten'));
check('ohne Listing gesperrt', hasDisabled(ohneListing));
check('mit Listing frei', !hasDisabled(mitListing));
check('ohne Produktidee gesperrt', hasDisabled(leer));
check('Hinweis: KI-Szene, kein Foto', mitListing.includes('kein Foto Ihres Produkts'));
check('kein Fünf-Bilder-Rest in der Karte', !mitListing.includes('5 Produktbilder'));

// ── 2. Hartes Zeitlimit ─────────────────────────────────────────────────────
const controller = new AbortController();
const start = Date.now();
let ergebnis = 'haengt';
try {
  // Ein Lauf, der nie fertig wird — genau der Fall „Stream hängt".
  await mitZeitlimit(new Promise<never>(() => {}), controller, 300);
} catch (err) {
  ergebnis = err instanceof EtsyMockupZeitlimitError ? 'zeitlimit' : 'anderer-fehler';
}
const dauer = Date.now() - start;
check('Zeitlimit beendet den Lauf', ergebnis === 'zeitlimit', `${ergebnis} nach ${dauer} ms`);
check('Stream wird dabei abgebrochen', controller.signal.aborted);
check(
  'Zeitlimit ist endlich gesetzt',
  ETSY_MOCKUP_BILD_ZEITLIMIT_MS > 0 && ETSY_MOCKUP_BILD_ZEITLIMIT_MS <= 300_000,
  `${ETSY_MOCKUP_BILD_ZEITLIMIT_MS} ms`,
);

console.log(fehler.length === 0 ? 'ALLE PRUEFUNGEN GRUEN' : `ROT: ${fehler.join(' | ')}`);
process.exit(fehler.length === 0 ? 0 : 1);
