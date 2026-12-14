import RAPIER from "@dimforge/rapier3d-compat";
import { approach, clamp, detCos, detSin } from "./math.ts";
import {
  BALL_RADIUS,
  FIELD,
  FOOT,
  FOOT_REACH,
  PHYSICS_HZ,
  RODS,
  ROD_HEIGHT,
  ROD_LIMITS,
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

const MAX_BALL_SPEED = 120;
const WALL = 0.5;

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

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: -98.1, z: 0 });
    this.world.timestep = 1 / PHYSICS_HZ;
    this.events = new RAPIER.EventQueue(true);
    this.buildTable();
    this.rodBodies = RODS.map((spec, index) => {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spec.x, ROD_HEIGHT, 0),
      );
      for (const man of spec.men) {
        const r = FOOT.round;
        const foot = RAPIER.ColliderDesc.roundCuboid(FOOT.hx - r, FOOT.hy - r, FOOT.hz - r, r)
          .setTranslation(0, FOOT.hy - FOOT_REACH, man)
          // Dead enough that a figure can trap the ball instead of playing pinball.
          .setRestitution(0.2)
          .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
          .setFriction(0.5);
        this.rodOfCollider.set(this.world.createCollider(foot, body).handle, index);
      }
      return body;
    });
    this.ballBody = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(0, BALL_RADIUS, 0)
        .setLinearDamping(0.12)
        .setAngularDamping(0.3)
        .setCcdEnabled(true)
        .setCanSleep(false),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.ball(BALL_RADIUS)
        .setRestitution(0.6)
        .setFriction(0.3)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      this.ballBody,
    );
  }

  private buildTable(): void {
    const { halfLength: L, halfWidth: W, goalHalfWidth: G, ceiling } = FIELD;
    const box = (x: number, y: number, z: number, hx: number, hy: number, hz: number) =>
      RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z);
    const floor = box(0, -WALL, 0, L + 2, WALL, W + 2 * WALL)
      .setRestitution(0.05)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
      .setFriction(0.3);
    const lid = box(0, ceiling + WALL, 0, L + 2, WALL, W + 2 * WALL).setRestitution(0.2).setFriction(0);
    const solids = [floor, lid];
    for (const side of [-1, 1]) {
      solids.push(box(0, ceiling / 2, side * (W + WALL), L + 2, ceiling, WALL).setRestitution(0.7).setFriction(0.1));
      for (const end of [-1, 1]) {
        const half = (W - G) / 2;
        solids.push(
          box(end * (L + WALL), ceiling / 2, side * (G + half), WALL, ceiling, half).setRestitution(0.7).setFriction(0.1),
        );
      }
    }
    for (const solid of solids) this.world.createCollider(solid);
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
  }

  /** Advances one physics step and returns the rods that started touching the ball. */
  step(): number[] {
    const dt = this.world.timestep;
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
    this.world.step(this.events);
    this.limitBallSpeed();

    const touched: number[] = [];
    this.events.drainCollisionEvents((a, b, started) => {
      if (!started) return;
      const rod = this.rodOfCollider.get(a) ?? this.rodOfCollider.get(b);
      if (rod !== undefined) touched.push(rod);
    });
    return touched;
  }

  // A figure squeezing the ball against a wall can fling it unrealistically fast.
  private limitBallSpeed(): void {
    const v = this.ballBody.linvel();
    const speed = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
    if (speed <= MAX_BALL_SPEED) return;
    const k = MAX_BALL_SPEED / speed;
    this.ballBody.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
  }

  /** The team that has just scored, if the ball is inside a goal. */
  scoredBy(): Team | undefined {
    const { x } = this.ballBody.translation();
    if (x > FIELD.halfLength + BALL_RADIUS) return 0;
    if (x < -FIELD.halfLength - BALL_RADIUS) return 1;
    return undefined;
  }

  /** True if the ball has escaped the table through a physics glitch. */
  ballIsLost(): boolean {
    const p = this.ballBody.translation();
    return (
      !Number.isFinite(p.x + p.y + p.z) ||
      p.y < -0.1 ||
      p.y > FIELD.ceiling + 0.1 ||
      Math.abs(p.z) > FIELD.halfWidth + 0.1
    );
  }

  free(): void {
    this.events.free();
    this.world.free();
  }
}
