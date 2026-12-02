// ── Beweis 2026-11-30: ein hängender Modell-Aufruf endet mit Fehler ──────────
// Kein OpenAI-Aufruf, kein Geld, keine DB: der Test zeigt auf einen lokalen
// Server, der die Anfrage annimmt und NIE antwortet — genau der Zustand, in dem
// der Lauf am 30.11. scheinbar stand. Erwartet: die Funktion wirft innerhalb
// des Zeitlimits (statt unbegrenzt zu warten) und macht KEINEN zweiten Aufruf.
import { generateImageStreaming, ImageStreamDeadlineError } from "./src/ai/image-providers/generate";

process.env.OPENAI_API_KEY = "sk-test-nur-lokal";
let hits = 0;
const hang = Bun.serve({
  port: 0,
  fetch() {
    hits += 1;
    return new Promise<Response>(() => {}); // nie beantworten
  },
});
process.env.OPENAI_BASE_URL = `http://127.0.0.1:${hang.port}/v1`;

let pass = 0;
let fail = 0;
const ok = (name: string) => {
  pass += 1;
  console.log(`PASS: ${name}`);
};
const no = (name: string, detail: string) => {
  fail += 1;
  console.log(`FAIL: ${name} — ${detail}`);
};

// A) Zeitlimit greift, kein zweiter Aufruf
{
  const t0 = Date.now();
  try {
    await generateImageStreaming("x", "1:1", undefined, () => {}, { deadlineMs: 1200 });
    no("A1 hängender Aufruf wirft", "Aufruf kam ohne Fehler zurück");
  } catch (err) {
    const ms = Date.now() - t0;
    if (ms < 1100) no("A2 Zeitlimit eingehalten", `zu früh (${ms} ms) — Abbruch kam nicht vom Limit`);
    else if (ms > 6000) no("A2 Zeitlimit eingehalten", `zu spät (${ms} ms)`);
    else ok(`A2 Lauf endet nach ${ms} ms mit Fehler statt zu hängen`);
    const isDeadline =
      err instanceof ImageStreamDeadlineError ||
      /abort|abgebrochen|zeitlimit/i.test(String((err as Error)?.message ?? err)) ||
      (err as Error)?.name === "APIUserAbortError";
    if (isDeadline) ok("A3 Fehler ist als Abbruch/Zeitlimit erkennbar");
    else no("A3 Fehler ist als Abbruch/Zeitlimit erkennbar", String(err).slice(0, 160));
  }
  if (hits === 1) ok("A4 genau EIN Modell-Aufruf (kein bezahlter Rückfall)");
  else no("A4 genau EIN Modell-Aufruf (kein bezahlter Rückfall)", `${hits} Anfragen`);
}

// B) Abbruch durch den Aufrufer (Client weg) endet ebenfalls sofort
{
  const ac = new AbortController();
  const t0 = Date.now();
  setTimeout(() => ac.abort(new Error("Client weg")), 300);
  try {
    await generateImageStreaming("x", "1:1", undefined, () => {}, {
      signal: ac.signal,
      deadlineMs: 60_000,
    });
    no("B1 Aufrufer-Abbruch wirft", "Aufruf kam ohne Fehler zurück");
  } catch {
    const ms = Date.now() - t0;
    if (ms < 2500) ok(`B1 Aufrufer-Abbruch endet nach ${ms} ms`);
    else no("B1 Aufrufer-Abbruch endet sofort", `${ms} ms`);
  }
  if (hits === 2) ok("B2 kein zusätzlicher Rückfall-Aufruf");
  else no("B2 kein zusätzlicher Rückfall-Aufruf", `${hits} Anfragen insgesamt`);
}

hang.stop(true);
console.log(`\n${fail === 0 ? "ALLE GRÜN" : "FEHLER"} — ${pass} grün, ${fail} rot`);
process.exit(fail === 0 ? 0 : 1);
