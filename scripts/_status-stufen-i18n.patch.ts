// Patch-Skript: Funktionsstatus drei Stufen — i18n DE/EN. Ersetzt exakte Strings.
import { readFileSync, writeFileSync } from "node:fs";

const root = "/home/team/shared/site/src/i18n";

const deReplacements: [string, string][] = [
  [
    "lp_feature_pinterest_status: 'Texte fertig · Pin-Bilder in der Kampagne',",
    "lp_feature_pinterest_status: 'Live · Texte und Pin-Bilder über die Kampagne',",
  ],
  [
    "lp_feature_etsy_status: 'Texte fertig · Mockup in Entwicklung',",
    "lp_feature_etsy_status: 'Live · Texte · Mockup in der Vorschau fertig',",
  ],
  ["lp_feature_tiktok_status: 'Vollständig verfügbar',", "lp_feature_tiktok_status: 'Live · Skript, kein Video',"],
  [
    "'Mockup folgt — bei handgefertigten Produkten verlangt Etsy ohnehin ein echtes Foto.',",
    "'Mockup in der Vorschau fertig — bei handgefertigten Produkten verlangt Etsy ohnehin ein echtes Foto.',",
  ],
  [
    "lp_ex_tt_ready: 'Vollständig verfügbar — Skript, kein Video.',",
    "lp_ex_tt_ready: 'Live — Skript, kein Video.',",
  ],
  ["lp_soon_headline: 'Was noch in Entwicklung ist',", "lp_soon_headline: 'Was noch nicht live ist',"],
  [
    "'Das Mockup zum Etsy-Listing. Ein Mockup ist kein echtes Produktfoto und ersetzt es nicht.',",
    "'Das Etsy-Mockup: in der Vorschau fertig, noch nicht live. Ein Mockup ist kein echtes Produktfoto und ersetzt es nicht.',",
  ],
  [
    "'Wir versprechen hier nichts, was noch nicht funktioniert. Sobald Bild und Mockup fertig sind, steht es hier.',",
    "'Wir versprechen hier nichts, was noch nicht funktioniert. Sobald eine Funktion live ist, steht sie oben unter „Live\".',",
  ],
  [
    "'Noch nicht, es ist in Entwicklung. Bei handgefertigten Produkten verlangt Etsy ein echtes Produktfoto — ein Mockup ist eine Ergänzung, kein Ersatz.',",
    "'Noch nicht live: das Mockup ist in der Vorschau fertig. Bei handgefertigten Produkten verlangt Etsy ein echtes Produktfoto — ein Mockup ist eine Ergänzung, kein Ersatz.',",
  ],
  [
    "'Fertige Inhalte statt Ratschläge — Pin-Bild mit SEO-Text, Etsy-Listing und TikTok-Skript.',",
    "'Fertige Inhalte statt Ratschläge — Pin-Bild aus deinem eigenen Foto mit SEO-Text, Etsy-Listing und TikTok-Skript.',",
  ],
  [
    "'Alle sechs Bilder sind Beispiel-Ergebnisse aus echten Läufen (Demo-Konto). Deine Pins entstehen aus deinem eigenen Produktfoto.',",
    "'Alle sechs Bilder sind Beispiel-Ergebnisse aus echten Läufen (Demo-Konto). Deine Pins entstehen aus deinem eigenen Produktfoto. Die gezeigten Designs sind in der Vorschau fertig, noch nicht live.',",
  ],
  ["home_tool_pinterest_status: 'Pin-Bild in Entwicklung',", "home_tool_pinterest_status: 'Live · Pin-Bilder über die Kampagne',"],
  ["home_tool_etsy_status: 'Mockup in Entwicklung',", "home_tool_etsy_status: 'Live · Texte, Mockups in der Vorschau fertig',"],
  ["home_tool_tiktok_status: 'Skript, kein Video',", "home_tool_tiktok_status: 'Live · Skript, kein Video',"],
  ["home_status_headline: 'Was schon geht — und was nicht',", "home_status_headline: 'Der Stand in drei Stufen',"],
  [
    "'Pin-Bild, Kampagne ohne Foto und Mockups sind in Entwicklung und noch nicht live.',",
    "'Jede Funktion steht in genau einer Stufe: Live, in der Vorschau fertig oder in Entwicklung. Öffentlich verfügbar ist nur, was hier „Live\" heißt.',",
  ],
  [
    "'Pinterest-Texte, Etsy-Texte, TikTok-Skripte und Pin-Bilder aus deinem eigenen Foto (Kampagne).',",
    "'Pinterest-Texte, Etsy-Texte, TikTok-Skripte, Pin-Bilder aus deinem eigenen Foto (Kampagne) und das Bild-Studio.',",
  ],
  [
    "'Pin-Bild direkt aus dem Text, Kampagne ohne eigenes Foto und Etsy-Mockups. Diese Zeile bleibt stehen, bis es so weit ist.',",
    "'Pinterest-API (Veröffentlichen und Einplanen), TikTok-Längen 10/15/30/60 s und Video-Erstellung. Diese Zeile bleibt stehen, bis es so weit ist.',",
  ],
];

const enReplacements: [string, string][] = [
  [
    "lp_feature_pinterest_status: 'Copy ready · pin images in the campaign',",
    "lp_feature_pinterest_status: 'Live · copy and pin images via the campaign',",
  ],
  [
    "lp_feature_etsy_status: 'Copy ready · mockup in development',",
    "lp_feature_etsy_status: 'Live · copy · mockup ready in preview',",
  ],
  ["lp_feature_tiktok_status: 'Fully available',", "lp_feature_tiktok_status: 'Live · script, no video',"],
  [
    "'Pin image: the campaign turns your own photo into five drafts.',",
    "'Pin image: the campaign turns your own photo into five drafts.',",
  ],
  ["lp_ex_tt_ready: 'Fully available — a script, not a video.',", "lp_ex_tt_ready: 'Live — a script, not a video.',"],
  [
    "'Mockup coming — for handmade products Etsy requires a real photo anyway.',",
    "'Mockup ready in preview — for handmade products Etsy requires a real photo anyway.',",
  ],
  [
    "'The mockup for the Etsy listing. A mockup is not a real product photo and does not replace one.',",
    "'The Etsy mockup: ready in preview, not live yet. A mockup is not a real product photo and does not replace one.',",
  ],
  [
    "'We promise nothing here that does not work yet. Once image and mockup are ready, it will say so here.',",
    "'We promise nothing here that does not work yet. Once a feature is live, it appears under “Live” above.',",
  ],
  [
    "'Finished content instead of advice — pin image with SEO copy, Etsy listing and TikTok script.',",
    "'Finished content instead of advice — pin image from your own photo with SEO copy, Etsy listing and TikTok script.',",
  ],
  [
    "'All six images are example results from real runs (demo account). Your pins are built from your own product photo.',",
    "'All six images are example results from real runs (demo account). Your pins are built from your own product photo. The designs shown are ready in preview, not live yet.',",
  ],
  ["lp_soon_headline: 'What is still in development',", "lp_soon_headline: 'What is not live yet',"],
  [
    "'Not yet, it is in development. For handmade products Etsy requires a real product photo — a mockup is an addition, not a replacement.',",
    "'Not live yet: the mockup is ready in preview. For handmade products Etsy requires a real product photo — a mockup is an addition, not a replacement.',",
  ],
  ["home_tool_pinterest_status: 'Pin image in development',", "home_tool_pinterest_status: 'Live · pin images via the campaign',"],
  ["home_tool_etsy_status: 'Mockup in development',", "home_tool_etsy_status: 'Live · copy, mockups ready in preview',"],
  ["home_tool_tiktok_status: 'Script, no video',", "home_tool_tiktok_status: 'Live · script, no video',"],
  ["home_status_headline: 'What already works — and what does not',", "home_status_headline: 'The current state in three stages',"],
  [
    "'Pin image, campaign without a photo and mockups are in development and not live yet.',",
    "'Every feature sits in exactly one stage: live, ready in preview, or in development. Only what is marked “Live” here is publicly available.',",
  ],
  [
    "'Pinterest copy, Etsy copy, TikTok scripts and pin images from your own photo (campaign).',",
    "'Pinterest copy, Etsy copy, TikTok scripts, pin images from your own photo (campaign) and the image studio.',",
  ],
  [
    "'Pin image straight from the text, campaign without your own photo and Etsy mockups. This line stays until they are ready.',",
    "'Pinterest API (publishing and scheduling), TikTok lengths 10/15/30/60 s and video creation. This line stays until they are ready.',",
  ],
];

function apply(file: string, pairs: [string, string][]) {
  const path = `${root}/${file}`;
  let text = readFileSync(path, "utf8");
  const missing: string[] = [];
  for (const [from, to] of pairs) {
    if (from === to) continue;
    if (!text.includes(from)) {
      missing.push(from.slice(0, 70));
      continue;
    }
    text = text.split(from).join(to);
  }
  writeFileSync(path, text);
  if (missing.length) {
    console.error(`MISSING in ${file}:\n- ${missing.join("\n- ")}`);
    process.exitCode = 1;
  } else {
    console.log(`ok ${file}`);
  }
}

apply("de.ts", deReplacements);
apply("en.ts", enReplacements);
