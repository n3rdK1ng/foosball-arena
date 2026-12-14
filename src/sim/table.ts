// Physics runs in decimetres (1 unit = 10 cm) because Rapier behaves best with
// bodies around unit size. Bots see centimetres; see observe.ts.
// World axes: x along the table, y up, z across it.

export type Team = 0 | 1;
export const CM_PER_UNIT = 10;

export const FIELD = {
  halfLength: 6,
  halfWidth: 3.4,
  goalHalfWidth: 1.025,
  ceiling: 0.7,
} as const;

export const BALL_RADIUS = 0.17;

export const ROD_HEIGHT = 0.85;
/** Distance from the rod's axis to the sole of a figure's foot. */
export const FOOT_REACH = 0.75;
/** Outer half sizes of the foot block, including its rounded edge. */
export const FOOT = { hx: 0.1, hy: 0.225, hz: 0.13, round: 0.03 } as const;

export const ROD_LIMITS = {
  angle: 1.9,
  slideSpeed: 15,
  slideAccel: 150,
  spinSpeed: 90,
  spinAccel: 4000,
} as const;

export const PHYSICS_HZ = 240;
export const CONTROL_HZ = 60;
export const SUBSTEPS = PHYSICS_HZ / CONTROL_HZ;
/** Bots see the ball and the opponent this many control ticks late (100 ms). */
export const REACTION_TICKS = 6;

export type Role = "goalie" | "defence" | "midfield" | "attack";
export const ROLES: readonly Role[] = ["goalie", "defence", "midfield", "attack"];

export interface RodSpec {
  team: Team;
  role: Role;
  x: number;
  /** Positions of the figures along the rod, relative to its centre. */
  men: readonly number[];
  /** The rod's centre can slide between -travel and +travel. */
  travel: number;
}

const MEN: Record<Role, readonly number[]> = {
  goalie: [0],
  defence: [-1.2, 1.2],
  midfield: [-2.4, -1.2, 0, 1.2, 2.4],
  attack: [-1.85, 0, 1.85],
};

function rod(team: Team, role: Role, x: number): RodSpec {
  const men = MEN[role];
  const outermost = Math.max(...men);
  return { team, role, x, men, travel: FIELD.halfWidth - outermost - FOOT.hz - 0.02 };
}

/** Ordered by x, from team 0's goal to team 1's goal. */
export const RODS: readonly RodSpec[] = [
  rod(0, "goalie", -5.25),
  rod(0, "defence", -3.75),
  rod(1, "attack", -2.25),
  rod(0, "midfield", -0.75),
  rod(1, "midfield", 0.75),
  rod(0, "attack", 2.25),
  rod(1, "defence", 3.75),
  rod(1, "goalie", 5.25),
];

/** Indices into RODS for each team, in ROLES order. */
export const TEAM_RODS: readonly [readonly number[], readonly number[]] = [
  [0, 1, 3, 5],
  [7, 6, 4, 2],
];
