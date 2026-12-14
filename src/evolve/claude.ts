import { CARRY_ON, MAX_ATTEMPTS, parseLines, runAgent, tooLate } from "./process.ts";
import { noUsage, type Session, type Step, type Transcript, type Usage } from "./rewrite.ts";

/** Stops a session that runs away. Counted at API prices, also on a subscription. */
const MAX_SESSION_DOLLARS = 4;
const SYSTEM = "You are a programmer working in a small folder. Use only the tools you have. Follow AGENTS.md in the folder.";

/**
 * Holds a session in Claude Code, using whatever login the `claude` command has.
 * Restricted mode removes the shell and the web, keeps the file tools inside the
 * workspace and ignores personal settings, so only the practice tool is added.
 */
export async function runClaude(session: Session): Promise<Transcript> {
  const { PATH, HOME, USER } = process.env;
  const steps: Step[] = [];
  for (let attempt = 1; ; attempt++) {
    const times: number[] = [];
    let tail = "";
    const result = await runAgent({
      command: "claude",
      args: [
        ...["--print", attempt === 1 ? session.prompt : `${CARRY_ON}\n\nThe task was:\n${session.prompt}`],
        ...["--model", session.model.replace("claude/", "")],
        ...(session.variant ? ["--effort", session.variant] : []),
        ...["--system-prompt", SYSTEM],
        "--restricted",
        "--strict-mcp-config",
        ...["--mcp-config", JSON.stringify({ mcpServers: { arena: session.practice } })],
        ...["--tools", "Read,Edit,Write"],
        ...["--allowedTools", "Read,Edit(./bot.js),Edit(./notes.md),mcp__arena__practice"],
        ...["--permission-prompts", "none"],
        "--disable-slash-commands",
        "--no-session-persistence",
        ...["--max-budget-usd", String(MAX_SESSION_DOLLARS)],
        ...["--output-format", "stream-json"],
        "--verbose",
      ],
      cwd: session.workspace,
      env: { PATH, HOME, USER, TERM: "dumb" },
      deadline: session.deadline,
      stallMs: session.stallMs,
      // The events carry no times, so note when each line arrived.
      onData: (chunk) => {
        const lines = (tail + chunk).split("\n");
        tail = lines.pop()!;
        for (const _ of lines) times.push(Date.now());
      },
    });
    const { steps: more, error: reported } = parseClaude(result.output, times);
    steps.push(...more);
    const error = reported ?? result.error;
    if (!error) return { steps };
    if (attempt === MAX_ATTEMPTS || tooLate(session.deadline)) return { steps, error };
    console.log(`  ${session.model}: ${error}. Trying again.`);
  }
}

interface Block {
  type: string;
  id?: string;
  text?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}
interface Event {
  type: string;
  message?: { id?: string; content?: Block[] | string; usage?: Record<string, number> };
  is_error?: boolean;
  result?: string;
  subtype?: string;
  total_cost_usd?: number;
  usage?: Record<string, number> & { output_tokens_details?: { thinking_tokens?: number } };
}

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part: Block) => part.text ?? "").join("\n")
      : "";

export function parseClaude(output: string, times: readonly number[] = []): Transcript {
  const steps: Step[] = [];
  const byMessage = new Map<string, Step>();
  let error: string | undefined;
  const events = parseLines<Event>(output);
  events.forEach((event, i) => {
    const now = times[i] ?? 0;
    const blocks = Array.isArray(event.message?.content) ? event.message.content : [];
    if (event.type === "assistant" && event.message) {
      // One message arrives as several events, one for each part of it.
      const id = event.message.id ?? String(i);
      let step = byMessage.get(id);
      if (!step) {
        const { input_tokens = 0, output_tokens = 0, cache_read_input_tokens = 0, cache_creation_input_tokens = 0 } =
          event.message.usage ?? {};
        step = { start: times[i - 1] ?? now, end: now, text: "", tools: [], usage: noUsage() };
        Object.assign(step.usage, {
          input: input_tokens,
          output: output_tokens,
          cacheRead: cache_read_input_tokens,
          cacheWrite: cache_creation_input_tokens,
        } satisfies Partial<Usage>);
        byMessage.set(id, step);
        steps.push(step);
      }
      step.end = now;
      for (const block of blocks) {
        if (block.type === "text") step.text += block.text ?? "";
        if (block.type === "tool_use") {
          step.tools.push({ name: block.name ?? "unknown", input: block.input, output: block.id ?? "", failed: false, start: now, end: now });
        }
      }
    }
    if (event.type === "user") {
      for (const block of blocks.filter(({ type }) => type === "tool_result")) {
        // Until its result arrives, a tool call's output holds its ID.
        const call = steps.flatMap(({ tools }) => tools).find(({ output }) => output === block.tool_use_id);
        if (call) Object.assign(call, { output: textOf(block.content), failed: block.is_error === true, end: now });
      }
    }
    if (event.type === "result") {
      if (event.is_error) error = (event.result || event.subtype || "unknown error").slice(0, 300);
      settleTotals(steps, event);
    }
  });
  return { steps, ...(error && { error }) };
}

// Output tokens are only final in the closing event, and cost is only given
// there, so both are shared out over the steps by how long each one took.
function settleTotals(steps: readonly Step[], { usage = {}, total_cost_usd = 0 }: Event): void {
  const time = steps.reduce((sum, { start, end }) => sum + (end - start), 0);
  const reasoning = (usage as Event["usage"])?.output_tokens_details?.thinking_tokens ?? 0;
  const output = (usage["output_tokens"] ?? 0) - reasoning;
  for (const step of steps) {
    const share = time > 0 ? (step.end - step.start) / time : 1 / steps.length;
    step.usage.output = Math.round(output * share);
    step.usage.reasoning = Math.round(reasoning * share);
    step.usage.cost = total_cost_usd * share;
  }
}
