import { useState } from "react";
import { useTranslation } from "~/i18n";
import LanguageSwitcher from "~/components/LanguageSwitcher";
import { featuresOfChannel, type FeatureChannel } from "~/lib/feature-status";
import FotoPinBox from "~/components/FotoPinBox";
// ── Teil B der Neuausrichtung (Owner-Vorgabe 2026-11-12) ───────────────────────
// Die Startseite verspricht nur, was gebaut ist: Pinterest-Texte, Etsy-Texte und
// TikTok-Skript sind fertig; Pin-Bild und Etsy-Mockup sind ausdrücklich als
// „in Entwicklung" gekennzeichnet. Keine erfundenen Zahlen, keine erfundene
// Social Proof. Die alten Landing-Keys bleiben in de.ts/en.ts erhalten
// (ausblenden statt löschen) — diese Seite nutzt die lp_*-Familie.

// ── Icons ───────────────────────────────────────────────────────────────────────

function CheckIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
    </svg>
  );
}

// ── Shared UI primitives ────────────────────────────────────────────────────────

function SectionContainer({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 ${className}`}>{children}</div>;
}

function SectionHeading({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <h2 className={`text-3xl font-extrabold tracking-tight text-gray-900 sm:text-4xl lg:text-5xl ${className}`}>
      {children}
    </h2>
  );
}

// ── NAV ─────────────────────────────────────────────────────────────────────────

function NavBar() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { t } = useTranslation();

  const navLinks = [
    { label: t.home_nav_gallery, href: "#beispiele" },
    { label: t.home_nav_tools, href: "#werkzeuge" },
  ];

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 border-b border-gray-100 bg-white/90 backdrop-blur-xl">
      <div
        className="mx-auto flex max-w-6xl items-center justify-between pl-4 pr-3 sm:pl-6 sm:pr-6 lg:px-8"
        style={{ minHeight: "72px" }}
      >
        <a href="#" className="flex flex-shrink-0 items-center">
          <img src="/logo.png" alt="Growimo" className="h-11 w-auto sm:h-14" />
        </a>

        <div className="hidden items-center gap-1 lg:flex">
          {navLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="rounded-xl px-3 py-2 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-50 hover:text-blue-600"
            >
              {link.label}
            </a>
          ))}
        </div>

        <div className="hidden items-center gap-3 lg:flex">
          <LanguageSwitcher />
          <a href="/app/sign-in" className="text-sm font-medium text-gray-600 transition-colors hover:text-blue-600">
            {t.header_login}
          </a>
          <a
            href="/app/sign-up"
            className="inline-flex items-center rounded-xl bg-gray-900 px-4 py-2 text-sm font-semibold text-white shadow-md transition-all hover:bg-gray-800"
          >
            {t.header_cta}
          </a>
        </div>

        <div className="flex items-center lg:hidden">
          <button
            className="rounded-xl p-2.5 text-gray-600 hover:bg-gray-100"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label={t.nav_menu_toggle}
          >
            <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              {menuOpen ? (
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              )}
            </svg>
          </button>
        </div>
      </div>

      {menuOpen && (
        <div className="border-t border-gray-100 bg-white px-4 pb-4 pt-2 lg:hidden">
          <div className="mb-3 flex justify-center">
            <LanguageSwitcher />
          </div>
          <div className="flex flex-col gap-1">
            {navLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setMenuOpen(false)}
                className="rounded-xl px-3 py-2.5 text-sm font-medium text-gray-600 hover:bg-gray-50 hover:text-blue-600"
              >
                {link.label}
              </a>
            ))}
            <hr className="my-2 border-gray-100" />
            <a
              href="/app/sign-in"
              onClick={() => setMenuOpen(false)}
              className="rounded-xl px-3 py-2.5 text-sm font-medium text-gray-600 hover:bg-gray-50"
            >
              {t.header_login}
            </a>
            <a
              href="/app/sign-up"
              onClick={() => setMenuOpen(false)}
              className="mt-1 rounded-xl bg-gray-900 px-5 py-3 text-center text-sm font-semibold text-white shadow-md"
            >
              {t.header_cta}
            </a>
          </div>
        </div>
      )}
    </nav>
  );
}

// ── VERTRAUENS-BOX (Owner-Auftrag 2026-12-24) ──────────────────────────────────
// Steht direkt unter der Gratis-Box, also hoch auf der Seite — auf dem Handy
// nicht erst unter dem ersten Bildschirm. Wortlaut wie vom Owner vorgegeben,
// alle Sätze aus dem i18n-System (de/en).
function VertrauensBox() {
  const { t } = useTranslation();

  return (
    <section id="vertrauen" className="pb-10 sm:pb-14">
      <SectionContainer>
        <div className="mx-auto max-w-3xl rounded-2xl border border-emerald-200 bg-emerald-50/70 px-5 py-4 text-center shadow-sm sm:px-6 sm:py-5">
          <p className="text-sm leading-relaxed text-emerald-900 sm:text-base">
            <span aria-hidden="true">🛡️ </span>
            {t.lp_trust_text}
          </p>
        </div>
      </SectionContainer>
    </section>
  );
}

// ── ABSCHLUSS-CTA ───────────────────────────────────────────────────────────────

function FinalCtaSection() {
  const { t } = useTranslation();

  return (
    <section className="py-20 sm:py-28">
      <SectionContainer>
        <div className="mx-auto max-w-2xl text-center">
          <SectionHeading>{t.lp_cta_headline}</SectionHeading>
          <p className="mt-4 text-base text-gray-500 sm:text-lg">{t.lp_cta_text}</p>
          <div className="mt-9">
            <a
              href="/app/sign-up"
              className="inline-flex items-center justify-center rounded-xl bg-gray-900 px-8 py-4 text-base font-semibold text-white shadow-lg shadow-gray-900/10 transition-all hover:bg-gray-800 hover:-translate-y-0.5"
            >
              {t.lp_cta_button}
            </a>
          </div>
        </div>
      </SectionContainer>
    </section>
  );
}

// ── FOOTER ──────────────────────────────────────────────────────────────────────

function Footer() {
  const { t } = useTranslation();

  const featureLinks = [
    { label: t.home_nav_gallery, href: "#beispiele" },
    { label: t.home_nav_tools, href: "#werkzeuge" },
  ];

  const legalLinks = [
    { label: t.footer_imprint, href: "/impressum" },
    { label: t.footer_privacy, href: "/datenschutz" },
    { label: t.footer_agb, href: "/agb" },
    { label: t.footer_widerruf, href: "/widerruf" },
    { label: t.footer_contact, href: "/impressum" },
  ];

  return (
    <footer className="border-t border-gray-200 bg-white py-12">
      <SectionContainer>
        <div className="grid gap-10 sm:grid-cols-3">
          <div>
            <div className="flex items-center gap-2.5">
              <img src="/logo.png" alt="Growimo" className="h-8 w-auto" />
            </div>
            <p className="mt-4 text-sm leading-relaxed text-gray-500">{t.lp_footer_description}</p>
          </div>

          <div>
            <h4 className="text-sm font-semibold text-gray-900">{t.footer_features}</h4>
            <ul className="mt-4 space-y-2">
              {featureLinks.map((link) => (
                <li key={link.href}>
                  <a href={link.href} className="text-sm text-gray-500 transition-colors hover:text-blue-600">
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h4 className="text-sm font-semibold text-gray-900">{t.footer_legal}</h4>
            <ul className="mt-4 space-y-2">
              {legalLinks.map((link) => (
                <li key={link.label}>
                  <a href={link.href} className="text-sm text-gray-500 transition-colors hover:text-blue-600">
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-10 border-t border-gray-100 pt-6">
          <p className="text-xs leading-relaxed text-gray-400">{t.lp_footer_disclaimer}</p>
          <p className="mt-4 text-sm text-gray-400">{t.footer_copyright}</p>
        </div>
      </SectionContainer>
    </footer>
  );
}

// ── STARTSEITE NEU (Owner 2026-11-24, Motive getauscht 2026-11-25) ────────────
// Sechs echte Beispiel-Ergebnisse aus vorhandenen Dateien in public/ — echte
// Renderer-Läufe und eine echte Mockup-Komposition, kein KI-Aufruf, 0 €, keine
// neuen Bilder. Getauscht wurden die drei Kerzenfotos im Bilderrahmen (Bild im
// Bild, wirkte wie ein Fehler): jetzt die fünf Pin-Designs direkt auf dem
// Produktfoto plus ein Etsy-Mockup mit echtem Kunstdruck.
// Drei Werkzeuge in der Sprache des Produkts und die Pflichtzeile zum ehrlichen
// Status. Kein Preisversprechen, keine Zahlen, keine Kundenstimmen, keine Sterne.

interface BeispielPin {
  src: string;
  design:
    | "home_design_warmes_zuhause"
    | "home_design_holztisch"
    | "home_design_helles_studio"
    | "home_design_editorial"
    | "home_design_studio"
    | "home_design_mockup";
  produkt:
    | "home_product_kerze"
    | "home_product_keramik"
    | "home_product_schmuck"
    | "home_product_papeterie"
    | "home_product_deko"
    | "home_product_poster";
}

// Fünf KI-gestaltete Pin-Designs (public/startseite-galerie/, 1000x1500 webp)
// aus verschiedenen Shop-Nischen plus das Poster-Mockup (echte Komposition,
// 0 €, keine KI).
const BEISPIEL_PINS: BeispielPin[] = [
  {
    src: "/startseite-galerie/kerze-warmes-zuhause.webp",
    design: "home_design_warmes_zuhause",
    produkt: "home_product_kerze",
  },
  {
    src: "/startseite-galerie/becher-holztisch.webp",
    design: "home_design_holztisch",
    produkt: "home_product_keramik",
  },
  {
    src: "/startseite-galerie/schmuck-helles-studio.webp",
    design: "home_design_helles_studio",
    produkt: "home_product_schmuck",
  },
  {
    // Echte Mockup-Komposition (0 €, keine KI): flacher Kunstdruck im Rahmen.
    src: "/mockup-vorschau/poster-schwarz-passepartout-ergebnis.png",
    design: "home_design_mockup",
    produkt: "home_product_poster",
  },
  {
    // Kachel 5/6 (Owner-Korrektur 29.12.): die Galerie nennt nur die drei
    // echten KI-Hintergrund-Stile (Warmes Zuhause, Helles Studio, Natürlicher
    // Holztisch) — „Editorial"/„Studio" sind keine davon. Die alten i18n-Keys
    // bleiben bestehen, die Bilder bleiben dieselben.
    src: "/startseite-galerie/papeterie-editorial.webp",
    design: "home_design_helles_studio",
    produkt: "home_product_papeterie",
  },
  {
    src: "/startseite-galerie/deko-studio.webp",
    design: "home_design_helles_studio",
    produkt: "home_product_deko",
  },
];

function HomeHero() {
  const { t } = useTranslation();

  return (
    <section id="start" className="relative overflow-hidden pt-24 pb-14 sm:pt-32 sm:pb-20">
      <div className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute top-0 left-1/2 h-[600px] w-[820px] -translate-x-1/2 rounded-full bg-gradient-to-b from-blue-50 via-purple-50/40 to-transparent opacity-60 blur-3xl" />
      </div>

      <SectionContainer>
        <div className="grid items-center gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14">
          <div className="min-w-0">
            <div className="inline-flex items-center rounded-full border border-blue-200/60 bg-white/80 px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-blue-600 backdrop-blur-sm">
              {t.lp_hero_badge}
            </div>

            <h1 className="mt-6 text-[2rem] font-bold leading-[1.15] tracking-tight text-gray-900 sm:text-5xl sm:leading-[1.08]">
              {t.home_hero_headline}
            </h1>

            <p className="mt-5 text-base leading-relaxed text-gray-500 sm:text-lg">{t.home_hero_sub}</p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <a
                href="#foto-pin"
                className="inline-flex min-h-[52px] items-center justify-center rounded-xl bg-gray-900 px-7 py-4 text-base font-semibold text-white shadow-lg shadow-gray-900/10 transition-all hover:bg-gray-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-900"
              >
                {t.home_hero_cta_primary}
              </a>
              <a
                href="#beispiele"
                className="inline-flex min-h-[52px] items-center justify-center rounded-xl border border-gray-200 bg-white px-7 py-4 text-base font-semibold text-gray-700 shadow-sm transition-all hover:border-gray-300 hover:bg-gray-50"
              >
                {t.home_hero_cta_secondary}
              </a>
            </div>

            <p className="mt-5 text-sm text-gray-400">{t.home_hero_note}</p>
          </div>

          {/* Ein echter Pin als Blickfang — Beispiel-Ergebnis, keine Attrappe */}
          <figure className="mx-auto w-full max-w-[240px] sm:max-w-[280px] lg:max-w-[330px]">
            <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xl shadow-gray-900/5">
              <img
                src="/design-bilder-neu/editorial-kerze-1000x1500.png"
                alt={t.home_hero_pin_alt}
                width={1000}
                height={1500}
                className="block h-auto w-full"
              />
            </div>
            <figcaption className="mt-3 text-center text-xs text-gray-400">
              {t.home_hero_pin_caption}
            </figcaption>
          </figure>
        </div>
      </SectionContainer>
    </section>
  );
}

// ── HAUPTVORTEIL: 1-Klick-Paket und Trend-Sniper (Owner 2026-12-01) ────────────
// Die zwei Wege, die Growimo von einem Textgenerator unterscheiden, stehen
// direkt unter dem Hero: ein Eingang -> ein komplettes Paket, und der Anlass,
// der als Nächstes läuft. Keine erfundenen Zahlen, kein Social Proof.
function AdvantageSection() {
  const { t } = useTranslation();

  const paketPoints = [t.home_adv_paket_point1, t.home_adv_paket_point2, t.home_adv_paket_point3];
  const trendPoints = [t.home_adv_trend_point1, t.home_adv_trend_point2, t.home_adv_trend_point3];

  return (
    <section id="hauptvorteil" className="pb-14 sm:pb-20">
      <SectionContainer>
        <div className="mx-auto max-w-2xl text-center">
          <SectionHeading>{t.home_adv_headline}</SectionHeading>
          <p className="mt-4 text-base text-gray-500 sm:text-lg">{t.home_adv_sub}</p>
        </div>

        <div className="mt-10 grid gap-5 sm:mt-12 lg:grid-cols-2">
          {/* 1-Klick-Paket — der Hauptweg */}
          <div className="flex flex-col rounded-3xl border border-blue-200 bg-gradient-to-br from-blue-50 via-white to-purple-50 p-6 shadow-lg shadow-blue-900/5 sm:p-8">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-purple-600 text-2xl shadow-sm">
              📦
            </div>
            <h3 className="mt-4 text-xl font-extrabold tracking-tight text-gray-900 sm:text-2xl">
              {t.home_adv_paket_title}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-gray-600 sm:text-base">
              {t.home_adv_paket_desc}
            </p>
            <ul className="mt-5 flex-1 space-y-2.5">
              {paketPoints.map((point) => (
                <li key={point} className="flex items-start gap-2.5">
                  <CheckIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-500" />
                  <span className="text-sm leading-relaxed text-gray-700">{point}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs font-medium text-gray-500">{t.home_adv_paket_note}</p>
            <a
              href="/app/paket"
              className="mt-5 inline-flex min-h-[48px] items-center justify-center rounded-xl bg-gray-900 px-6 py-3 text-sm font-semibold text-white shadow-md transition-colors hover:bg-gray-800"
            >
              {t.home_adv_paket_cta}
            </a>
          </div>

          {/* Trend-Sniper — der Anlass, der als Nächstes läuft */}
          <div className="flex flex-col rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-white p-6 shadow-lg shadow-emerald-900/5 sm:p-8">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-500 text-2xl shadow-sm">
              📈
            </div>
            <h3 className="mt-4 text-xl font-extrabold tracking-tight text-gray-900 sm:text-2xl">
              {t.home_adv_trend_title}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-gray-600 sm:text-base">
              {t.home_adv_trend_desc}
            </p>
            <ul className="mt-5 flex-1 space-y-2.5">
              {trendPoints.map((point) => (
                <li key={point} className="flex items-start gap-2.5">
                  <CheckIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-500" />
                  <span className="text-sm leading-relaxed text-gray-700">{point}</span>
                </li>
              ))}
            </ul>
            <a
              href="/app"
              className="mt-5 inline-flex min-h-[48px] items-center justify-center rounded-xl border border-emerald-300 bg-white px-6 py-3 text-sm font-semibold text-emerald-900 shadow-sm transition-colors hover:bg-emerald-50"
            >
              {t.home_adv_trend_cta}
            </a>
          </div>
        </div>
      </SectionContainer>
    </section>
  );
}

function GallerySection() {
  const { t } = useTranslation();

  return (
    <section id="beispiele" className="bg-gray-50 py-16 sm:py-24">
      <SectionContainer>
        <div className="mx-auto max-w-2xl text-center">
          <SectionHeading>{t.home_gallery_headline}</SectionHeading>
          <p className="mt-4 text-base text-gray-500 sm:text-lg">{t.home_gallery_sub}</p>
        </div>

        <div className="mt-8 grid grid-cols-2 gap-3 sm:mt-12 sm:gap-5 lg:grid-cols-3">
          {BEISPIEL_PINS.map((pin) => (
            <figure
              key={pin.src}
              className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm sm:rounded-2xl"
            >
              <img
                src={pin.src}
                alt={`${t[pin.design]} · ${t[pin.produkt]}`}
                width={1000}
                height={1500}
                loading="lazy"
                className="block aspect-[2/3] w-full shrink-0 object-cover"
              />
              <figcaption className="flex flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2.5 py-2 sm:px-3.5 sm:py-3">
                <span className="text-xs font-bold text-gray-900 sm:text-sm">
                  {t[pin.design]}
                  <span className="font-normal text-gray-400"> · {t[pin.produkt]}</span>
                </span>
              </figcaption>
            </figure>
          ))}
        </div>
      </SectionContainer>
    </section>
  );
}

// Drei Werkzeug-Karten für den Einzelweg. Keine Statusmarken mehr (Owner
// 2026-12-01) — der Drei-Stufen-Statusblock ist von der Startseite entfernt.
const TOOL_CARDS: { channel: FeatureChannel; icon: string; tile: string }[] = [
  { channel: "pinterest", icon: "📌", tile: "from-rose-500 to-red-500" },
  { channel: "etsy", icon: "🛍️", tile: "from-amber-500 to-orange-500" },
  { channel: "tiktok", icon: "🎬", tile: "from-emerald-500 to-teal-500" },
];

const TOOL_TITLE_KEY = {
  pinterest: "home_tool_pinterest_title",
  etsy: "home_tool_etsy_title",
  tiktok: "home_tool_tiktok_title",
} as const;

const TOOL_DESC_KEY = {
  pinterest: "home_tool_pinterest_desc",
  etsy: "home_tool_etsy_desc",
  tiktok: "home_tool_tiktok_desc",
} as const;

function ToolsSection() {
  const { t } = useTranslation();

  const tools = TOOL_CARDS.map((card) => ({
    ...card,
    title: t[TOOL_TITLE_KEY[card.channel]],
    desc: t[TOOL_DESC_KEY[card.channel]],
    features: featuresOfChannel(card.channel),
  }));

  return (
    <section id="werkzeuge" className="py-16 sm:py-24">
      <SectionContainer>
        <div className="mx-auto max-w-2xl text-center">
          <SectionHeading>{t.home_tools_headline}</SectionHeading>
          <p className="mt-4 text-base text-gray-500 sm:text-lg">{t.home_tools_sub}</p>
        </div>

        <div className="mt-10 grid gap-5 sm:mt-12 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((tool) => (
            <div
              key={tool.title}
              className="flex min-w-0 flex-col rounded-2xl border border-gray-200 bg-white p-5 shadow-sm transition-all hover:border-blue-200 hover:shadow-md sm:p-6"
            >
              <div
                className={`flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br text-2xl shadow-sm ${tool.tile}`}
              >
                {tool.icon}
              </div>
              <h3 className="mt-4 text-lg font-bold text-gray-900">{tool.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-gray-500">{tool.desc}</p>
              <ul className="mt-4 flex-1 space-y-2">
                {tool.features.map((feature) => (
                  <li
                    key={feature.id}
                    className="flex items-start gap-2 rounded-xl bg-gray-50 px-3 py-2.5"
                  >
                    <CheckIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-500" />
                    <span className="min-w-0 text-sm leading-snug text-gray-700">
                      {t[feature.titleKey]}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </SectionContainer>
    </section>
  );
}

// ── LANDING PAGE ────────────────────────────────────────────────────────────────

export default function LandingPage() {
  return (
    <div className="min-h-dvh overflow-x-hidden bg-white bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] bg-[length:24px_24px]">
      <NavBar />
      <HomeHero />
      {/* Owner-Auftrag 2026-12-03: Foto-zu-Pin direkt unter dem Hero. */}
      <FotoPinBox />
      <VertrauensBox />
      <AdvantageSection />
      <GallerySection />
      <ToolsSection />
      <FinalCtaSection />
      <Footer />
    </div>
  );
}
