import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { CARRY_ON, MAX_ATTEMPTS, parseLines, runAgent, tooLate } from "./process.ts";
import { noUsage, type Session, type Step, type Transcript } from "./rewrite.ts";

const OPENCODE = resolve(import.meta.dirname, "../../node_modules/.bin/opencode");

const settings = ({ command, args, env }: Session["practice"]) => ({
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
  mcp: { arena: { type: "local", command: [command, ...args], environment: env, enabled: true, timeout: 120_000 } },
});

/** Holds a session in OpenCode, picking it up again if the model stalls or its provider fails. */
export async function runOpenCode(session: Session): Promise<Transcript> {
  const config = join(session.home, ".config/opencode");
  await mkdir(config, { recursive: true });
  await writeFile(join(config, "opencode.json"), JSON.stringify(settings(session.practice)));

  const { PATH, OPENCODE_API_KEY } = process.env;
  let output = "";
  for (let attempt = 1; ; attempt++) {
    const id = parseLines<Event>(output).find(({ sessionID }) => sessionID)?.sessionID;
    const result = await runAgent({
      command: OPENCODE,
      args: [
        "run",
        ...["--model", session.model],
        ...["--format", "json"],
        ...(session.variant ? ["--variant", session.variant] : []),
        ...(id ? ["--session", id] : []),
        id ? CARRY_ON : session.prompt,
      ],
      cwd: session.workspace,
      env: {
        PATH,
        HOME: session.home,
        TERM: "dumb",
        OPENCODE_DISABLE_CLAUDE_CODE: "1",
        OPENCODE_DISABLE_AUTOUPDATE: "1",
        ...(OPENCODE_API_KEY && { OPENCODE_API_KEY }),
      },
      deadline: session.deadline,
      stallMs: session.stallMs,
    });
    output += result.output;
    const error = findError(result.output) ?? result.error;
    if (!error) return { steps: parseSteps(output) };
    if (attempt === MAX_ATTEMPTS || tooLate(session.deadline)) return { steps: parseSteps(output), error };
    console.log(`  ${session.model}: ${error}. Resuming.`);
  }
}

type Event = { type: string; timestamp: number; sessionID?: string; part?: Record<string, any>; error?: any };
function findError(output: string): string | undefined {
  const event = parseLines<Event>(output).find(({ type }) => type === "error");
  return event && String(event.error?.data?.message ?? event.error?.name ?? "unknown error").slice(0, 300);
}

export function parseSteps(output: string): Step[] {
  const steps: Step[] = [];
  let step: Step | undefined;
  for (const { type, timestamp, part = {} } of parseLines<Event>(output)) {
    if (type === "step_start") {
      step = {
        start: timestamp,
        end: timestamp,
        text: "",
        usage: noUsage(),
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
