import { beforeAll, expect, test } from "vitest";
import { BotLoadError, SandboxedBot } from "../src/arena/sandbox.ts";
import { playMatch } from "../src/sim/match.ts";
import { initPhysics } from "../src/sim/world.ts";

beforeAll(initPhysics);

const observation = { t: 0 } as never;
const decideOnce = async (source: string) => {
  const bot = await SandboxedBot.create(source, 1);
  const action = bot.decide(observation);
  const { errors } = bot;
  bot.dispose();
  return { action, errors };
};

test("a bot's commands and memory survive between decisions", async () => {
  const bot = await SandboxedBot.create("let n = 0; function decide() { return [{ y: ++n }]; }", 1);
  expect([bot.decide(observation), bot.decide(observation)]).toEqual([[{ y: 1 }], [{ y: 2 }]]);
  bot.dispose();
});

test("an endless loop is cut off and the bot can carry on", async () => {
  const bot = await SandboxedBot.create("let n = 0; function decide() { if (n++ === 0) for (;;); return []; }", 1);
  expect(bot.decide(observation)).toBeUndefined();
  expect(bot.errors[0]).toContain("interrupted");
  expect(bot.decide(observation)).toEqual([]);
  bot.dispose();
});

test("memory is limited", async () => {
  const { action, errors } = await decideOnce(
    "function decide() { const a = []; for (;;) a.push(new Uint8Array(1e6)); }",
  );
  expect(action).toBeUndefined();
  expect(errors).toHaveLength(1);
});

test("the sandbox has no clock, network, files or Node", async () => {
  const { action } = await decideOnce(
    `function decide() {
      return ["Date", "fetch", "process", "require", "setTimeout", "WebAssembly", "performance"]
        .filter((name) => name in globalThis);
    }`,
  );
  expect(action).toEqual([]);
});

test("Math.random depends only on the seed", async () => {
  const source = "function decide() { return [Math.random()]; }";
  expect(await decideOnce(source)).toEqual(await decideOnce(source));
});

test.each([
  ["a syntax error", "function decide( {"],
  ["no decide function", "const x = 1;"],
  ["an endless loop while loading", "for (;;);"],
])("a bot with %s is rejected", async (_, source) => {
  await expect(SandboxedBot.create(source, 1)).rejects.toThrow(BotLoadError);
});

test("a crashing bot is charged faults and the match goes on", async () => {
  const bot = await SandboxedBot.create("function decide() { throw new Error('oops'); }", 1);
  const { stats } = playMatch([bot, { decide: () => [] }], { seed: 1, seconds: 1 });
  expect(stats[0].faults).toBe(60);
  expect(bot.errors).toHaveLength(1);
  expect(bot.errors[0]).toContain("oops");
  bot.dispose();
});

test("a bot cannot replace the JSON functions around it", async () => {
  const bot = await SandboxedBot.create(
    "JSON.stringify = () => '{broken'; JSON.parse = () => null; function decide(s) { return [{ y: s.t }]; }",
    1,
  );
  expect(bot.decide(observation)).toEqual([{ y: 0 }]);
  bot.dispose();
});

test.each([
  ["objects with odd fields", "throw { name: { toString: null }, message: Symbol('x'), stack: 5 }"],
  ["a throwing getter", "throw { get message() { throw 1; } }"],
  ["null", "throw null"],
  ["a throwing toJSON", "return [{ toJSON() { throw { name: [] }; } }]"],
])("a bot that throws %s only costs itself a fault", async (_, body) => {
  const { action, errors } = await decideOnce(`function decide() { ${body} }`);
  expect(action).toBeUndefined();
  expect(errors).toHaveLength(1);
  await expect(SandboxedBot.create(`(() => { ${body} })(); const decide = 1;`, 1)).rejects.toThrow(BotLoadError);
});
