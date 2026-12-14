import { afterAll, expect, test } from "vitest";
import { MatchPool } from "../src/arena/pool.ts";
import { readBot } from "../src/arena/sandbox.ts";
import { seriesJobs, summarise } from "../src/arena/series.ts";

const pool = new MatchPool(2);
afterAll(() => pool.close());

test("a series is scored from the first bot's side", () => {
  const scores: [number, number][] = [[3, 1], [2, 4], [0, 0], [5, 2]];
  expect(summarise(scores.map((score) => ({ score })))).toEqual({
    played: 4,
    wins: 2,
    draws: 1,
    losses: 1,
    goalsFor: 9,
    goalsAgainst: 8,
    points: 0.625,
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
