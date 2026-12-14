import { afterAll, expect, test } from "vitest";
import { MatchPool } from "../src/arena/pool.ts";
import { readBot } from "../src/arena/read-bot.ts";
import { seriesJobs, summarise } from "../src/arena/series.ts";

const pool = new MatchPool({ size: 2 });
afterAll(() => pool.close());

test("a series is scored from the first bot's side", () => {
  const scores: [number, number][] = [[3, 1], [2, 4], [0, 0], [5, 2], [2, 2]];
  expect(summarise(scores.map((score) => ({ score })))).toEqual({
    played: 5,
    wins: 2,
    draws: 2,
    losses: 1,
    goalsFor: 11,
    goalsAgainst: 10,
    // A goalless draw earns nothing, a draw with goals a third of a point.
    points: expect.closeTo((2 + 1 / 3) / 5),
    pointsAgainst: expect.closeTo((1 + 1 / 3) / 5),
  });
});

test("the regular beats the statue on both sides of the table", async () => {
  const [regular, statue] = await Promise.all([readBot("bots/regular.js"), readBot("bots/statue.js")]);
  const result = summarise(await pool.playAll(seriesJobs(regular, statue, [1, 2, 3, 4])));
  expect(result.played).toBe(8);
  expect(result.points).toBeGreaterThan(0.7);
}, 30_000);

test("a bot that will not load rejects its match without breaking the pool", async () => {
  const statue = await readBot("bots/statue.js");
  await expect(pool.play({ home: "nonsense(", away: statue, seed: 1 })).rejects.toThrow();
  await expect(pool.play({ home: statue, away: statue, seed: 1, seconds: 1 })).resolves.toMatchObject({ seconds: 1 });
});

test("a match that hangs is stopped and the pool keeps working", async () => {
  const strict = new MatchPool({ size: 1, timeoutMs: 1500 });
  const statue = await readBot("bots/statue.js");
  // Each decision stays within its work budget but is slow, so only the clock can stop it.
  const slow = "const a = new Uint32Array(4e6); function decide() { a.fill(1); a.sort(); return []; }";
  await expect(strict.play({ home: slow, away: statue, seed: 1 })).rejects.toThrow("match stopped");
  await expect(strict.play({ home: statue, away: statue, seed: 1, seconds: 1 })).resolves.toBeDefined();
  await strict.close();
}, 20_000);
