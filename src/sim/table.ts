// The table is modelled on the Garlando G-500 Pure White. README.md lists which
// numbers come from the manufacturer and which are estimates.
//
// Physics runs in decimetres (1 unit = 10 cm) and kilograms, because Rapier
// behaves best with bodies around unit size. Bots see centimetres; see observe.ts.
// World axes: x along the table, y up, z across it.

export type Team = 0 | 1;
export const CM_PER_UNIT = 10;

export const FIELD = {
  halfLength: 6,
  /** The cabinet is 76 cm wide and made of 25 mm boards. */
  halfWidth: 3.55,
  goalHalfWidth: 1,
  goalHeight: 0.8,
  /** How far the cabinet rises above the glass. */
  wallHeight: 1.15,
} as const;

/** Sloped strips along the sides and in the corners that roll the ball back into play. */
export const RAMP = { side: 0.3, sideRise: 0.03, corner: 1.4, cornerRise: 0.1 } as const;

/** 33 mm and 17 g, which is exactly the density of solid polypropylene. */
export const BALL_RADIUS = 0.165;
export const BALL_MASS = 0.017;

export const ROD_HEIGHT = 0.82;
export const ROD_RADIUS = 0.08;
/** Distance from the rod's axis to the sole of a figure's foot. */
export const FOOT_REACH = 0.75;
/** Half sizes of a figure's blocks, including the foot's rounded edge, with their centres relative to the rod. */
export const FOOT = { hx: 0.1, hy: 0.2, hz: 0.12, round: 0.03 } as const;
export const LEGS = { hx: 0.065, hy: 0.17, hz: 0.095, y: -0.35 } as const;
export const TORSO = { hx: 0.095, hy: 0.22, hz: 0.16, y: 0.02 } as const;
/** The coil spring between the outer figure and the wall, fully squeezed. */
const SPRING = 0.1;

/** Bounce and grip of the ball against each surface. */
export const SURFACES = {
  glass: { restitution: 0.45, friction: 0.18 },
  wall: { restitution: 0.65, friction: 0.1 },
  figure: { restitution: 0.35, friction: 0.25 },
  rod: { restitution: 0.55, friction: 0.15 },
} as const;
/** Rolling resistance on glass, as a fraction of the ball's weight. */
export const ROLLING = 0.006;
/** Air drag on the ball: slowdown in dm/s² per (dm/s)². */
export const AIR_DRAG = 0.0014;

/** What a strong amateur's hand can do with a rod. */
export const ROD_LIMITS = {
  angle: 1.9,
  slideSpeed: 15,
  slideAccel: 150,
  spinSpeed: 90,
  spinAccel: 4000,
} as const;
/** Moment of inertia of a held rod, in kg dm²: the tube, the grip and the hand, plus each figure. */
export const rodInertia = (men: number): number => 0.025 + 0.0035 * men;

export const PHYSICS_HZ = 480;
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
  return { team, role, x, men, travel: FIELD.halfWidth - outermost - TORSO.hz - SPRING };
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

/** A recorded frame: the ball's x, y and z, then the slide and angle of each rod. */
export const FRAME_STRIDE = 3 + RODS.length * 2;
