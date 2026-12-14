import { expect, test } from "vitest";
import { parseClaude } from "../src/evolve/claude.ts";
import { totalUsage } from "../src/evolve/rewrite.ts";

const line = (event: object) => JSON.stringify(event);
const message = (id: string, content: object[]) =>
  line({ type: "assistant", message: { id, content, usage: { input_tokens: 2, cache_read_input_tokens: 100 } } });

test("a Claude session becomes steps, tool calls and usage", () => {
  const output = [
    line({ type: "system", subtype: "init" }),
    message("m1", [{ type: "text", text: "Reading." }]),
    message("m1", [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "bot.js" } }]),
    line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "code" }] }] } }),
    message("m2", [{ type: "tool_use", id: "t2", name: "Edit", input: {} }]),
    line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: "denied", is_error: true }] } }),
    line({ type: "result", is_error: false, total_cost_usd: 0.5, usage: { output_tokens: 300, output_tokens_details: { thinking_tokens: 100 } } }),
    "not json",
  ].join("\n");
  const { steps, error } = parseClaude(output, [0, 1000, 2000, 3000, 4000, 5000, 6000]);
  expect(error).toBeUndefined();
  expect(steps.map(({ text, tools }) => [text, tools.map(({ name, output, failed }) => [name, output, failed])])).toEqual([
    ["Reading.", [["Read", "code", false]]],
    ["", [["Edit", "denied", true]]],
  ]);
  const usage = totalUsage(steps);
  // A message split over several events is only counted once.
  expect(usage).toMatchObject({ input: 4, cacheRead: 200, reasoning: 100, output: 200 });
  expect(usage.cost).toBeCloseTo(0.5);
});

test("a failed Claude session reports why", () => {
  expect(parseClaude(line({ type: "result", is_error: true, result: "Limit reached" })).error).toBe("Limit reached");
});
