import { spawn } from "node:child_process";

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

export interface Attempt {
  output: string;
  error?: string;
}
export interface Command {
  command: string;
  args: string[];
  cwd: string;
  /** The whole environment: nothing is passed on from this process. */
  env: Record<string, string | undefined>;
  deadline: number;
  stallMs: number;
  onData?: (chunk: string) => void;
}

const minutes = (ms: number): string => `${Math.round(ms / 60_000)} minutes`;

/** Runs a coding agent and collects what it prints, stopping it if it stalls or runs out of time. */
export function runAgent({ command, args, cwd, env, deadline, stallMs, onData }: Command): Promise<Attempt> {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    if (child.pid) active.add(child.pid);
    let output = "";
    let errors = "";
    let stopped: string | undefined;
    const stop = (reason: string) => {
      stopped = reason;
      // The whole process group, so the practice server goes too.
      if (child.pid) killGroup(child.pid);
    };
    const limit = setTimeout(() => stop("out of time"), deadline - Date.now());
    const stall = setTimeout(() => stop(`no progress for ${minutes(stallMs)}`), stallMs);
    const finish = (error?: string) => {
      clearTimeout(limit);
      clearTimeout(stall);
      if (child.pid) active.delete(child.pid);
      done({ output, ...(error && { error }) });
    };
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk;
      onData?.(String(chunk));
      stall.refresh();
    });
    child.stderr.on("data", (chunk: Buffer) => (errors = (errors + chunk).slice(-2000)));
    child.on("error", (error) => finish(error.message));
    child.on("close", (code) => {
      finish(stopped ?? (code === 0 ? undefined : `${command.split("/").at(-1)} exited with code ${code}: ${errors.trim().slice(-300)}`));
    });
  });
}

export const MAX_ATTEMPTS = 3;
export const CARRY_ON = "You were interrupted. Carry on where you left off and finish the round.";
/** Too little time left to be worth another try. */
export const tooLate = (deadline: number): boolean => Date.now() > deadline - 60_000;

export const parseLines = <T>(output: string): T[] =>
  output.split("\n").flatMap((line) => {
    try {
      return [JSON.parse(line) as T];
    } catch {
      return [];
    }
  });
