// Patch-Skript 3: LandingPage.tsx — Status als Datenliste, dreispaltiger Statusblock.
import { readFileSync, writeFileSync } from "node:fs";

const path = "/home/team/shared/site/src/components/LandingPage.tsx";
let text = readFileSync(path, "utf8");
const problems: string[] = [];

function swap(from: string, to: string, label: string) {
  if (!text.includes(from)) {
    problems.push(label);
    return;
  }
  text = text.replace(from, to);
}

// 1 ── Import der Datenliste ────────────────────────────────────────────────────
swap(
  `import LanguageSwitcher from "~/components/LanguageSwitcher";`,
  `import LanguageSwitcher from "~/components/LanguageSwitcher";
import {
  STAGES,
  STAGE_LABEL_KEY,
  featuresOfChannel,
  featuresOfStage,
  type FeatureChannel,
  type FeatureStage,
} from "~/lib/feature-status";`,
  "import",
);

// 2 ── StageBadge neben StatusBadge ─────────────────────────────────────────────
swap(
  `// ── NAV ─────────────────────────────────────────────────────────────────────────`,
  `// ── Statusmarke: genau eine der drei Stufen ─────────────────────────────────────
// Wortlaut kommt aus den i18n-Keys home_stage_* — dieselbe Quelle wie der
// Statusblock am Seitenende, damit sich nichts widersprechen kann.
function StageBadge({ stage }: { stage: FeatureStage }) {
  const { t } = useTranslation();
  const styles =
    stage === "live"
      ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
      : stage === "preview"
        ? "bg-blue-50 text-blue-700 ring-blue-200"
        : "bg-gray-100 text-gray-600 ring-gray-200";
  return (
    <span
      className={"inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset " + styles}
    >
      {stage === "dev" && <ClockIcon className="h-3 w-3" />}
      {t[STAGE_LABEL_KEY[stage]]}
    </span>
  );
}

// ── NAV ─────────────────────────────────────────────────────────────────────────`,
  "stagebadge",
);

// 3 ── Werkzeug-Karten: Statuszeilen aus der Datenliste ──────────────────────────
swap(
  `function ToolsSection() {
  const { t } = useTranslation();

  const tools = [
    {
      icon: "📌",
      tile: "from-rose-500 to-red-500",
      title: t.home_tool_pinterest_title,
      desc: t.home_tool_pinterest_desc,
      items: [t.home_tool_pinterest_item1, t.home_tool_pinterest_item2, t.home_tool_pinterest_item3],
      status: t.home_tool_pinterest_status,
      tone: "partial" as const,
    },
    {
      icon: "🛍️",
      tile: "from-amber-500 to-orange-500",
      title: t.home_tool_etsy_title,
      desc: t.home_tool_etsy_desc,
      items: [t.home_tool_etsy_item1, t.home_tool_etsy_item2, t.home_tool_etsy_item3],
      status: t.home_tool_etsy_status,
      tone: "partial" as const,
    },
    {
      icon: "🎬",
      tile: "from-emerald-500 to-teal-500",
      title: t.home_tool_tiktok_title,
      desc: t.home_tool_tiktok_desc,
      items: [t.home_tool_tiktok_item1, t.home_tool_tiktok_item2, t.home_tool_tiktok_item3],
      status: t.home_tool_tiktok_status,
      tone: "ready" as const,
    },
  ];`,
  `// Drei Werkzeug-Karten; jede Funktion darin trägt genau eine Statusmarke aus
// der Datenliste (src/lib/feature-status.ts) — kein Fließtext, keine zweite
// Wahrheit in den Übersetzungen.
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
  }));`,
  "toolsdata",
);

swap(
  `              <ul className="mt-4 flex-1 space-y-2">
                {tool.items.map((item) => (
                  <li key={item} className="flex items-start gap-2 text-sm leading-relaxed text-gray-700">
                    <CheckIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-500" />
                    <span className="min-w-0">{item}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-5">
                <StatusBadge tone={tool.tone}>{tool.status}</StatusBadge>
              </div>`,
  `              <ul className="mt-4 flex-1 space-y-2">
                {tool.features.map((feature) => (
                  <li key={feature.id} className="flex flex-col gap-1.5 rounded-xl bg-gray-50 px-3 py-2.5">
                    <span className="min-w-0 text-sm leading-snug text-gray-700">{t[feature.titleKey]}</span>
                    <StageBadge stage={feature.stage} />
                  </li>
                ))}
              </ul>`,
  "toolcard",
);

// 4 ── Statusblock: drei Spalten A/B/C aus der Datenliste ───────────────────────
swap(
  `function HonestStatusSection() {
  const { t } = useTranslation();

  return (
    <section id="status" className="bg-gray-50 py-16 sm:py-24">
      <SectionContainer>
        <div className="mx-auto max-w-3xl rounded-2xl border border-amber-200 bg-amber-50/70 p-5 sm:rounded-3xl sm:p-10">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <ClockIcon className="h-5 w-5" />
            </span>
            <h2 className="text-xl font-extrabold leading-snug text-gray-900 sm:text-2xl">
              {t.home_status_headline}
            </h2>
          </div>

          {/* Pflichtzeile — nicht als Werbeversprechen umformulieren */}
          <p className="mt-5 rounded-xl border border-amber-200/70 bg-white px-4 py-3 text-sm font-semibold leading-relaxed text-gray-900 sm:text-base">
            {t.home_status_required}
          </p>

          <dl className="mt-5 space-y-4">
            <div>
              <dt className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                {t.home_status_live_title}
              </dt>
              <dd className="mt-1 text-sm leading-relaxed text-gray-700">{t.home_status_live_text}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                {t.home_status_dev_title}
              </dt>
              <dd className="mt-1 text-sm leading-relaxed text-gray-700">{t.home_status_dev_text}</dd>
            </div>
          </dl>
        </div>
      </SectionContainer>
    </section>
  );
}`,
  `// Drei Spalten A/B/C — dieselbe Datenliste wie die Werkzeug-Karten.
const STAGE_COLUMN_STYLE: Record<FeatureStage, { box: string; heading: string; dot: string }> = {
  live: { box: "border-emerald-200 bg-emerald-50/60", heading: "text-emerald-800", dot: "bg-emerald-500" },
  preview: { box: "border-blue-200 bg-blue-50/60", heading: "text-blue-800", dot: "bg-blue-500" },
  dev: { box: "border-gray-200 bg-white", heading: "text-gray-600", dot: "bg-gray-400" },
};

function HonestStatusSection() {
  const { t } = useTranslation();

  return (
    <section id="status" className="bg-gray-50 py-16 sm:py-24">
      <SectionContainer>
        <div className="mx-auto max-w-5xl">
          <div className="mx-auto max-w-2xl text-center">
            <SectionHeading>{t.home_status_headline}</SectionHeading>
            {/* Pflichtzeile — nicht als Werbeversprechen umformulieren */}
            <p className="mt-4 text-sm font-semibold leading-relaxed text-gray-700 sm:text-base">
              {t.home_status_required}
            </p>
          </div>

          <div className="mt-8 grid gap-4 sm:mt-10 sm:grid-cols-3 sm:gap-5">
            {STAGES.map((stage) => {
              const style = STAGE_COLUMN_STYLE[stage];
              const entries = featuresOfStage(stage);
              return (
                <div key={stage} className={"rounded-2xl border p-4 sm:p-5 " + style.box}>
                  <div className="flex items-center gap-2">
                    <span className={"h-2 w-2 flex-shrink-0 rounded-full " + style.dot} />
                    <h3 className={"text-[11px] font-bold uppercase tracking-wider " + style.heading}>
                      {t[STAGE_LABEL_KEY[stage]]}
                    </h3>
                  </div>
                  <ul className="mt-4 space-y-3">
                    {entries.map((feature) => (
                      <li key={feature.id}>
                        <p className="text-sm leading-snug text-gray-800">{t[feature.titleKey]}</p>
                        {feature.channel && (
                          <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                            {t[TOOL_TITLE_KEY[feature.channel]]}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      </SectionContainer>
    </section>
  );
}`,
  "statusblock",
);

if (problems.length) {
  console.error("NOT REPLACED: " + problems.join(", "));
  process.exit(1);
}
writeFileSync(path, text);
console.log("ok LandingPage.tsx");
