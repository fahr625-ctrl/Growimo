// Test: drei Owner-Korrekturen vom 29.12.2026
//   (1) Startseiten-Galerie: Kacheln 5+6 heißen „Helles Studio · Papeterie" und
//       „Helles Studio · Deko" (DE/EN) — nur die drei echten KI-Hintergrund-Stile.
//   (2) Fortschrittsbox im Paket: „Meist 60–90 Sekunden." (eigener Key), Etsy-
//       Mockup und Pin-aus-Text bleiben bei 30–40 s.
//   (3) Prompt ohne Tannenzweige im Frühling (geprüft in pin-design-test.ts).
// Usage: bun startseite-galerie-fortschritt-test.ts
import { readFileSync } from 'node:fs';
import { de } from './src/i18n/de';
import { en } from './src/i18n/en';

let failures = 0;
const checks: { name: string; ok: boolean }[] = [];
function check(name: string, ok: boolean, detail = ''): void {
  checks.push({ name, ok });
  if (ok) console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const lies = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

// ── 1) Galerie-Labels ───────────────────────────────────────────────────────
const landing = lies('./src/components/LandingPage.tsx');
const block = landing.slice(landing.indexOf('const BEISPIEL_PINS'), landing.indexOf('function HomeHero'));
const designs = [...block.matchAll(/design:\s*"([a-z_]+)"/g)].map((m) => m[1]);
const produkte = [...block.matchAll(/produkt:\s*"([a-z_]+)"/g)].map((m) => m[1]);
const D = de as unknown as Record<string, string>;
const E = en as unknown as Record<string, string>;
const label = (d: string, p: string, t: Record<string, string>) => `${t[d]} · ${t[p]}`;

check('Galerie: 6 Kacheln', designs.length === 6 && produkte.length === 6, String(designs.length));
check('Kachel 5 DE = „Helles Studio · Papeterie"', label(designs[4], produkte[4], de as Record<string, string>) === 'Helles Studio · Papeterie', label(designs[4], produkte[4], de as Record<string, string>));
check('Kachel 6 DE = „Helles Studio · Deko"', label(designs[5], produkte[5], de as Record<string, string>) === 'Helles Studio · Deko', label(designs[5], produkte[5], de as Record<string, string>));
check('Kachel 5/6 EN = „Bright studio · Stationery" / „Bright studio · Home decor"', label(designs[4], produkte[4], en as Record<string, string>) === 'Bright studio · Stationery' && label(designs[5], produkte[5], en as Record<string, string>) === 'Bright studio · Home decor', `${label(designs[4], produkte[4], en as Record<string, string>)} | ${label(designs[5], produkte[5], en as Record<string, string>)}`);
const erlaubteDesigns = new Set(['home_design_warmes_zuhause', 'home_design_holztisch', 'home_design_helles_studio', 'home_design_mockup']);
check('Galerie nennt NUR die drei echten Stile (+ Mockup), kein „Editorial"/„Studio"', designs.every((d) => erlaubteDesigns.has(d)) && !block.includes('home_design_editorial') && !block.includes('"home_design_studio"'), designs.join(', '));
check('Alle drei echten Stile kommen vor (Warmes Zuhause, Holztisch, Helles Studio)', ['home_design_warmes_zuhause', 'home_design_holztisch', 'home_design_helles_studio'].every((d) => designs.includes(d)));
check('Alte Keys bleiben in DE/EN bestehen', Boolean(D.home_design_editorial) && Boolean(D.home_design_studio) && Boolean(E.home_design_editorial) && Boolean(E.home_design_studio));

// ── 2) Fortschrittsbox im Paket ─────────────────────────────────────────────
check('DE: bild_fortschritt_erwartung_paket = „Meist 60–90 Sekunden."', D.bild_fortschritt_erwartung_paket === 'Meist 60–90 Sekunden.');
check('EN: bild_fortschritt_erwartung_paket = „Usually 60–90 seconds."', E.bild_fortschritt_erwartung_paket === 'Usually 60–90 seconds.');
check('Alter Key unverändert (30–40 s) — Etsy-Mockup und Pin-aus-Text bleiben', D.bild_fortschritt_erwartung === 'Meist 30–40 Sekunden.' && E.bild_fortschritt_erwartung === 'Usually 30–40 seconds.');
check('paket.tsx übergibt den Paket-Key an BildFortschritt', /erwartung=\{t\.bild_fortschritt_erwartung_paket\}/.test(lies('./src/routes/app/paket.tsx')));
check('BildFortschritt nutzt die Prop (Rückfall auf den alten Key)', lies('./src/components/BildFortschritt.tsx').includes('erwartung ?? t.bild_fortschritt_erwartung'));
check('EtsyMockupBild und PinImageFromText übergeben KEINE eigene Erwartung', !lies('./src/components/EtsyMockupBild.tsx').includes('erwartung=') && !lies('./src/components/PinImageFromText.tsx').includes('erwartung='));

console.log(failures === 0 ? '\nALLES GRUEN' : `\n${failures} FEHLER`);
process.exit(failures === 0 ? 0 : 1);
