// An MCP server OpenCode starts for each rewrite. It lets a model try out its
// bot without giving it a shell.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { appendFile, readFile } from "node:fs/promises";
import { z } from "zod";
import { MatchPool } from "../arena/pool.ts";
import { readBot } from "../arena/read-bot.ts";
import { seriesJobs, summarise } from "../arena/series.ts";
import type { Team } from "../sim/table.ts";
import { describeMatches } from "./report.ts";

export interface PracticeConfig {
  bot: string;
  /** Name → path of each sparring partner. */
  opponents: Record<string, string>;
  calls: number;
  seeds: number[];
  log: string;
}

const config = JSON.parse(process.env["PRACTICE_CONFIG"] ?? "null") as PracticeConfig;
const names = Object.keys(config.opponents) as [string, ...string[]];
const pool = new MatchPool({ size: 4 });
const server = new McpServer({ name: "arena", version: "1.0.0" });
// A resumed session starts a new server, so earlier calls are counted from the log.
let used = (await readFile(config.log, "utf8").catch(() => "")).split("\n").filter(Boolean).length;

server.registerTool(
  "practice",
  {
    description: `Play bot.js against a sparring partner: ${config.seeds.length * 2} matches, half on each side. Returns scores, errors and key goals.`,
    inputSchema: { opponent: z.enum(names) },
  },
  async ({ opponent }) => {
    const reply = (text: string) => ({ content: [{ type: "text" as const, text }] });
    if (used >= config.calls) return reply("No practice calls left this round. Finish bot.js and update notes.md.");
    used++;
    const left = `Practice calls left: ${config.calls - used}`;
    try {
      const [bot, partner] = await Promise.all([readBot(config.bot), readBot(config.opponents[opponent]!)]);
      const reports = await pool.playAll(seriesJobs(bot, partner, config.seeds));
      const result = summarise(reports);
      await appendFile(config.log, `${JSON.stringify({ opponent, ...result })}\n`);
      const matches = reports.map((report, i) => ({ report, team: (i % 2) as Team }));
      const { wins, draws, losses } = result;
      return reply(`${wins} won, ${draws} drawn, ${losses} lost against ${opponent}\n${describeMatches(matches)}\n\n${left}`);
    } catch (error) {
      return reply(`bot.js could not play: ${error instanceof Error ? error.message : error}\n\n${left}`);
    }
  },
);

await server.connect(new StdioServerTransport());
