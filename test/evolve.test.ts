import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { MatchPool } from "../src/arena/pool.ts";
import { readBot } from "../src/arena/read-bot.ts";
import { seriesJobs } from "../src/arena/series.ts";
import { GUIDE } from "../src/evolve/guide.ts";
import { Langfuse } from "../src/evolve/langfuse.ts";
import { League, styleOf, type Player } from "../src/evolve/league.ts";
import { parseSteps } from "../src/evolve/opencode.ts";
import { totalUsage, type Rewrite } from "../src/evolve/rewrite.ts";
import { describeMatches } from "../src/evolve/report.ts";
import type { Team } from "../src/sim/table.ts";

const pool = new MatchPool({ size: 2 });
afterAll(() => pool.close());

const line = (type: string, timestamp: number, part: object) => JSON.stringify({ type, timestamp, part });
const SESSION = [
  line("step_start", 100, {}),
  line("tool_use", 150, {
    tool: "arena_practice",
    state: { status: "completed", input: { opponent: "regular" }, output: "3 won", time: { start: 110, end: 140 } },
  }),
  line("step_finish", 200, { cost: 0.01, tokens: { input: 10, output: 20, reasoning: 5, cache: { read: 7, write: 1 } } }),
  "not json",
  line("step_start", 210, {}),
  line("text", 220, { text: "Done." }),
  line("step_finish", 230, { cost: 0.02, tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 3, write: 0 } } }),
].join("\n");

const rewrite = (): Rewrite => ({
  bot: "function decide() {}",
  notes: "",
  prompt: "Improve it",
  steps: parseSteps(SESSION),
  practice: [],
  start: 100,
  end: 230,
});

test("OpenCode's events become steps with tools and usage", () => {
  const steps = parseSteps(SESSION);
  expect(steps.map(({ text, tools }) => [text, tools.map(({ name, output }) => [name, output])])).toEqual([
    ["", [["arena_practice", "3 won"]]],
    ["Done.", []],
  ]);
  expect(totalUsage(steps)).toEqual({ input: 11, output: 22, reasoning: 5, cacheRead: 10, cacheWrite: 1, cost: 0.03 });
});

test("the guide is filled in from the real table", () => {
  expect(GUIDE).not.toMatch(/undefined|NaN|\[object/);
  expect(GUIDE).toContain("| attack | 22.5 | -18.5, 0, 18.5 |");
});

test("a report describes the same match from each side", async () => {
  const [regular, rookie] = await Promise.all([readBot("bots/regular.js"), readBot("bots/rookie.js")]);
  const reports = await pool.playAll(seriesJobs(regular, rookie, [1, 2, 3]));
  const side = (i: number) => reports.map((report, n) => ({ report, team: ((n + i) % 2) as Team }));
  const [mine, theirs] = [describeMatches(side(0)), describeMatches(side(1))];
  const scores = (text: string) => /Scores \(you-them\): (.*)/.exec(text)![1]!.split(", ");
  expect(scores(theirs)).toEqual(scores(mine).map((score) => score.split("-").reverse().join("-")));
  expect(mine).toContain("You conceded");
  expect(mine).not.toMatch(/undefined|NaN/);
  expect(styleOf(side(0))).toMatch(/^(patient|balanced|busy), shoots from the (front|back)$/);
}, 20_000);

test("traces are sent to Langfuse as one tree per rewrite", async () => {
  const requests: { path: string; auth: string; body: any }[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push({ path: request.url!, auth: request.headers.authorization!, body: JSON.parse(body) });
    response.end("{}");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const langfuse = new Langfuse(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, "pk", "sk");
  const context = { league: "test", round: 2, player: "deepseek", model: "x/y" };
  const trace = await langfuse.traceRewrite(rewrite(), context);
  await langfuse.score(trace, { fitness: 0.6, promoted: true });
  server.close();

  expect(requests.map(({ path }) => path)).toEqual(["/api/public/otel/v1/traces", "/api/public/scores", "/api/public/scores"]);
  expect(requests[0]!.auth).toBe(`Basic ${btoa("pk:sk")}`);
  const spans = requests[0]!.body.resourceSpans[0].scopeSpans[0].spans;
  expect(spans.map((span: any) => span.name)).toEqual(["rewrite bot", "step 1", "arena_practice", "step 2"]);
  expect(spans[2].parentSpanId).toBe(spans[1].spanId);
  expect(new Set(spans.map((span: any) => span.traceId))).toEqual(new Set([trace]));
  expect(requests[2]!.body).toMatchObject({ traceId: trace, name: "promoted", value: 1, dataType: "BOOLEAN" });
});

test("a Langfuse that is down does not stop the league", async () => {
  const langfuse = new Langfuse("http://127.0.0.1:1", "pk", "sk");
  await expect(
    langfuse.traceRewrite(rewrite(), { league: "test", round: 1, player: "glm", model: "x/y" }),
  ).resolves.toHaveLength(32);
});

test("tracing is off until it is configured", () => {
  expect(Langfuse.fromEnv({ LANGFUSE_BASE_URL: "http://x" })).toBeUndefined();
});

test("a league reopens with the same players and refuses others", async () => {
  const dir = await mkdtemp(join(tmpdir(), "league-test-"));
  const player = (id: string, model = "free"): Player => ({ id, name: id, model });
  const first = await League.open(dir, [player("a"), player("b")], pool);
  expect(first.state.champions).toEqual({ a: ["a-0"], b: ["b-0"] });
  const reopened = await League.open(dir, [player("a", "paid"), player("b")], pool);
  expect(reopened.state.startedAt).toBe(first.state.startedAt);
  expect(reopened.state.players[0].model).toBe("paid");
  await expect(League.open(dir, [player("a"), player("c")], pool)).rejects.toThrow("between a and b");
  await rm(dir, { recursive: true });
});
