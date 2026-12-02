// MINIMAL REGRESSION REPRO — both production-broken flows, 1 AI call each.
// Usage: bun --env-file=.env run scripts/repro-regression.ts
import { generateContent } from '../src/ai/generate';
import { generateTikTok, type TikTokIdeaResult } from '../src/ai/tiktok';

async function main() {
  console.log('=== FLOW A: Neue Strategie → generateContent (pinterest_pin) ===');
  try {
    const r = await generateContent({
      contentType: 'pinterest_pin',
      productIdea: 'Handgemachte Keramiktasse mit Duftkerze, 29 Euro, nachhaltiger Ton',
    });
    console.log('OK — title:', r.title.slice(0, 80));
    console.log('OK — body length:', r.body.length);
    console.log('OK — score:', r.score ? r.score.total : 'null');
  } catch (e) {
    console.error('FLOW A ERROR:', e);
    if (e instanceof Error && e.stack) console.error(e.stack.split('\n').slice(0, 8).join('\n'));
  }

  console.log('\n=== FLOW B: TikTok todayIdea → generateTikTok ===');
  try {
    const r = (await generateTikTok(
      { mode: 'todayIdea', biz: 'Handgemachte Keramiktassen mit Duftkerzen', goal: 'Verkäufe' },
      'de',
    )) as TikTokIdeaResult;
    console.log('OK — idea:', r.idea.slice(0, 100));
    console.log('OK — hook:', r.hook.slice(0, 100));
    console.log('OK — scenes:', r.scenes.length, 'hashtags:', r.hashtags.length);
  } catch (e) {
    console.error('FLOW B ERROR:', e);
    if (e instanceof Error && e.stack) console.error(e.stack.split('\n').slice(0, 8).join('\n'));
  }
}
main();