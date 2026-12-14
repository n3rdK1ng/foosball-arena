import RAPIER from "@dimforge/rapier3d-compat";
import { approach, clamp, detCos, detSin } from "./math.ts";
import {
  AIR_DRAG,
  BALL_MASS,
  BALL_RADIUS,
  FIELD,
  FOOT,
  FOOT_REACH,
  LEGS,
  PHYSICS_HZ,
  RAMP,
  RODS,
  ROD_HEIGHT,
  ROD_LIMITS,
  ROD_RADIUS,
  ROLLING,
  SURFACES,
  TORSO,
  rodInertia,
  type Team,
} from "./table.ts";

let ready: Promise<void> | undefined;
export const initPhysics = (): Promise<void> => (ready ??= RAPIER.init());

export interface RodState {
  z: number;
  vz: number;
  angle: number;
  spin: number;
  targetZ: number;
  targetAngle: number;
  /** Fractions (0..1) of the rod's top speeds. */
  slideScale: number;
  spinScale: number;
}

export interface BallState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

const GRAVITY = 98.1;
const MAX_BALL_SPEED = 150;
const WALL = 0.5;
/** Changes of the ball's speed above this, in dm/s, are knocks rather than a steady push. */
const KNOCK = 3;

type Surface = { restitution: number; friction: number };
// The ball's own values are 1 and the smaller value counts, so each surface decides.
const surfaced = (collider: RAPIER.ColliderDesc, { restitution, friction }: Surface): RAPIER.ColliderDesc =>
  collider
    .setRestitution(restitution)
    .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
    .setFriction(friction)
    .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min);

/** The physical table: one ball, eight rods, no rules. Call initPhysics() first. */
export class TableWorld {
  readonly rods: RodState[] = RODS.map(() => ({
    z: 0,
    vz: 0,
    angle: 0,
    spin: 0,
    targetZ: 0,
    targetAngle: 0,
    slideScale: 1,
    spinScale: 1,
  }));
  private readonly world: RAPIER.World;
  private readonly events: RAPIER.EventQueue;
  private readonly rodBodies: RAPIER.RigidBody[];
  private readonly ballBody: RAPIER.RigidBody;
  private readonly rodOfCollider = new Map<number, number>();
  /** How many parts of each rod are touching the ball. */
  private readonly contacts: number[] = RODS.map(() => 0);
  private readonly dt = 1 / PHYSICS_HZ;

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
    this.world.timestep = this.dt;
    this.events = new RAPIER.EventQueue(true);
    this.buildTable();
    this.rodBodies = RODS.map((spec, index) => {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spec.x, ROD_HEIGHT, 0),
      );
      const bar = RAPIER.ColliderDesc.cylinder(FIELD.halfWidth * 2, ROD_RADIUS).setRotation({
        x: Math.SQRT1_2,
        y: 0,
        z: 0,
        w: Math.SQRT1_2,
      });
      const parts = [surfaced(bar, SURFACES.rod)];
      for (const man of spec.men) {
        const r = FOOT.round;
        const foot = RAPIER.ColliderDesc.roundCuboid(FOOT.hx - r, FOOT.hy - r, FOOT.hz - r, r);
        const legs = RAPIER.ColliderDesc.cuboid(LEGS.hx, LEGS.hy, LEGS.hz);
        const torso = RAPIER.ColliderDesc.cuboid(TORSO.hx, TORSO.hy, TORSO.hz);
        parts.push(
          surfaced(foot.setTranslation(0, FOOT.hy - FOOT_REACH, man), SURFACES.figure),
          surfaced(legs.setTranslation(0, LEGS.y, man), SURFACES.figure),
          surfaced(torso.setTranslation(0, TORSO.y, man), SURFACES.figure),
        );
      }
      for (const part of parts) this.rodOfCollider.set(this.world.createCollider(part, body).handle, index);
      return body;
    });
    this.ballBody = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(0, BALL_RADIUS, 0).setCcdEnabled(true).setCanSleep(false),
    );
    this.world.createCollider(
      surfaced(RAPIER.ColliderDesc.ball(BALL_RADIUS), { restitution: 1, friction: 1 })
        .setMass(BALL_MASS)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      this.ballBody,
    );
  }

  private buildTable(): void {
    const { halfLength: L, halfWidth: W, goalHalfWidth: G, goalHeight, wallHeight: H } = FIELD;
    const add = (collider: RAPIER.ColliderDesc | null, surface: Surface) => {
      this.world.createCollider(surfaced(collider!, surface));
    };
    /** A block between two opposite corners. */
    const block = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
      RAPIER.ColliderDesc.cuboid(Math.abs(x1 - x0) / 2, (y1 - y0) / 2, Math.abs(z1 - z0) / 2).setTranslation(
        (x0 + x1) / 2,
        (y0 + y1) / 2,
        (z0 + z1) / 2,
      );
    // Slopes start a little below the glass. If their lower edge lay level with it,
    // the ball would trip over the seam between the two.
    const sunk = 1.5;
    const ramp = (...top: [number, number, number][]) =>
      RAPIER.ColliderDesc.convexHull(new Float32Array(top.flatMap(([x, y, z]) => [x, y, z, x, -WALL, z])));

    add(block(-L - 2, L + 2, -2 * WALL, 0, -W - WALL, W + WALL), SURFACES.glass);
    for (const side of [-1, 1]) {
      const w = side * W;
      const foot = side * (W - RAMP.side * sunk);
      const below = (rise: number) => rise * (1 - sunk);
      add(block(-L - 2, L + 2, 0, H, w, w + side * 2 * WALL), SURFACES.wall);
      add(ramp([-L, below(RAMP.sideRise), foot], [L, below(RAMP.sideRise), foot], [-L, RAMP.sideRise, w], [L, RAMP.sideRise, w]), SURFACES.glass);
      for (const end of [-1, 1]) {
        const l = end * L;
        add(block(l, l + end * 2 * WALL, 0, H, side * G, w), SURFACES.wall);
        const [reach, low] = [RAMP.corner * sunk, below(RAMP.cornerRise)];
        add(ramp([l - end * reach, low, w], [l, low, w - side * reach], [l, RAMP.cornerRise, w]), SURFACES.glass);
      }
    }
    for (const end of [-1, 1]) add(block(end * L, end * (L + 2 * WALL), goalHeight, H, -G, G), SURFACES.wall);
  }

  get ball(): BallState {
    const p = this.ballBody.translation();
    const v = this.ballBody.linvel();
    return { x: p.x, y: p.y, z: p.z, vx: v.x, vy: v.y, vz: v.z };
  }

  placeBall(x: number, z: number, vx: number, vz: number): void {
    this.ballBody.setTranslation({ x, y: BALL_RADIUS, z }, true);
    this.ballBody.setLinvel({ x: vx, y: 0, z: vz }, true);
    this.ballBody.setAngvel({ x: vz / BALL_RADIUS, y: 0, z: -vx / BALL_RADIUS }, true);
    this.contacts.fill(0);
  }

  /** Advances one physics step and returns the rods that started touching the ball. */
  step(): number[] {
    const dt = this.dt;
    this.rods.forEach((rod, i) => {
      const spec = RODS[i]!;
      const body = this.rodBodies[i]!;
      const slide = approach(
        rod.z,
        rod.vz,
        clamp(rod.targetZ, -spec.travel, spec.travel),
        ROD_LIMITS.slideSpeed * rod.slideScale,
        ROD_LIMITS.slideAccel,
        dt,
      );
      rod.z = clamp(slide.pos, -spec.travel, spec.travel);
      rod.vz = slide.vel;
      const turn = approach(
        rod.angle,
        rod.spin,
        clamp(rod.targetAngle, -ROD_LIMITS.angle, ROD_LIMITS.angle),
        ROD_LIMITS.spinSpeed * rod.spinScale,
        ROD_LIMITS.spinAccel,
        dt,
      );
      rod.angle = clamp(turn.pos, -ROD_LIMITS.angle, ROD_LIMITS.angle);
      rod.spin = turn.vel;
      body.setNextKinematicTranslation({ x: spec.x, y: ROD_HEIGHT, z: rod.z });
      body.setNextKinematicRotation({ x: 0, y: 0, z: detSin(rod.angle / 2), w: detCos(rod.angle / 2) });
    });
    const before = this.ballBody.linvel();
    this.world.step(this.events);

    const touched: number[] = [];
    this.events.drainCollisionEvents((a, b, started) => {
      const rod = this.rodOfCollider.get(a) ?? this.rodOfCollider.get(b);
      if (rod === undefined) return;
      this.contacts[rod] = Math.max(0, this.contacts[rod]! + (started ? 1 : -1));
      if (started && !touched.includes(rod)) touched.push(rod);
    });
    this.settleBall(before, touched);
    return touched;
  }

  /** Forces Rapier does not cover: the give of a hand-held rod, rolling resistance and air drag. */
  private settleBall(before: RAPIER.Vector, touched: readonly number[]): void {
    const { x, y } = this.ballBody.translation();
    const v = this.ballBody.linvel();
    // Rapier moves the rods as if nothing could stop them. A real one gives way
    // along its swing when the ball hits it: the knock is softer and the rod turns back.
    const hit = touched[0] ?? this.contacts.findIndex((count) => count > 0);
    if (hit !== -1) {
      const { x: axis, men } = RODS[hit]!;
      const [rx, ry] = [x - axis, y - ROD_HEIGHT];
      const lever2 = rx * rx + ry * ry;
      // Speed the ball gained along the swing, times the lever.
      const turning = (v.y - before.y) * rx - (v.x - before.x) * ry;
      if (Math.abs(turning) > KNOCK * Math.sqrt(lever2)) {
        const inertia = rodInertia(men.length);
        const share = inertia / (inertia + BALL_MASS * lever2);
        const lost = ((1 - share) * turning) / lever2;
        v.x += lost * ry;
        v.y -= lost * rx;
        this.rods[hit]!.spin -= (share * turning * BALL_MASS) / inertia;
      }
    }
    const speed = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
    if (speed > 0) {
      const rolling = y < BALL_RADIUS + 0.01 ? ROLLING * GRAVITY : 0;
      const slowed = Math.max(0, speed - (rolling + AIR_DRAG * speed * speed) * this.dt);
      // A figure squeezing the ball against a wall can fling it unrealistically fast.
      const k = Math.min(slowed, MAX_BALL_SPEED) / speed;
      this.ballBody.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
    }
  }

  /** The team that has just scored, if the ball is inside a goal. */
  scoredBy(): Team | undefined {
    const { x, y } = this.ballBody.translation();
    if (y > FIELD.goalHeight || Math.abs(x) < FIELD.halfLength + BALL_RADIUS) return undefined;
    return x > 0 ? 0 : 1;
  }

  /** True if the ball has left the table. */
  ballIsLost(): boolean {
    const { x, y, z } = this.ballBody.translation();
    const outside = Math.abs(z) > FIELD.halfWidth + 0.1 || (Math.abs(x) > FIELD.halfLength + 0.1 && y > FIELD.goalHeight);
    return !Number.isFinite(x + y + z) || y < -0.1 || y > 8 || outside;
  }

  free(): void {
    this.events.free();
    this.world.free();
  }
}
