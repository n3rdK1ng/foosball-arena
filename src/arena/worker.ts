import { parentPort } from "node:worker_threads";
import { playMatch } from "../sim/match.ts";
import { initPhysics } from "../sim/world.ts";
import { SandboxedBot } from "./sandbox.ts";
import type { MatchJob, MatchReport } from "./series.ts";

await initPhysics();

async function run({ home, away, seed, seconds, record }: MatchJob): Promise<MatchReport> {
  // Both bots get the same random stream, so swapping sides changes nothing else.
  const first = await SandboxedBot.create(home, seed);
  try {
    const second = await SandboxedBot.create(away, seed);
    try {
      const result = playMatch([first, second], { seed, ...(seconds && { seconds }), ...(record && { record }) });
      return { ...result, errors: [first.errors, second.errors] };
    } finally {
      second.dispose();
    }
  } finally {
    first.dispose();
  }
}

parentPort!.on("message", async (job: MatchJob) => {
  try {
    parentPort!.postMessage({ report: await run(job) });
  } catch (error) {
    parentPort!.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
});
