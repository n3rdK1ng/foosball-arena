import { readFile } from "node:fs/promises";
import { DefaultIntrinsics, newQuickJSWASMModule, Scope, type QuickJSContext, type QuickJSHandle, type QuickJSRuntime } from "quickjs-emscripten";
import type { Controller } from "../sim/match.ts";
import { TABLE_FOR_BOTS, type Observation } from "../sim/observe.ts";

// Bots are untrusted, model-written code. They run inside QuickJS compiled to
// WebAssembly, with no access to files, network, clock or Node.
const MEMORY_LIMIT = 32 * 1024 * 1024;
const STACK_LIMIT = 512 * 1024;
// The interrupt handler fires after a fixed amount of work rather than time, so
// the same bot is always cut off at the same point and matches stay repeatable.
const LOAD_BUDGET = 200;
const DECIDE_BUDGET = 20;

const prelude = (seed: number) => `
globalThis.TABLE = Object.freeze(${JSON.stringify(TABLE_FOR_BOTS)});
{
  let a = ${seed >>> 0};
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}`;
// Evaluated before the bot, so the bot cannot swap in its own JSON functions.
const bridge = `
(() => {
  const { parse, stringify } = JSON;
  return (bot) => {
    if (typeof bot !== "function") throw new TypeError("decide is not a function");
    return (input) => stringify(bot(parse(input)));
  };
})()`;

export class BotLoadError extends Error {}

export class SandboxedBot implements Controller {
  /** The first few distinct errors, for the bot's author. */
  readonly errors: string[] = [];
  private work = 0;
  private budget = LOAD_BUDGET;
  private readonly runtime: QuickJSRuntime;
  private readonly context: QuickJSContext;
  private readonly decideHandle: QuickJSHandle;

  static async create(source: string, seed: number): Promise<SandboxedBot> {
    // A separate engine per bot: if one corrupts its engine, its opponent is unaffected.
    const quickjs = await newQuickJSWASMModule();
    return new SandboxedBot(quickjs.newRuntime(), source, seed);
  }

  private constructor(runtime: QuickJSRuntime, source: string, seed: number) {
    this.runtime = runtime;
    runtime.setMemoryLimit(MEMORY_LIMIT);
    runtime.setMaxStackSize(STACK_LIMIT);
    runtime.setInterruptHandler(() => ++this.work > this.budget);
    this.context = runtime.newContext({ intrinsics: { ...DefaultIntrinsics, Date: false } });
    try {
      this.decideHandle = Scope.withScope((scope) => {
        this.evaluate(prelude(seed), "prelude.js").dispose();
        const connect = scope.manage(this.evaluate(bridge, "bridge.js"));
        this.evaluate(source, "bot.js").dispose();
        const bot = scope.manage(this.evaluate("decide", "bot.js"));
        const result = this.context.callFunction(connect, this.context.undefined, bot);
        if (result.error) throw new BotLoadError(this.describe(result.error));
        return result.value;
      });
    } catch (error) {
      this.release();
      throw error instanceof BotLoadError ? error : new BotLoadError(String(error));
    }
    this.budget = DECIDE_BUDGET;
  }

  private evaluate(code: string, name: string): QuickJSHandle {
    const result = this.context.evalCode(code, name);
    if (result.error) throw new BotLoadError(this.describe(result.error));
    return result.value;
  }

  /** Bots can throw anything, including objects whose fields are not text. */
  private describe(error: QuickJSHandle): string {
    let value: unknown;
    try {
      value = error.consume((handle) => this.context.dump(handle));
    } catch {
      return "unreadable error";
    }
    if (typeof value !== "object" || value === null) return String(value).slice(0, 500);
    const text = (field: string): string => {
      const part: unknown = (value as Record<string, unknown>)[field];
      return typeof part === "string" ? part : "";
    };
    return `${text("name") || "Error"}: ${text("message")}\n${text("stack")}`.trim().slice(0, 500);
  }

  decide(observation: Observation): unknown {
    this.work = 0;
    try {
      const input = this.context.newString(JSON.stringify(observation));
      const result = this.context.callFunction(this.decideHandle, this.context.undefined, input);
      input.dispose();
      if (result.error) return this.fail(this.describe(result.error));
      const output = result.value.consume((handle) => this.context.dump(handle) as unknown);
      if (typeof output !== "string") return this.fail("decide() returned nothing");
      const action: unknown = JSON.parse(output);
      return Array.isArray(action) ? action : this.fail("decide() must return an array of four rod commands");
    } catch (error) {
      // Whatever a bot manages to break here, it only costs that bot a fault.
      return this.fail(`unusable reply: ${String(error).slice(0, 200)}`);
    }
  }

  private fail(message: string): undefined {
    if (this.errors.length < 5 && !this.errors.includes(message)) this.errors.push(message);
    return undefined;
  }

  dispose(): void {
    this.decideHandle.dispose();
    this.release();
  }

  private release(): void {
    try {
      this.context.dispose();
      this.runtime.dispose();
    } catch {
      // The engine aborted, for example after running out of memory. Nothing else uses it.
    }
  }
}

export const readBot = (path: string): Promise<string> => readFile(path, "utf8");
