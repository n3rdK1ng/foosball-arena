import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import type { MatchJob, MatchReport } from "./series.ts";

interface Task {
  job: MatchJob;
  resolve: (report: MatchReport) => void;
  reject: (error: Error) => void;
  timer?: NodeJS.Timeout;
}

export interface PoolOptions {
  size?: number;
  /**
   * A match normally takes about a second. The sandbox already stops long loops;
   * this catches bots stuck inside one slow built-in call, which it cannot see.
   */
  timeoutMs?: number;
}

/** Plays matches on several CPU cores at once. */
export class MatchPool {
  private readonly queue: Task[] = [];
  private readonly running = new Map<Worker, Task>();
  private readonly idle: Worker[] = [];
  private readonly workers = new Set<Worker>();
  private readonly timeoutMs: number;

  constructor({ size = Math.max(1, availableParallelism() - 2), timeoutMs = 60_000 }: PoolOptions = {}) {
    this.timeoutMs = timeoutMs;
    for (let i = 0; i < size; i++) this.addWorker();
  }

  private addWorker(): void {
    const worker = new Worker(new URL("./worker.ts", import.meta.url));
    worker.unref();
    this.workers.add(worker);
    this.idle.push(worker);
    worker.on("message", ({ report, error }: { report?: MatchReport; error?: string }) => {
      const task = this.finish(worker);
      if (!this.workers.has(worker)) return;
      this.idle.push(worker);
      if (report) task?.resolve(report);
      else task?.reject(new Error(error));
      this.next();
    });
    worker.on("error", (error: Error) => this.replace(worker, error));
  }

  private finish(worker: Worker): Task | undefined {
    const task = this.running.get(worker);
    clearTimeout(task?.timer);
    this.running.delete(worker);
    return task;
  }

  private replace(worker: Worker, error: Error): void {
    const task = this.finish(worker);
    if (this.workers.delete(worker)) {
      const index = this.idle.indexOf(worker);
      if (index !== -1) this.idle.splice(index, 1);
      this.addWorker();
    }
    void worker.terminate();
    task?.reject(error);
    this.next();
  }

  private next(): void {
    while (this.queue.length && this.idle.length) {
      const worker = this.idle.pop()!;
      const task = this.queue.shift()!;
      this.running.set(worker, task);
      task.timer = setTimeout(
        () => this.replace(worker, new Error(`match stopped after ${this.timeoutMs / 1000} s`)),
        this.timeoutMs,
      );
      worker.ref();
      worker.postMessage(task.job);
    }
    for (const worker of this.idle) worker.unref();
  }

  play(job: MatchJob): Promise<MatchReport> {
    return new Promise((resolve, reject) => {
      this.queue.push({ job, resolve, reject });
      this.next();
    });
  }

  playAll(jobs: readonly MatchJob[]): Promise<MatchReport[]> {
    return Promise.all(jobs.map((job) => this.play(job)));
  }

  async close(): Promise<void> {
    const workers = [...this.workers];
    this.workers.clear();
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}
