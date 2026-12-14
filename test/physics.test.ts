// Checks the table against what the real one does. Units: dm, so 10 = 1 m/s.
import { beforeAll, expect, test } from "vitest";
import { BALL_RADIUS, PHYSICS_HZ, RODS } from "../src/sim/table.ts";
import { initPhysics, TableWorld } from "../src/sim/world.ts";

beforeAll(initPhysics);

/** A table with every figure lifted out of the way, except one rod at the given angle. */
function table(rod?: number, angle = 0): TableWorld {
  const world = new TableWorld();
  world.rods.forEach((state, i) => (state.targetAngle = i === rod ? angle : 1.57));
  world.placeBall(0.35, 3, 0, 0);
  run(world, 0.25);
  return world;
}
function run(world: TableWorld, seconds: number, each: () => void = () => {}): void {
  for (let i = 0; i < seconds * PHYSICS_HZ; i++) {
    world.step();
    each();
  }
}

test("a rolling ball hardly slows down on glass", () => {
  const world = table();
  world.placeBall(-5, 0, 10, 0);
  run(world, 1);
  expect(world.ball.vx).toBeGreaterThan(9);
  expect(world.ball.vx).toBeLessThan(10);
});

test("a bank shot comes back slower and stays low", () => {
  const world = table();
  world.placeBall(0.35, 0, 0, 25);
  let height = 0;
  run(world, 0.25, () => (height = Math.max(height, world.ball.y)));
  expect(-world.ball.vz).toBeGreaterThan(12);
  expect(-world.ball.vz).toBeLessThan(18);
  expect(height - BALL_RADIUS).toBeLessThan(0.3);
});

test("a dead ball rolls out of the corner", () => {
  const world = table();
  world.placeBall(5.3, 2.9, 0, 0);
  run(world, 3);
  expect(Math.hypot(6 - Math.abs(world.ball.x), 3.55 - Math.abs(world.ball.z))).toBeGreaterThan(1.2);
});

test("a full swing shoots at 5 to 8 m/s", () => {
  const rod = 5;
  const world = table(rod, -1.2);
  world.placeBall(RODS[rod]!.x + 0.05, 0, 0, 0);
  world.rods[rod]!.targetAngle = 1.4;
  let speed = 0;
  run(world, 0.1, () => (speed = Math.max(speed, world.ball.vx)));
  expect(speed).toBeGreaterThan(50);
  expect(speed).toBeLessThan(80);
});

test("a goalie kills a hard shot, and the rod gives way", () => {
  const rod = 7;
  const world = table(rod);
  world.placeBall(RODS[rod]!.x - 2, 0, 70, 0);
  let turned = 0;
  run(world, 0.12, () => (turned = Math.max(turned, world.rods[rod]!.angle)));
  expect(Math.abs(world.ball.vx)).toBeLessThan(15);
  expect(turned).toBeGreaterThan(0.02);
  expect(world.scoredBy()).toBeUndefined();
});
