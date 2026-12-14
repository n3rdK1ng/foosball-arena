import { beforeAll, expect, test } from "vitest";
import { playMatch, type Controller } from "../src/sim/match.ts";
import type { Observation } from "../src/sim/observe.ts";
import { initPhysics, TableWorld } from "../src/sim/world.ts";

beforeAll(initPhysics);

const still: Controller = { decide: () => [] };
const chaser: Controller = {
  decide: ({ ball, me }: Observation) =>
    me.map((rod) => ({ y: ball.y, angle: Math.abs(ball.x - rod.x) < 7 ? 1.1 : -0.6 })),
};

test("the same seed replays exactly, a different seed does not", () => {
  const play = (seed: number) => playMatch([chaser, chaser], { seed, seconds: 20, record: true });
  const [a, b, c] = [play(3), play(3), play(4)];
  expect(a).toEqual(b);
  expect(a.frames!.data).not.toEqual(c.frames!.data);
});

test.each([
  [0, 1],
  [1, -1],
] as const)("a ball in the far goal scores for team %i", (team, direction) => {
  const world = new TableWorld();
  // Lift every figure clear so nothing blocks the shot.
  for (const rod of world.rods) rod.targetAngle = 1.5;
  for (let i = 0; i < 100; i++) world.step();
  world.placeBall(direction * 5.6, 0, direction * 30, 0);
  let scorer: number | undefined;
  for (let i = 0; i < 60 && scorer === undefined; i++) {
    world.step();
    scorer = world.scoredBy();
  }
  world.free();
  expect(scorer).toBe(team);
});

test("however hard the rods flail, the ball is always somewhere sensible", () => {
  let n = 0;
  const flail: Controller = {
    decide: () => [0, 1, 2, 3].map((i) => ({ y: 30 * Math.sin(n++ * 0.37 + i), angle: 1.9 * Math.sin(n * 0.21 + i) })),
  };
  const { frames } = playMatch([flail, flail], { seed: 1, seconds: 60, goalLimit: 1000, record: true });
  const { data, stride } = frames!;
  for (let i = 0; i < data.length; i += stride) {
    expect(Math.abs(data[i]!)).toBeLessThan(8000);
    expect(data[i + 1]).toBeGreaterThan(0);
    expect(Math.abs(data[i + 2]!)).toBeLessThan(4000);
  }
});

test("both teams see themselves attacking towards +x", () => {
  const seen: Observation[][] = [[], []];
  const watch = (i: number): Controller => ({ decide: (o) => void seen[i]!.push(o) });
  playMatch([watch(0), watch(1)], { seed: 5, seconds: 1 });
  const [a, b] = [seen[0]!.at(-1)!, seen[1]!.at(-1)!];
  expect(a.me.map((rod) => rod.x)).toEqual([-52.5, -37.5, -7.5, 22.5]);
  expect(b.me.map((rod) => rod.x)).toEqual([-52.5, -37.5, -7.5, 22.5]);
  expect(b.ball.x).toBeCloseTo(-a.ball.x);
  expect(b.ball.vy).toBeCloseTo(-a.ball.vy);
});

test("bots see the ball 100 ms late", () => {
  const seen: Observation[] = [];
  const { frames } = playMatch([{ decide: (o) => void seen.push(o) }, still], { seed: 5, seconds: 1, record: true });
  // Frame n is recorded after decision n, so decision 30 sees what frame 23 recorded.
  expect(seen[30]!.ball.x).toBeCloseTo(frames!.data[23 * frames!.stride]! / 100, 1);
});

test("a ball nobody plays is served again", () => {
  const { events, stats } = playMatch([still, still], { seed: 2, seconds: 40 });
  const restarts = events.filter((e) => e.type === "restart");
  expect(restarts.length).toBeGreaterThan(2);
  expect(restarts.some(({ holder }) => holder !== null)).toBe(true);
  expect(stats[0].faults).toBe(0);
});
