import { readFileSync, writeFileSync } from 'fs';

function rep(file: string, pairs: [string, string][]) {
  let src = readFileSync(file, 'utf8');
  for (const [from, to] of pairs) {
    if (!src.includes(from)) throw new Error(`missing in ${file}: ${from}`);
    src = src.split(from).join(to);
  }
  writeFileSync(file, src);
  console.log('patched:', file);
}

rep('src/i18n/de.ts', [
  [
    "  home_tool_pinterest_desc: 'Pin-Bild in 1000 × 1500 px, dazu SEO-Titel, Beschreibung und Keywords.',",
    "  home_tool_pinterest_desc: 'SEO-Texte und Pin-Bilder, optional Kampagnen.',",
  ],
  [
    "  home_tool_etsy_desc: 'Titel, verkaufsorientierte Beschreibung und bis zu 13 gültige Tags.',",
    "  home_tool_etsy_desc: 'Listing aus einer Idee, optional ein Mockup.',",
  ],
  [
    "  home_tool_tiktok_desc: 'Umsetzbares Skript mit Hook, Szenen und Sprechtext.',",
    "  home_tool_tiktok_desc: 'Fertige Videoskripte mit Titel, Beschreibung und Hashtags.',",
  ],
  [
    "  home_feat_etsy_produktbilder: 'Etsy-Produktbilder: fünf KI-Szenen je Listing',",
    "  home_feat_etsy_produktbilder: 'Etsy-Produktbild aus der Produktidee: ein Bild, 1:1 (nicht freigegeben)',",
  ],
]);

rep('src/i18n/en.ts', [
  [
    "  home_tool_pinterest_desc: 'Pin image at 1000 × 1500 px, plus SEO title, description and keywords.',",
    "  home_tool_pinterest_desc: 'SEO texts and pin images, optionally as campaigns.',",
  ],
  [
    "  home_tool_etsy_desc: 'Title, sales-focused description and up to 13 valid tags.',",
    "  home_tool_etsy_desc: 'A listing from one idea, optionally a mockup.',",
  ],
  [
    "  home_tool_tiktok_desc: 'A script you can shoot, with hook, scenes and spoken lines.',",
    "  home_tool_tiktok_desc: 'Finished video scripts with title, description and hashtags.',",
  ],
  [
    "  home_feat_etsy_produktbilder: 'Etsy product images: five AI scenes per listing',",
    "  home_feat_etsy_produktbilder: 'Etsy product image from the product idea: one image, 1:1 (not released)',",
  ],
]);
