/**
 * Wie fnids.ts, aber mit DISTANZ: die ServerFn-ID steht in der Kompilierung
 * direkt am `createServerFn(...)`-Aufruf, also am nächsten zum Handler-Marker.
 * Ausgabe: je Funktion die 3 nächsten IDs mit Abstand + Kontext-Snippet.
 */
const BUNDLE = '.vercel/output/functions/render.func/index.mjs';
const text = await Bun.file(BUNDLE).text();

const markers: Record<string, string> = {
  improveContentServer: '[server.improveContent]',
  improveByScoreServer: '[server.improveByScore]',
  improveToScoreServer: '[server.improveToScore]',
  autoImproveSectionServer: '[server.autoImproveSection]',
  prioritizeServer: '[server.prioritize]',
};

// Alle ID-Vorkommen mit Position einsammeln
const idPositions: Array<{ id: string; at: number }> = [];
const re = /[0-9a-f]{64}/g;
let m: RegExpExecArray | null;
while ((m = re.exec(text)) !== null) idPositions.push({ id: m[0], at: m.index });

const out: Record<string, unknown> = {};
for (const [name, marker] of Object.entries(markers)) {
  const at = text.indexOf(marker);
  if (at < 0) { out[name] = { error: 'marker not found' }; continue; }
  const nearest = idPositions
    .map((p) => ({ ...p, dist: Math.abs(p.at - at) }))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 3)
    .map((p) => ({
      id: p.id,
      dist: p.dist,
      before: p.at < at,
      snippet: text.slice(Math.max(0, p.at - 60), p.at + 70).replace(/\s+/g, ' '),
    }));
  out[name] = { markerIndex: at, nearest };
}
console.log(JSON.stringify(out, null, 2));
