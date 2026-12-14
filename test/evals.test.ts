import { expect, test } from "vitest";
import type { MatchJob, MatchReport } from "../src/arena/series.ts";
import { Evaluator, rate } from "../src/evolve/evals.ts";

test("ratings follow the Elo scale and stay finite for unbeaten bots", () => {
  const ratings = rate([[0, 10, 0], [90, 0, 0], [100, 100, 0]], 0);
  expect(ratings[0]).toBe(1000);
  expect(ratings[1]).toBeGreaterThan(1300);
  expect(ratings[1]).toBeLessThan(1400);
  expect(ratings[2]).toBeGreaterThan(ratings[1]!);
  expect(Number.isFinite(ratings[2])).toBe(true);
});

test("the cross table is right from both sides and known pairs are not replayed", async () => {
  // Each bot's source is its strength: it scores that many goals.
  const stats = { possession: 0.5, touches: 0, shots: 4, shotsOnTarget: 2, saves: 1, faults: 0 };
  let played = 0;
  const pool = {
    playAll: async (jobs: readonly MatchJob[]) =>
      jobs.map(({ home, away, seed }): MatchReport => {
        played++;
        return { seed, score: [Number(home), Number(away)], seconds: 90, stats: [stats, stats], events: [], errors: [[], []] };
      }),
  };
  const evaluator = new Evaluator(pool, [1, 2]);
  const bots = [{ id: "weak", source: "1" }, { id: "strong", source: "3" }];
  const first = await evaluator.rateAll(bots);
  expect(first.bots.map(({ id }) => id)).toEqual(["strong", "weak"]);
  expect(first.results).toEqual([
    [null, { goals: [12, 4], share: 1 }],
    [{ goals: [4, 12], share: 0 }, null],
  ]);
  expect(first.bots[0]!.perMatch).toMatchObject({ goals: 3, conceded: 1, shots: 4 });
  expect(played).toBe(4);
  await evaluator.rateAll([...bots, { id: "middle", source: "2" }]);
  expect(played).toBe(12);
});
