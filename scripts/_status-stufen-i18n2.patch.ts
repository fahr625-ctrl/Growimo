// Patch-Skript 2: neue i18n-Keys für den Drei-Stufen-Status (DE/EN).
import { readFileSync, writeFileSync } from "node:fs";

const root = "/home/team/shared/site/src/i18n";

const deBlock = `  // ── Funktionsstatus in drei Stufen (Owner 2026-11-24) ──────────────────────
  // Wortlaut der drei Stufen — zugleich Spaltenüberschrift im Statusblock.
  home_stage_live: 'Live',
  home_stage_preview: 'In der Vorschau fertig',
  home_stage_dev: 'In Entwicklung',

  // Titel je Funktion (Datenliste in src/lib/feature-status.ts).
  home_feat_pin_texts: 'Pinterest-Texte: SEO-Titel, Beschreibung, Keywords',
  home_feat_pin_campaign: 'Pin-Bilder über die Kampagne aus deinem eigenen Foto',
  home_feat_pin_image_text: 'Pin-Bild direkt aus dem Text („Pin-Bild erstellen")',
  home_feat_pin_designs: 'Fünf neue Pin-Designs: Editorial, Atelier, Galerie, Signal, Kontrast',
  home_feat_pin_api: 'Pinterest-API: Veröffentlichen und Einplanen',
  home_feat_etsy_texts: 'Etsy-Texte: Titel, Beschreibung, bis zu 13 gültige Tags',
  home_feat_etsy_mockups: 'Etsy-Mockups: Poster im Rahmen und Tasse',
  home_feat_tiktok_script: 'TikTok-Skript: Hook, Szenen, Sprechtext, genau 5 Hashtags',
  home_feat_tiktok_lengths: 'TikTok-Skript in wählbaren Längen 10/15/30/60 s',
  home_feat_tiktok_video: 'Video-Erstellung',
  home_feat_bild_studio: 'Bild-Studio: KI-Bilder aus einer Beschreibung',

`;

const enBlock = `  // ── Feature status in three stages (owner 2026-11-24) ──────────────────────
  home_stage_live: 'Live',
  home_stage_preview: 'Ready in preview',
  home_stage_dev: 'In development',

  home_feat_pin_texts: 'Pinterest copy: SEO title, description, keywords',
  home_feat_pin_campaign: 'Pin images via the campaign from your own photo',
  home_feat_pin_image_text: 'Pin image straight from the text (“Pin-Bild erstellen”)',
  home_feat_pin_designs: 'Five new pin designs: Editorial, Atelier, Galerie, Signal, Kontrast',
  home_feat_pin_api: 'Pinterest API: publishing and scheduling',
  home_feat_etsy_texts: 'Etsy copy: title, description, up to 13 valid tags',
  home_feat_etsy_mockups: 'Etsy mockups: framed poster and mug',
  home_feat_tiktok_script: 'TikTok script: hook, scenes, spoken lines, exactly 5 hashtags',
  home_feat_tiktok_lengths: 'TikTok script in selectable lengths 10/15/30/60 s',
  home_feat_tiktok_video: 'Video creation',
  home_feat_bild_studio: 'Image studio: AI images from a description',

`;

const jobs: [string, string, string][] = [
  ["de.ts", "  // ── Phase 2: Kampagne (Gerüst, 2026-11-15) ─────────────────────────────────", deBlock],
  ["en.ts", "  // ── Phase 2: campaign scaffold (2026-11-15) ────────────────────────────────", enBlock],
];

for (const [file, marker, block] of jobs) {
  const path = `${root}/${file}`;
  const text = readFileSync(path, "utf8");
  if (text.includes("home_stage_live:")) {
    console.log(`skip ${file} (already present)`);
    continue;
  }
  if (!text.includes(marker)) {
    console.error(`MARKER missing in ${file}`);
    process.exitCode = 1;
    continue;
  }
  writeFileSync(path, text.replace(marker, block + marker));
  console.log(`ok ${file}`);
}
