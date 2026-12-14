import { randomBytes } from "node:crypto";
import { totalUsage, type Rewrite, type Usage } from "./opencode.ts";

// Sends traces as plain OpenTelemetry JSON, so no SDK is needed. Tracing must
// never stop a league: problems are reported once and otherwise ignored.

type Attributes = Record<string, string | number | boolean | string[] | undefined>;
interface Span {
  id: string;
  parent?: string;
  name: string;
  start: number;
  end: number;
  attributes: Attributes;
  error?: string;
}

const id = (bytes: number): string => randomBytes(bytes).toString("hex");
const nanos = (ms: number): string => `${BigInt(Math.round(ms)) * 1_000_000n}`;
const clip = (text: string, length = 20_000): string =>
  text.length > length ? `${text.slice(0, length)}… (${text.length - length} more characters)` : text;

const toValue = (value: string | number | boolean | string[]): object => {
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toValue) } };
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number") return { doubleValue: value };
  return { stringValue: value };
};
const toAttributes = (attributes: Attributes): object[] =>
  Object.entries(attributes).flatMap(([key, value]) => (value === undefined ? [] : [{ key, value: toValue(value) }]));

const usageAttributes = (usage: Usage): Attributes => ({
  "langfuse.observation.usage_details": JSON.stringify({
    input: usage.input,
    output: usage.output,
    output_reasoning: usage.reasoning,
    input_cache_read: usage.cacheRead,
    input_cache_creation: usage.cacheWrite,
  }),
  "langfuse.observation.cost_details": JSON.stringify({ total: usage.cost }),
});

export interface RewriteContext {
  league: string;
  round: number;
  player: string;
  model: string;
}

export class Langfuse {
  private warned = false;
  private readonly url: string;
  private readonly auth: string;

  /** Tracing is off unless all three LANGFUSE_ variables are set. */
  static fromEnv(env = process.env): Langfuse | undefined {
    const { LANGFUSE_BASE_URL: url, LANGFUSE_PUBLIC_KEY: key, LANGFUSE_SECRET_KEY: secret } = env;
    return url && key && secret ? new Langfuse(url, key, secret) : undefined;
  }

  constructor(url: string, publicKey: string, secretKey: string) {
    this.url = url.replace(/\/$/, "");
    this.auth = `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString("base64")}`;
  }

  private async post(path: string, body: unknown): Promise<boolean> {
    try {
      const response = await fetch(`${this.url}${path}`, {
        method: "POST",
        headers: {
          authorization: this.auth,
          "content-type": "application/json",
          "x-langfuse-ingestion-version": "4",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      if (response.ok) return true;
      throw new Error(`HTTP ${response.status} ${(await response.text()).slice(0, 200)}`);
    } catch (error) {
      if (!this.warned) console.warn(`Langfuse: ${path} failed, carrying on without it. ${error}`);
      this.warned = true;
      return false;
    }
  }

  /** Returns the trace's ID, so scores can be added once the bot has been judged. */
  async traceRewrite(rewrite: Rewrite, { league, round, player, model }: RewriteContext): Promise<string> {
    const traceId = id(16);
    const root = id(8);
    const shared: Attributes = {
      "langfuse.trace.name": "rewrite bot",
      "langfuse.session.id": league,
      "langfuse.trace.tags": [player, `round ${round}`],
      "langfuse.trace.metadata.round": String(round),
      "langfuse.trace.metadata.player": player,
      "langfuse.environment": "arena",
    };
    const spans: Span[] = [
      {
        id: root,
        name: "rewrite bot",
        start: rewrite.start,
        end: rewrite.end,
        attributes: {
          "langfuse.observation.type": "agent",
          "langfuse.observation.input": clip(rewrite.prompt),
          "langfuse.observation.output": clip(rewrite.bot),
          "langfuse.observation.metadata.practice": JSON.stringify(rewrite.practice),
        },
        ...(rewrite.error && { error: rewrite.error }),
      },
    ];
    rewrite.steps.forEach((step, i) => {
      const parent = id(8);
      spans.push({
        id: parent,
        parent: root,
        name: `step ${i + 1}`,
        start: step.start,
        end: step.end,
        attributes: {
          "langfuse.observation.type": "generation",
          "langfuse.observation.model.name": model,
          "langfuse.observation.output": clip(
            [step.text, ...step.tools.map((tool) => `→ ${tool.name}`)].filter(Boolean).join("\n"),
          ),
          ...usageAttributes(step.usage),
        },
      });
      for (const tool of step.tools) {
        spans.push({
          id: id(8),
          parent,
          name: tool.name,
          start: tool.start,
          end: tool.end,
          attributes: {
            "langfuse.observation.type": "tool",
            "langfuse.observation.input": clip(JSON.stringify(tool.input) ?? ""),
            "langfuse.observation.output": clip(tool.output),
          },
          ...(tool.failed && { error: clip(tool.output, 500) }),
        });
      }
    });
    await this.post("/api/public/otel/v1/traces", {
      resourceSpans: [
        {
          resource: { attributes: toAttributes({ "service.name": "foosball-arena" }) },
          scopeSpans: [
            {
              scope: { name: "foosball-arena" },
              spans: spans.map((span) => ({
                traceId,
                spanId: span.id,
                ...(span.parent && { parentSpanId: span.parent }),
                name: span.name,
                kind: 1,
                startTimeUnixNano: nanos(span.start),
                endTimeUnixNano: nanos(span.end),
                attributes: toAttributes({
                  ...shared,
                  ...span.attributes,
                  ...(span.error && {
                    "langfuse.observation.level": "ERROR",
                    "langfuse.observation.status_message": span.error,
                  }),
                }),
                status: span.error ? { code: 2, message: span.error } : { code: 1 },
              })),
            },
          ],
        },
      ],
    });
    return traceId;
  }

  async score(traceId: string, scores: Record<string, number | boolean>): Promise<void> {
    for (const [name, value] of Object.entries(scores)) {
      const dataType = typeof value === "boolean" ? "BOOLEAN" : "NUMERIC";
      await this.post("/api/public/scores", { traceId, name, value: Number(value), dataType, environment: "arena" });
    }
  }
}

export const describeUsage = (rewrite: Rewrite): string => {
  const { input, output, reasoning, cacheRead, cost } = totalUsage(rewrite.steps);
  const k = (n: number) => `${Math.round(n / 1000)}k`;
  return `${rewrite.steps.length} steps, ${k(input + cacheRead)} in, ${k(output + reasoning)} out, $${cost.toFixed(3)}`;
};
