import { expect, test } from "vitest";
import type { LeagueState } from "../src/evolve/league.ts";
import { assertPublishable, publicLeague } from "../src/evolve/publish.ts";

const here = { home: "/Users/someone", user: "someone" };

test("text that names a person or this computer is not published", () => {
  const refused = ["write to a.person@example.com", "see /Users/someone/dev", "in /private/var/folders/x/bot.js", "ask Someone"];
  for (const text of refused) expect(() => assertPublishable("notes", text, here)).toThrow(/was not published/);
  expect(() => assertPublishable("bot", "/** @param {number} y */ const a = b / c / d;", here)).not.toThrow();
});

test("only listed fields of a league are public", () => {
  const usage = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  const state = {
    id: "x",
    table: "t",
    startedAt: "now",
    players: [{ id: "a", name: "A", model: "secret-model" }, { id: "b", name: "B", model: "secret-model" }],
    bots: [],
    champions: {},
    rounds: [{ number: 1, scores: [], seeds: [], highlight: 0, players: [{ player: "a", problem: "secret-error", usage }] }],
  } as unknown as LeagueState;
  expect(JSON.stringify(publicLeague(state))).not.toContain("secret");
});
