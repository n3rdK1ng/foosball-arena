import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GUIDE } from "./guide.ts";
import type { PracticeConfig } from "./practice-server.ts";

const root = resolve(import.meta.dirname, "../..");
const OPENCODE = join(root, "node_modules/.bin/opencode");
const PRACTICE_SERVER = join(root, "src/evolve/practice-server.ts");

export interface Usage {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}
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
  model: string;
  /** Reasoning effort, for models that support it. */
  variant?: string;
  /** A folder for OpenCode's own state, kept between rounds. */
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

const MAX_ATTEMPTS = 3;

const settings = (practice: PracticeConfig) => ({
  $schema: "https://opencode.ai/config.json",
  share: "disabled",
  autoupdate: false,
  // Everything is off except reading this workspace, editing two files and practising.
  permission: {
    "*": "deny",
    read: "allow",
    edit: { "*": "deny", "bot.js": "allow", "notes.md": "allow" },
    external_directory: "deny",
    arena_practice: "allow",
  },
  mcp: {
    arena: {
      type: "local",
      command: [process.execPath, PRACTICE_SERVER],
      environment: { PRACTICE_CONFIG: JSON.stringify(practice) },
      enabled: true,
      timeout: 120_000,
    },
  },
});

const readOr = (path: string, fallback: string): Promise<string> => readFile(path, "utf8").catch(() => fallback);

/** Has a model rewrite its bot in a locked-down OpenCode session. */
export async function rewriteBot(request: RewriteRequest): Promise<Rewrite> {
  // Outside the repository, so a model cannot read the arena or its rival's bots.
  const base = await mkdtemp(join(tmpdir(), "foosball-"));
  const workspace = join(base, "workspace");
  const partners = join(base, "partners");
  const start = Date.now();
  try {
    await Promise.all([workspace, partners].map((dir) => mkdir(dir, { recursive: true })));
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
    const config = join(request.home, ".config/opencode");
    await mkdir(config, { recursive: true });
    await writeFile(
      join(config, "opencode.json"),
      JSON.stringify(
        settings({
          bot: join(workspace, "bot.js"),
          opponents,
          calls: request.practiceCalls,
          seeds: request.practiceSeeds,
          log,
        }),
      ),
    );

    const { output, error } = await converse(request, workspace, start + request.timeoutMs);
    const steps = parseSteps(output);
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

// Its own repository, so OpenCode treats the workspace as the whole project.
const git = (cwd: string): Promise<void> =>
  new Promise((done, fail) => {
    spawn("git", ["init", "-q"], { cwd, stdio: "ignore" })
      .on("error", fail)
      .on("exit", () => done());
  });

// Sessions run in their own process groups, so they must be stopped by hand when
// the league itself is stopped.
const active = new Set<number>();
const killGroup = (pid: number): void => {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // It has already exited.
  }
};
process.on("exit", () => active.forEach(killGroup));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(1));

interface Attempt {
  output: string;
  error?: string;
}

/** Runs the session, picking it up again if the model stalls or its provider fails. */
async function converse(request: RewriteRequest, cwd: string, deadline: number): Promise<Attempt> {
  let output = "";
  for (let attempt = 1; ; attempt++) {
    const session = parseEvents(output).find(({ sessionID }) => sessionID)?.sessionID;
    const result = await runOpenCode(request, cwd, deadline, session);
    output += result.output;
    const error = result.error ?? findError(result.output);
    if (!error) return { output };
    if (attempt === MAX_ATTEMPTS || Date.now() > deadline - 60_000) return { output, error };
    console.log(`  ${request.model}: ${error}. Resuming.`);
  }
}

function runOpenCode(request: RewriteRequest, cwd: string, deadline: number, session?: string): Promise<Attempt> {
  const { PATH, OPENCODE_API_KEY } = process.env;
  return new Promise((done) => {
    const child = spawn(
      OPENCODE,
      [
        "run",
        ...["--model", request.model],
        ...["--format", "json"],
        ...(request.variant ? ["--variant", request.variant] : []),
        ...(session ? ["--session", session] : []),
        session ? "You were interrupted. Carry on where you left off and finish the round." : request.prompt,
      ],
      {
        cwd,
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
        // A clean environment: the model's session gets no personal settings,
        // instruction files or keys other than the one it needs.
        env: {
          PATH,
          HOME: request.home,
          TERM: "dumb",
          OPENCODE_DISABLE_CLAUDE_CODE: "1",
          OPENCODE_DISABLE_AUTOUPDATE: "1",
          ...(OPENCODE_API_KEY && { OPENCODE_API_KEY }),
        },
      },
    );
    if (child.pid) active.add(child.pid);
    let output = "";
    let errors = "";
    let stopped: string | undefined;
    const stop = (reason: string) => {
      stopped = reason;
      // The whole process group, so the practice server goes too.
      if (child.pid) killGroup(child.pid);
    };
    const minutes = (ms: number) => `${Math.round(ms / 60_000)} minutes`;
    const limit = setTimeout(() => stop(`out of time after ${minutes(request.timeoutMs)}`), deadline - Date.now());
    const stall = setTimeout(() => stop(`no progress for ${minutes(request.stallMs)}`), request.stallMs);
    const finish = (error?: string) => {
      clearTimeout(limit);
      clearTimeout(stall);
      if (child.pid) active.delete(child.pid);
      done({ output, ...(error && { error }) });
    };
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk;
      stall.refresh();
    });
    child.stderr.on("data", (chunk: Buffer) => (errors = (errors + chunk).slice(-2000)));
    child.on("error", (error) => finish(error.message));
    child.on("close", (code) => {
      if (stopped) finish(stopped);
      else finish(code === 0 ? undefined : (findError(output) ?? `OpenCode exited with code ${code}: ${errors.trim().slice(-300)}`));
    });
  });
}

type Event = { type: string; timestamp: number; sessionID?: string; part?: Record<string, any>; error?: any };
const parseEvents = (output: string): Event[] =>
  output.split("\n").flatMap((line) => {
    try {
      return [JSON.parse(line) as Event];
    } catch {
      return [];
    }
  });

function findError(output: string): string | undefined {
  const event = parseEvents(output).find(({ type }) => type === "error");
  return event && String(event.error?.data?.message ?? event.error?.name ?? "unknown error").slice(0, 300);
}

export function parseSteps(output: string): Step[] {
  const steps: Step[] = [];
  let step: Step | undefined;
  for (const { type, timestamp, part = {} } of parseEvents(output)) {
    if (type === "step_start") {
      step = {
        start: timestamp,
        end: timestamp,
        text: "",
        usage: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
        tools: [],
      };
      steps.push(step);
    }
    if (!step) continue;
    step.end = timestamp;
    if (type === "text") step.text += part["text"] ?? "";
    if (type === "tool_use") {
      const state = part["state"] ?? {};
      step.tools.push({
        name: part["tool"] ?? "unknown",
        input: state.input,
        output: String(state.output ?? state.error ?? ""),
        failed: state.status === "error",
        start: state.time?.start ?? timestamp,
        end: state.time?.end ?? timestamp,
      });
    }
    if (type === "step_finish") {
      const { input = 0, output: out = 0, reasoning = 0, cache = {} } = part["tokens"] ?? {};
      step.usage = {
        input,
        output: out,
        reasoning,
        cacheRead: cache.read ?? 0,
        cacheWrite: cache.write ?? 0,
        cost: part["cost"] ?? 0,
      };
    }
  }
  return steps;
}

export const totalUsage = (steps: readonly Step[]): Usage =>
  steps.reduce(
    (total, { usage }) => {
      for (const key of Object.keys(total) as (keyof Usage)[]) total[key] += usage[key];
      return total;
    },
    { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, cost: 0 } satisfies Usage,
  );
