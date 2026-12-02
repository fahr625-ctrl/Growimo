import { readFileSync, writeFileSync } from 'fs';

const DE_ADD = `  // ── EIN optionales Produktbild im Etsy-Generator (2026-11-25) ──────────────
  // Genau eine freiwillige Schaltfläche unter dem fertigen Listing. Einheiten
  // und Dauer stehen vor dem Klick; jede Meldung sagt, was wirklich passiert ist.
  etsy_mockup_bild_title: 'Ein Produktbild (optional)',
  etsy_mockup_bild_intro:
    'Freiwillig: Aus Ihrer Produktidee entsteht ein Produktbild im Etsy-Format 1:1. Ohne dieses Bild ist Ihr Listing fertig.',
  etsy_mockup_bild_hinweis:
    'Das Bild ist eine KI-Szene — kein Foto Ihres Produkts. Aussehen, Material und Details können abweichen.',
  etsy_mockup_bild_dauer: 'Dauer: ca. 1–2 Minuten für ein Bild.',
  etsy_mockup_bild_cta: 'Mockup erstellen',
  etsy_mockup_bild_laeuft: 'Bild entsteht …',
  etsy_mockup_bild_wartet: 'Anfrage läuft — das Modell zeichnet, das fertige Bild folgt.',
  etsy_mockup_bild_zwischenbild:
    'Zwischenbild vom Modell — das fertige Bild folgt in wenigen Sekunden.',
  etsy_mockup_bild_no_listing:
    'Erst das Etsy-Listing erstellen — das Bild gehört zum fertigen Listing.',
  etsy_mockup_bild_fehler: 'Bild nicht erzeugt:',
  etsy_mockup_bild_busy:
    'Es läuft gerade schon ein Bild für dieses Konto. Bitte kurz warten und dann erneut versuchen — es wurde nichts zusätzlich gestartet.',
  etsy_mockup_bild_zeitlimit:
    'Zeitlimit erreicht — das Bild ist nicht angekommen. Prüfen Sie Ihr Kontingent, bevor Sie es erneut starten: ein serverseitig fertig gewordenes Bild wird berechnet.',
  etsy_mockup_bild_gespeichert: 'Bild fertig — dauerhaft gespeichert und herunterladbar.',
  etsy_mockup_bild_nicht_gespeichert:
    'Bild fertig — dauerhaft speichern ging nicht. Laden Sie es jetzt herunter; es bleibt nur in dieser Ansicht.',

`;

const EN_ADD = `  // ── ONE optional product image in the Etsy generator (2026-11-25) ──────────
  // Exactly one voluntary button below the finished listing. Units and duration
  // are shown before the click; every message says what really happened.
  etsy_mockup_bild_title: 'One product image (optional)',
  etsy_mockup_bild_intro:
    'Optional: one product image in the Etsy 1:1 format, created from your product idea. Your listing is finished without it.',
  etsy_mockup_bild_hinweis:
    'The image is an AI scene — not a photo of your product. Appearance, material and details may differ.',
  etsy_mockup_bild_dauer: 'Duration: about 1–2 minutes for one image.',
  etsy_mockup_bild_cta: 'Create mockup',
  etsy_mockup_bild_laeuft: 'Image is being created …',
  etsy_mockup_bild_wartet: 'Request running — the model is drawing, the finished image follows.',
  etsy_mockup_bild_zwischenbild:
    'Intermediate image from the model — the finished image follows in a few seconds.',
  etsy_mockup_bild_no_listing:
    'Create the Etsy listing first — the image belongs to the finished listing.',
  etsy_mockup_bild_fehler: 'Image not created:',
  etsy_mockup_bild_busy:
    'An image is already running for this account. Please wait a moment and try again — nothing extra was started.',
  etsy_mockup_bild_zeitlimit:
    'Time limit reached — the image did not arrive. Check your quota before starting again: an image that finished on the server is still charged.',
  etsy_mockup_bild_gespeichert: 'Image done — stored permanently and ready to download.',
  etsy_mockup_bild_nicht_gespeichert:
    'Image done — permanent storage did not work. Download it now; it only stays in this view.',

`;

function patch(file: string, marker: string, addition: string) {
  const src = readFileSync(file, 'utf8');
  if (src.includes('etsy_mockup_bild_title')) {
    console.log('already patched:', file);
    return;
  }
  const idx = src.lastIndexOf(marker);
  if (idx < 0) throw new Error('marker not found in ' + file);
  const out = src.slice(0, idx) + addition + src.slice(idx);
  writeFileSync(file, out);
  console.log('patched:', file);
}

patch('src/i18n/de.ts', "  etsy_bilder_szene_werkstatt: 'Werkstatt',\n\n} as const;", DE_ADD);
patch('src/i18n/en.ts', "  etsy_bilder_szene_werkstatt: 'Workshop',\n\n}", EN_ADD);
