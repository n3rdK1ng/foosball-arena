import { CONTROL_HZ, FRAME_STRIDE } from "../../src/sim/table.ts";
import type { Chunk, Job, PublicEvent } from "./match-worker.ts";

const MATCH_SECONDS = 90;
export const POSE_LENGTH = FRAME_STRIDE;

/** A match being simulated in the background. It can be watched while it is still growing. */
export class Replay {
  events: PublicEvent[] = [];
  done = false;
  failed: string | undefined;
  private count = 0;
  private readonly frames = new Int16Array(MATCH_SECONDS * CONTROL_HZ * FRAME_STRIDE);
  private readonly worker: Worker;

  constructor(job: Job) {
    this.worker = new Worker(new URL("./match-worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = ({ data }: MessageEvent<Chunk>) => {
      this.frames.set(data.frames, this.count * FRAME_STRIDE);
      this.count += data.frames.length / FRAME_STRIDE;
      this.events = data.events;
      this.done = data.done;
      if (data.done) this.worker.terminate();
    };
    this.worker.onerror = (event) => {
      this.failed = event.message || "The match could not be simulated";
      this.worker.terminate();
    };
    this.worker.postMessage(job);
  }

  /** Seconds simulated so far. */
  get ready(): number {
    return Math.max(0, this.count - 1) / CONTROL_HZ;
  }
  /** The length of the match. Most end on time, some when a side reaches ten goals. */
  get seconds(): number {
    return this.done ? this.ready : MATCH_SECONDS;
  }
  scoreAt(time: number): [number, number] {
    const score: [number, number] = [0, 0];
    for (const event of this.events) if (event.type === "goal" && event.t <= time) score[event.team]++;
    return score;
  }

  /** Writes the table's state at a point in time, blending between frames. */
  pose(time: number, out: Float32Array): boolean {
    if (this.count === 0) return false;
    const at = Math.min(Math.max(time * CONTROL_HZ, 0), this.count - 1);
    const from = Math.floor(at);
    const a = from * FRAME_STRIDE;
    const b = Math.min(from + 1, this.count - 1) * FRAME_STRIDE;
    const { frames } = this;
    // A serve moves the ball across the table in one frame; do not blend that.
    const served = Math.abs(frames[a]! - frames[b]!) + Math.abs(frames[a + 2]! - frames[b + 2]!) > 1000;
    for (let i = 0; i < FRAME_STRIDE; i++) {
      const blend = served && i < 3 ? 0 : at - from;
      out[i] = (frames[a + i]! * (1 - blend) + frames[b + i]! * blend) / 1000;
    }
    return true;
  }
  dispose(): void {
    this.worker.terminate();
  }
}
