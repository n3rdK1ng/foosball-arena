// Plays a league match again, in the same sandbox and physics as the league
// itself. Everything is seeded, so it comes out the same to the last bounce.
import { SandboxedBot } from "../../src/arena/sandbox.ts";
import { encodeFrame, startMatch, type MatchEvent } from "../../src/sim/match.ts";
import { CONTROL_HZ, FRAME_STRIDE } from "../../src/sim/table.ts";
import { initPhysics } from "../../src/sim/world.ts";

export interface Job {
  home: string;
  away: string;
  seed: number;
}
type WithoutTrace<T> = T extends { trace: unknown } ? Omit<T, "trace"> : T;
export type PublicEvent = WithoutTrace<MatchEvent>;
export interface Chunk {
  frames: Int16Array;
  /** Every event so far: a shot's result is only known later. */
  events: PublicEvent[];
  done: boolean;
}

const CHUNK_TICKS = CONTROL_HZ * 2;

onmessage = async ({ data: { home, away, seed } }: MessageEvent<Job>) => {
  const [a, b] = await Promise.all([SandboxedBot.create(home, seed), SandboxedBot.create(away, seed), initPhysics()]);
  const match = startMatch([a, b], { seed });
  while (!match.finished) {
    const frames = new Int16Array(CHUNK_TICKS * FRAME_STRIDE);
    let ticks = 0;
    for (; ticks < CHUNK_TICKS && !match.finished; ticks++) {
      match.advance();
      frames.set(encodeFrame(match.world), ticks * FRAME_STRIDE);
    }
    const chunk: Chunk = {
      frames: frames.slice(0, ticks * FRAME_STRIDE),
      events: match.events.map((event) => ("trace" in event ? { ...event, trace: undefined } : event)),
      done: match.finished,
    };
    postMessage(chunk, { transfer: [chunk.frames.buffer] });
  }
  match.end();
  a.dispose();
  b.dispose();
};
