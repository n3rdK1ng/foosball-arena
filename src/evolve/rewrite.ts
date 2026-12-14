import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runClaude } from "./claude.ts";
import { GUIDE } from "./guide.ts";
import { runOpenCode } from "./opencode.ts";
import type { PracticeConfig } from "./practice-server.ts";

const PRACTICE_SERVER = resolve(import.meta.dirname, "practice-server.ts");

export interface Usage {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}
export const noUsage = (): Usage => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });

export interface ToolCall {
  name: string;
  input: unknown;
  output: string;
  failed: boolean;
  start: number;
  end: number;
}
/** One request to the model. */
export interface Step {
  start: number;
  end: number;
  text: string;
  usage: Usage;
  tools: ToolCall[];
}
export interface Rewrite {
  bot: string;
  notes: string;
  prompt: string;
  steps: Step[];
  practice: { opponent: string; points: number }[];
  start: number;
  end: number;
  error?: string;
}

export interface RewriteRequest {
  /** "claude/<model>" runs in Claude Code, anything else is an OpenCode model. */
  model: string;
  /** Reasoning effort, for models that support it. */
  variant?: string;
  /** A folder for the coding agent's own state, kept between rounds. */
  home: string;
  prompt: string;
  bot: string;
  notes: string;
  report: string;
  inspiration?: string;
  /** Source code of each sparring partner. */
  partners: Record<string, string>;
  practiceCalls: number;
  practiceSeeds: number[];
  timeoutMs: number;
  /** How long a model may go quiet before its session is resumed. */
  stallMs: number;
}

/** What a runner needs to hold one session in the workspace. */
export interface Session {
  model: string;
  variant?: string;
  home: string;
  workspace: string;
  prompt: string;
  /** Starts the practice tool. */
  practice: { command: string; args: string[]; env: Record<string, string> };
  stallMs: number;
  deadline: number;
}
export interface Transcript {
  steps: Step[];
  error?: string;
}

const readOr = (path: string, fallback: string): Promise<string> => readFile(path, "utf8").catch(() => fallback);

/** Has a model rewrite its bot in a locked-down session. */
export async function rewriteBot(request: RewriteRequest): Promise<Rewrite> {
  // Outside the repository, so a model cannot read the arena or its rival's bots.
  const base = await mkdtemp(join(tmpdir(), "foosball-"));
  const workspace = join(base, "workspace");
  const partners = join(base, "partners");
  const start = Date.now();
  try {
    await Promise.all([workspace, partners, request.home].map((dir) => mkdir(dir, { recursive: true })));
    await git(workspace);
    const files: Record<string, string> = {
      "bot.js": request.bot,
      "notes.md": request.notes,
      "REPORT.md": request.report,
      "AGENTS.md": GUIDE,
      ...(request.inspiration && { "inspiration.js": request.inspiration }),
    };
    await Promise.all(Object.entries(files).map(([name, text]) => writeFile(join(workspace, name), text)));
    const opponents: Record<string, string> = {};
    for (const [name, source] of Object.entries(request.partners)) {
      opponents[name] = join(partners, `${name}.js`);
      await writeFile(opponents[name], source);
    }
    const log = join(base, "practice.jsonl");
    const config: PracticeConfig = {
      bot: join(workspace, "bot.js"),
      opponents,
      calls: request.practiceCalls,
      seeds: request.practiceSeeds,
      log,
    };
    const run = request.model.startsWith("claude/") ? runClaude : runOpenCode;
    const { steps, error } = await run({
      model: request.model,
      ...(request.variant && { variant: request.variant }),
      home: request.home,
      workspace,
      prompt: request.prompt,
      practice: { command: process.execPath, args: [PRACTICE_SERVER], env: { PRACTICE_CONFIG: JSON.stringify(config) } },
      stallMs: request.stallMs,
      deadline: start + request.timeoutMs,
    });
    const practice = (await readOr(log, "")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
    return {
      bot: await readOr(join(workspace, "bot.js"), request.bot),
      notes: (await readOr(join(workspace, "notes.md"), request.notes)).slice(0, 20_000),
      prompt: request.prompt,
      steps,
      practice,
      start,
      end: Date.now(),
      ...(error && { error }),
    };
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

// Its own repository, so a coding agent treats the workspace as the whole project.
const git = (cwd: string): Promise<void> =>
  new Promise((done, fail) => {
    spawn("git", ["init", "-q"], { cwd, stdio: "ignore" })
      .on("error", fail)
      .on("exit", () => done());
  });

export const totalUsage = (steps: readonly Step[]): Usage =>
  steps.reduce((total, { usage }) => {
    for (const key of Object.keys(total) as (keyof Usage)[]) total[key] += usage[key];
    return total;
  }, noUsage());
