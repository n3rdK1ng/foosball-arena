import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import type { MatchJob, MatchReport } from "./series.ts";

interface Task {
  job: MatchJob;
  resolve: (report: MatchReport) => void;
  reject: (error: Error) => void;
}

/** Plays matches on several CPU cores at once. */
export class MatchPool {
  private readonly queue: Task[] = [];
  private readonly running = new Map<Worker, Task>();
  private readonly idle: Worker[] = [];
  private readonly workers: Worker[];

  constructor(size = Math.max(1, availableParallelism() - 2)) {
    this.workers = Array.from({ length: size }, () => this.startWorker());
    this.idle.push(...this.workers);
  }

  private startWorker(): Worker {
    const worker = new Worker(new URL("./worker.ts", import.meta.url));
    worker.unref();
    worker.on("message", ({ report, error }: { report?: MatchReport; error?: string }) => {
      const task = this.running.get(worker);
      this.running.delete(worker);
      this.idle.push(worker);
      if (report) task?.resolve(report);
      else task?.reject(new Error(error));
      this.next();
    });
    worker.on("error", (error: Error) => {
      const task = this.running.get(worker);
      this.running.delete(worker);
      this.workers.splice(this.workers.indexOf(worker), 1);
      const replacement = this.startWorker();
      this.workers.push(replacement);
      this.idle.push(replacement);
      task?.reject(error);
      this.next();
    });
    return worker;
  }

  private next(): void {
    while (this.queue.length && this.idle.length) {
      const worker = this.idle.pop()!;
      const task = this.queue.shift()!;
      this.running.set(worker, task);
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
    await Promise.all(this.workers.map((worker) => worker.terminate()));
  }
}
