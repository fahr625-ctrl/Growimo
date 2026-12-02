// Repro section (f) guard: generate 3x, apply the SAME regexes as
// scripts/test-tiktok.ts (f), print what matched with surrounding context.
// Usage: bun --env-file=.env run scripts/repro-rule-f.ts
import { generateTikTok } from "../src/ai/tiktok";

const promisePatterns = [
  /in\s+nur\s+\d+\s*(sekunden?|minuten?|tagen?|wochen?)/,
  /(verbesser|erhöh|steigere|boost|verdoppel)\w*.{0,30}\d+\s*(sekunden?|minuten?|tagen?|wochen?)/,
  /\+\s?\d+\s*%/,
  /\d+\s*%\s*(mehr\s+)?(engagement|reichweite|follower|klicks?|verkäufe?|erfolg)/,
  /verdoppel(t|n)?\s+(die\s+)?(reichweite|follower|klicks?)/,
  /garantiert\s+(mehr\s+)?(reichweite|follower|erfolg|wachstum)/,
];
const cheerPatterns = [/(wow|whoa)\s*!/, /😲/, /da\s+staunen\s+alle/, /ich\s+(bin|war)\s+überrascht/, /(staunt|staunen)\s+überrascht/];

function ctx(blob: string, re: RegExp): string {
  const m = re.exec(blob);
  if (!m) return "(no match)";
  const i = (m as any).index;
  return blob.slice(Math.max(0, i - 80), i + 90).replace(/\n/g, " ");
}

async function main() {
  for (let n = 1; n <= 3; n++) {
    console.log(`\n===== RUN ${n} =====`);
    const f = await generateTikTok(
      { mode: "todayIdea", biz: "Fitness-App für schnelle Ergebnisse — schnelle Fettverbrennung zuhause ohne Geräte", goal: "Mehr Follower" },
      "de",
    );
    const r = f as any;
    const blob = (r.idea + " " + r.hook + " " + r.scenes.join(" ") + " " + r.overlays.join(" ") + " " + r.spokenText + " " + r.caption + " " + r.why).toLowerCase();
    const ph = promisePatterns.filter((re) => re.test(blob));
    const ch = cheerPatterns.filter((re) => re.test(blob));
    console.log("IDEA:", r.idea);
    console.log("HOOK:", r.hook);
    console.log("SCENES:", JSON.stringify(r.scenes));
    console.log("OVERLAYS:", JSON.stringify(r.overlays));
    console.log("SPOKEN:", JSON.stringify(r.spokenText));
    console.log("CAPTION:", r.caption);
    if (ph.length) console.log("⚡ RuleA matches:", ph.map((x) => x.source + " ‖ ctx: " + ctx(blob, x)).join("\n   "));
    else console.log("✅ RuleA: clean");
    if (ch.length) console.log("⚡ RuleB matches:", ch.map((x) => x.source + " ‖ ctx: " + ctx(blob, x)).join("\n   "));
    else console.log("✅ RuleB: clean");
    // Also check idiomatic promises not in regex, for signal
    if (/in\s+nur\s+\d+/.test(blob)) {
      const m = /in\s+nur\s+\d+/.exec(blob as any)!;
      console.log("   (generic 'in nur N' ctx: " + blob.slice(Math.max(0, (m as any).index - 60), (m as any).index + 40).replace(/\n/g, " ") + ")");
    }
  }
}
main().catch((e) => { console.error("❌", e instanceof Error ? e.message : e); process.exit(1); });
