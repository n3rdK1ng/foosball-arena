import { createRng } from "./math.ts";
import { applyAction, observe, snapshot, type Observation, type Snapshot } from "./observe.ts";
import {
  CONTROL_HZ,
  FIELD,
  FOOT_REACH,
  REACTION_TICKS,
  RODS,
  SUBSTEPS,
  type Role,
  type Team,
} from "./table.ts";
import { TableWorld } from "./world.ts";

export interface Controller {
  /** Returns four rod commands; anything invalid leaves the rods where they were heading. */
  decide(observation: Observation): unknown;
}

export interface MatchOptions {
  seed: number;
  /** Match length in simulated seconds. */
  seconds?: number;
  /** The match ends early when a team reaches this many goals. */
  goalLimit?: number;
  record?: boolean;
}

export type ShotResult = "goal" | "saved" | "blocked" | "missed";
export type MatchEvent =
  | { type: "goal"; t: number; team: Team; by: Team | null; role: Role | null; ownGoal: boolean; trace: Snapshot[] }
  | { type: "shot"; t: number; team: Team; role: Role; speed: number; onTarget: boolean; result: ShotResult }
  | {
      type: "restart";
      t: number;
      reason: "stuck" | "held too long" | "off the table";
      /** The line that had the ball in reach, or hit it off the table. Its team loses the ball. */
      holder: { team: Team; role: Role } | null;
      x: number;
      z: number;
    };

export interface TeamStats {
  /** Fraction of the match in which this team touched the ball last. */
  possession: number;
  touches: number;
  shots: number;
  shotsOnTarget: number;
  saves: number;
  /** Decisions that crashed, ran too long or returned something unusable. */
  faults: number;
}

export interface MatchResult {
  seed: number;
  score: [number, number];
  seconds: number;
  stats: [TeamStats, TeamStats];
  events: MatchEvent[];
  frames?: Frames;
}

/** Positions at CONTROL_HZ: ball x, y, z, then z and angle of each rod, in 1/1000 units. */
export interface Frames {
  hz: number;
  stride: number;
  data: Int16Array;
}
export const FRAME_STRIDE = 3 + RODS.length * 2;
export const encodeFrame = ({ ball, rods }: TableWorld): number[] =>
  [ball.x, ball.y, ball.z, ...rods.flatMap(({ z, angle }) => [z, angle])].map((v) => Math.round(v * 1000));

export const STUCK_SECONDS = 3;
const STUCK_DISTANCE = 0.3;
export const HOLD_SECONDS = 5;
/** How fast a lost ball is served towards the goal of the team that held it too long. */
const PENALTY_SPEED = 6;
/** The ball comes in through a hole in the middle of a side wall, as on the real table. */
const SERVE = { z: FIELD.halfWidth - 0.35, speed: 11 };
const SHOT_SPEED = 15;
const TRACE_SECONDS = 1.5;
/** A shot that goes in off a defender within this time still belongs to the shooter. */
const DEFLECTION_SECONDS = 0.7;

const emptyStats = (): TeamStats => ({ possession: 0, touches: 0, shots: 0, shotsOnTarget: 0, saves: 0, faults: 0 });

/** The group of rods that could be holding the ball; a goalie and its defence count as one. */
function holderAt(x: number): number | undefined {
  const index = RODS.findIndex((rod) => Math.abs(rod.x - x) < FOOT_REACH);
  if (index === -1) return undefined;
  const { team, role } = RODS[index]!;
  const line = role === "goalie" ? "defence" : role;
  return RODS.findIndex((rod) => rod.team === team && rod.role === line);
}

/** A match in progress, one decision at a time. */
export interface LiveMatch {
  readonly world: TableWorld;
  readonly score: readonly [number, number];
  readonly events: readonly MatchEvent[];
  readonly finished: boolean;
  /** Match time in seconds. */
  readonly time: number;
  /** Lets both sides decide, then plays 1/60 s. */
  advance(): void;
  /** Frees the physics engine and sums the match up. */
  end(): MatchResult;
}

/** Plays a whole match. Call initPhysics() first. */
export function playMatch(controllers: readonly [Controller, Controller], options: MatchOptions): MatchResult {
  const match = startMatch(controllers, options);
  while (!match.finished) match.advance();
  return match.end();
}

/** Sets up a match that is played step by step. Call initPhysics() first. */
export function startMatch(controllers: readonly [Controller, Controller], options: MatchOptions): LiveMatch {
  const { seed, seconds = 90, goalLimit = 10, record = false } = options;
  const rng = createRng(seed);
  const world = new TableWorld();
  const totalTicks = Math.round(seconds * CONTROL_HZ);
  const score: [number, number] = [0, 0];
  const stats: [TeamStats, TeamStats] = [emptyStats(), emptyStats()];
  const events: MatchEvent[] = [];
  const history: Snapshot[] = [];
  const traceLength = Math.round(TRACE_SECONDS * CONTROL_HZ);
  const frames = record ? new Int16Array(totalTicks * FRAME_STRIDE) : undefined;

  type Shot = Extract<MatchEvent, { type: "shot" }>;
  let lastTouch: { team: Team; role: Role } | undefined;
  let shot: Shot | undefined;
  let lastOnTarget: { shot: Shot; tick: number; savedBy: Team | undefined } | undefined;
  let pendingShot: { team: Team; role: Role; tick: number } | undefined;
  let anchor = { x: 0, z: 0, tick: 0 };
  let holder: { index: number | undefined; tick: number } = { index: undefined, tick: 0 };
  let tick = 0;

  const now = () => Math.round((tick / CONTROL_HZ) * 100) / 100;
  const settleShot = (result: ShotResult) => {
    if (shot) shot.result = result;
    shot = undefined;
  };
  const serve = (against?: Team) => {
    const side = rng() < 0.5 ? -1 : 1;
    const drift = against === undefined ? (rng() - 0.5) * 4 : against === 0 ? -PENALTY_SPEED : PENALTY_SPEED;
    world.placeBall(0, side * SERVE.z, drift, -side * SERVE.speed * (0.7 + 0.6 * rng()));
    lastTouch = undefined;
    pendingShot = undefined;
    const { x, z } = world.ball;
    anchor = { x, z, tick };
    holder = { index: undefined, tick };
  };
  const restart = (reason: Extract<MatchEvent, { type: "restart" }>["reason"]) => {
    const { x, z } = world.ball;
    settleShot("missed");
    const line = reason === "off the table" ? lastTouch : RODS[holderAt(x) ?? -1];
    const holder = line ? { team: line.team, role: line.role } : null;
    events.push({ type: "restart", t: now(), reason, holder, x, z });
    serve(holder?.team);
  };
  const onTouch = (rodIndex: number) => {
    const { team, role } = RODS[rodIndex]!;
    if (shot && team !== shot.team) {
      const keeper = role === "goalie" || role === "defence";
      if (keeper && shot.onTarget) {
        stats[team].saves++;
        if (lastOnTarget?.shot === shot) lastOnTarget.savedBy = team;
      }
      settleShot(keeper ? "saved" : "blocked");
    } else if (shot && role !== shot.role) {
      settleShot("missed");
    }
    stats[team].touches++;
    lastTouch = { team, role };
    pendingShot = { team, role, tick };
  };
  // Judged a moment after the touch, once the ball has left the foot.
  const judgeShot = () => {
    if (!pendingShot || tick - pendingShot.tick < 2) return;
    const { team, role } = pendingShot;
    pendingShot = undefined;
    const { x, z, vx, vz } = world.ball;
    const forward = team === 0 ? 1 : -1;
    if (vx * forward < SHOT_SPEED) return;
    const zAtGoal = z + (vz * (forward * FIELD.halfLength - x)) / vx;
    const onTarget = Math.abs(zAtGoal) < FIELD.goalHalfWidth;
    stats[team].shots++;
    if (onTarget) stats[team].shotsOnTarget++;
    settleShot("missed");
    shot = { type: "shot", t: now(), team, role, speed: Math.sqrt(vx * vx + vz * vz), onTarget, result: "missed" };
    events.push(shot);
    if (onTarget) lastOnTarget = { shot, tick, savedBy: undefined };
  };
  const onGoal = (team: Team) => {
    score[team]++;
    const deflected =
      lastOnTarget && lastOnTarget.shot.team === team && tick - lastOnTarget.tick < DEFLECTION_SECONDS * CONTROL_HZ
        ? lastOnTarget
        : undefined;
    if (deflected) {
      if (deflected.savedBy !== undefined) stats[deflected.savedBy].saves--;
      deflected.shot.result = "goal";
      if (shot === deflected.shot) shot = undefined;
    }
    const credit = deflected?.shot ?? lastTouch;
    const ownGoal = credit !== undefined && credit.team !== team;
    settleShot(ownGoal ? "missed" : "goal");
    lastOnTarget = undefined;
    const trace = history.slice(-traceLength).filter((_, i, all) => (all.length - 1 - i) % 6 === 0);
    events.push({
      type: "goal",
      t: now(),
      team,
      by: credit?.team ?? null,
      role: credit?.role ?? null,
      ownGoal,
      trace,
    });
    serve();
  };

  const advance = () => {
    const current = snapshot(world);
    history.push(current);
    if (history.length > traceLength) history.shift();
    const seen = history[Math.max(0, history.length - 1 - REACTION_TICKS)]!;
    const clock = { t: tick / CONTROL_HZ, timeLeft: seconds - tick / CONTROL_HZ, score };
    const actions = controllers.map((bot, i) => bot.decide(observe(i as Team, current, seen, clock)));
    actions.forEach((action, i) => {
      if (!applyAction(i as Team, action, world.rods)) stats[i as Team].faults++;
    });

    for (let i = 0; i < SUBSTEPS; i++) {
      for (const rod of world.step()) onTouch(rod);
      const scorer = world.scoredBy();
      if (scorer !== undefined) {
        onGoal(scorer);
        break;
      }
    }
    frames?.set(encodeFrame(world), tick * FRAME_STRIDE);
    judgeShot();
    if (lastTouch) stats[lastTouch.team].possession++;

    checkRestart();
    tick++;
  };
  const checkRestart = () => {
    if (world.ballIsLost()) return restart("off the table");
    const { x, z } = world.ball;
    if (Math.abs(x - anchor.x) + Math.abs(z - anchor.z) > STUCK_DISTANCE) anchor = { x, z, tick };
    const index = holderAt(x);
    if (index !== holder.index) holder = { index, tick };
    if (tick - anchor.tick > STUCK_SECONDS * CONTROL_HZ) restart("stuck");
    else if (holder.index !== undefined && tick - holder.tick > HOLD_SECONDS * CONTROL_HZ) restart("held too long");
  };
  const end = (): MatchResult => {
    world.free();
    const touched = stats[0].possession + stats[1].possession || 1;
    for (const team of stats) team.possession = Math.round((team.possession / touched) * 100) / 100;
    return {
      seed,
      score,
      seconds: tick / CONTROL_HZ,
      stats,
      events,
      ...(frames && {
        frames: { hz: CONTROL_HZ, stride: FRAME_STRIDE, data: frames.slice(0, tick * FRAME_STRIDE) },
      }),
    };
  };

  serve();
  return {
    world,
    score,
    events,
    advance,
    end,
    get finished() {
      return tick >= totalTicks || Math.max(...score) >= goalLimit;
    },
    get time() {
      return tick / CONTROL_HZ;
    },
  };
}
