import { readFile } from "node:fs/promises";
import { beforeAll, expect, test, vi } from "vitest";
import { SandboxedBot } from "../src/arena/sandbox.ts";
import { startMatch } from "../src/sim/match.ts";
import { initPhysics } from "../src/sim/world.ts";
import { Human, slowHands } from "../web/src/human.ts";

beforeAll(initPhysics);
vi.setConfig({ testTimeout: 60_000 });

/** Someone who points at the ball a little late and shoots all the time. */
async function playAsPerson(seed: number, hands: number) {
  const bot = await SandboxedBot.create(await readFile("bots/regular.js", "utf8"), seed);
  const human = new Human();
  const match = startMatch([human, slowHands(bot, hands)], { seed });
  const seen: number[] = [];
  for (let tick = 0; !match.finished; tick++) {
    seen.push(match.world.ball.z * 10);
    human.aim = seen[Math.max(0, tick - 7)]!;
    if (tick % 20 === 0) human.press();
    if (tick % 20 === 8) human.release();
    match.advance();
  }
  bot.dispose();
  return match.end();
}

test("the controls do not drag the ball into your own goal", async () => {
  let own = 0;
  for (const seed of [1, 2, 3, 4]) {
    const { events } = await playAsPerson(seed, 0.2);
    own += events.filter((event) => event.type === "goal" && event.team === 1 && event.ownGoal).length;
  }
  expect(own / 4).toBeLessThan(2);
});

test("a bot with slower hands scores less", async () => {
  const goals = async (hands: number) => {
    let sum = 0;
    for (const seed of [1, 2, 3, 4]) sum += (await playAsPerson(seed, hands)).score[1];
    return sum;
  };
  expect(await goals(0.2)).toBeLessThan(await goals(1));
});
