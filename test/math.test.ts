import { expect, test } from "vitest";
import { approach, createRng, detCos, detSin } from "../src/sim/math.ts";

test("the sine and cosine series match Math over the range rods use", () => {
  for (let a = -1; a <= 1; a += 0.01) {
    expect(detSin(a)).toBeCloseTo(Math.sin(a), 8);
    expect(detCos(a)).toBeCloseTo(Math.cos(a), 8);
  }
});

test("the random generator repeats for a seed and stays in [0, 1)", () => {
  const [a, b] = [createRng(7), createRng(7)];
  for (let i = 0; i < 1000; i++) {
    const value = a();
    expect(value).toBe(b());
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(1);
  }
});

test("approach reaches its target, obeys its limits and barely overshoots", () => {
  const dt = 1 / 240;
  let state = { pos: 0, vel: 0 };
  let furthest = 0;
  for (let i = 0; i < 240; i++) {
    const next = approach(state.pos, state.vel, 1, 15, 150, dt);
    expect(Math.abs(next.vel)).toBeLessThanOrEqual(15);
    // The last step may snap onto the target from up to twice the usual change.
    const limit = next.pos === 1 && next.vel === 0 ? 2 : 1;
    expect(Math.abs(next.vel - state.vel)).toBeLessThanOrEqual(limit * 150 * dt + 1e-9);
    state = next;
    furthest = Math.max(furthest, state.pos);
  }
  expect(state).toEqual({ pos: 1, vel: 0 });
  expect(furthest).toBeLessThan(1.02);
});
