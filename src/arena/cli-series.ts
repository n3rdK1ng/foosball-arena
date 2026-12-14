// Usage: pnpm series bots/regular.js bots/rookie.js [seeds]
import { MatchPool } from "./pool.ts";
import { readBot } from "./read-bot.ts";
import { seriesJobs, summarise } from "./series.ts";

const [a, b, count = "10"] = process.argv.slice(2);
if (!a || !b) {
  console.error("Usage: pnpm series <bot.js> <bot.js> [seeds]");
  process.exit(1);
}
const pool = new MatchPool();
const seeds = Array.from({ length: Number(count) }, (_, i) => i + 1);
const started = performance.now();
const reports = await pool.playAll(seriesJobs(await readBot(a), await readBot(b), seeds));
const { played, wins, draws, losses, goalsFor, goalsAgainst } = summarise(reports);
console.log(`${a} vs ${b}: ${wins} won, ${draws} drawn, ${losses} lost, goals ${goalsFor}-${goalsAgainst}`);

const tally: Record<string, number> = {};
for (const event of reports.flatMap((report) => report.events)) {
  const key = event.type === "goal" ? "goals" : event.type === "shot" ? `shots ${event.result}` : `restarts: ${event.reason}`;
  tally[key] = (tally[key] ?? 0) + 1 / played;
}
for (const [key, perMatch] of Object.entries(tally)) console.log(`  ${perMatch.toFixed(1)} ${key} per match`);
for (const error of new Set(reports.flatMap((report) => report.errors.flat()))) console.log("  bot error:", error);
console.log(`  ${played} matches in ${((performance.now() - started) / 1000).toFixed(1)} s`);
await pool.close();
