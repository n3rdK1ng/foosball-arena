import { clamp } from "./math.ts";
import {
  BALL_RADIUS,
  CM_PER_UNIT as CM,
  CONTROL_HZ,
  FIELD,
  FOOT,
  REACTION_TICKS,
  RODS,
  ROD_LIMITS,
  TEAM_RODS,
  type Team,
} from "./table.ts";
import type { BallState, RodState, TableWorld } from "./world.ts";

/**
 * What a bot sees, in centimetres, seconds and radians. Every bot sees itself
 * attacking towards +x, whichever side it is really on.
 */
export interface Observation {
  t: number;
  timeLeft: number;
  score: { me: number; them: number };
  ball: { x: number; y: number; h: number; vx: number; vy: number };
  /** goalie, defence, midfield, attack */
  me: RodView[];
  them: RodView[];
}
export interface RodView {
  x: number;
  y: number;
  vy: number;
  angle: number;
  spin: number;
}

export interface Snapshot {
  ball: BallState;
  rods: Pick<RodState, "z" | "vz" | "angle" | "spin">[];
}

export const snapshot = (world: TableWorld): Snapshot => ({
  ball: world.ball,
  rods: world.rods.map(({ z, vz, angle, spin }) => ({ z, vz, angle, spin })),
});

const round = (v: number): number => Math.round(v * 1000) / 1000 + 0;

function viewRods(snap: Snapshot, owner: Team, viewer: Team): RodView[] {
  const s = viewer === 0 ? 1 : -1;
  return TEAM_RODS[owner].map((i) => {
    const rod = snap.rods[i]!;
    return {
      x: round(s * RODS[i]!.x * CM),
      y: round(s * rod.z * CM),
      vy: round(s * rod.vz * CM),
      angle: round(s * rod.angle),
      spin: round(s * rod.spin),
    };
  });
}

/** `seen` is the delayed view of the table; a bot always feels its own rods as they are now. */
export function observe(
  team: Team,
  now: Snapshot,
  seen: Snapshot,
  clock: { t: number; timeLeft: number; score: readonly [number, number] },
): Observation {
  const s = team === 0 ? 1 : -1;
  const them: Team = team === 0 ? 1 : 0;
  const { ball } = seen;
  return {
    t: round(clock.t),
    timeLeft: round(clock.timeLeft),
    score: { me: clock.score[team], them: clock.score[them] },
    ball: {
      x: round(s * ball.x * CM),
      y: round(s * ball.z * CM),
      h: round(ball.y * CM),
      vx: round(s * ball.vx * CM),
      vy: round(s * ball.vz * CM),
    },
    me: viewRods(now, team, team),
    them: viewRods(seen, them, team),
  };
}

/** Applies a bot's reply. Returns false if the reply as a whole was unusable. */
export function applyAction(team: Team, action: unknown, rods: RodState[]): boolean {
  if (!Array.isArray(action)) return false;
  const s = team === 0 ? 1 : -1;
  TEAM_RODS[team].forEach((index, role) => {
    const command: unknown = action[role];
    if (typeof command !== "object" || command === null) return;
    const { y, angle, slideSpeed, spinSpeed } = command as Record<string, unknown>;
    const rod = rods[index]!;
    if (isNumber(y)) rod.targetZ = (s * y) / CM;
    if (isNumber(angle)) rod.targetAngle = s * angle;
    rod.slideScale = isNumber(slideSpeed) ? clamp(slideSpeed, 0.02, 1) : 1;
    rod.spinScale = isNumber(spinSpeed) ? clamp(spinSpeed, 0.02, 1) : 1;
  });
  return true;
}
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Constants handed to every bot as the global TABLE, in the bot's own units. */
export const TABLE_FOR_BOTS = {
  halfLength: FIELD.halfLength * CM,
  halfWidth: FIELD.halfWidth * CM,
  goalHalfWidth: round(FIELD.goalHalfWidth * CM),
  ballRadius: round(BALL_RADIUS * CM),
  footHalfWidth: round(FOOT.hz * CM),
  footHalfDepth: round(FOOT.hx * CM),
  decisionsPerSecond: CONTROL_HZ,
  reactionDelay: REACTION_TICKS / CONTROL_HZ,
  maxAngle: ROD_LIMITS.angle,
  maxSlideSpeed: ROD_LIMITS.slideSpeed * CM,
  maxSpinSpeed: ROD_LIMITS.spinSpeed,
  rods: TEAM_RODS[0].map((i) => {
    const { role, x, men, travel } = RODS[i]!;
    return { role, x: round(x * CM), men: men.map((m) => round(m * CM)), travel: round(travel * CM) };
  }),
};
