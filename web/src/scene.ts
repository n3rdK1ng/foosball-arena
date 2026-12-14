import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { BALL_RADIUS } from "../../src/sim/table.ts";
import { buildTable, cubeAt, TEAM_COLORS, type TableModel } from "./table-model.ts";

export type View = "side" | "top" | "home" | "away" | "ball";

/** Directions to look from, the half sizes that must fit on screen, and what to look at. */
const VIEWS: Record<Exclude<View, "ball">, { from: [number, number, number]; fit: [number, number]; at: [number, number, number] }> = {
  side: { from: [0, 1, 0.5], fit: [7.7, 5.6], at: [0, 0, 0.15] },
  top: { from: [0, 1, 0.0001], fit: [7.7, 6.1], at: [0, 0, 0] },
  home: { from: [-1, 0.62, 0], fit: [5.6, 3.9], at: [0.5, 0, 0] },
  away: { from: [1, 0.62, 0], fit: [5.6, 3.9], at: [-0.5, 0, 0] },
};
/** On a tall screen the table stands upright, seen from above the home goal. */
const UPRIGHT = { from: [-0.5, 1, 0] as [number, number, number], fit: [5.5, 7.6] as [number, number], at: [0, 0, 0] as [number, number, number] };

export class TableScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(28, 1, 1, 120);
  private readonly orbit: OrbitControls;
  private readonly table: TableModel;
  private readonly lastBall = new THREE.Vector3();
  private readonly score: [number, number] = [0, 0];
  private view: View = "side";
  /** Screen space taken by the bars above and below the table, in pixels. */
  private margins = { top: 0, bottom: 0 };

  constructor(canvas: HTMLCanvasElement) {
    // The page's own background shows around the table.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    const environment = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = environment.fromScene(new RoomEnvironment(), 0.03).texture;
    this.scene.environmentIntensity = 0.62;

    const lamp = new THREE.DirectionalLight("#ffffff", 2.1);
    lamp.position.set(-5, 14, -5);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(4096, 4096);
    lamp.shadow.normalBias = 0.015;
    lamp.shadow.radius = 5;
    lamp.shadow.intensity = 0.75;
    Object.assign(lamp.shadow.camera, { left: -9, right: 9, top: 8, bottom: -8, near: 4, far: 30 });
    this.scene.add(lamp);

    this.table = buildTable();
    this.scene.add(this.table.group);

    this.orbit = new OrbitControls(this.camera, canvas);
    Object.assign(this.orbit, { enableZoom: false, enablePan: false, maxPolarAngle: 1.4 });
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }
  setView(view: View): void {
    this.view = view;
    this.resize();
  }
  setMargins(top: number, bottom: number): void {
    this.margins = { top, bottom };
    this.resize();
  }
  /** While someone plays, dragging moves their rods instead of the camera. */
  set orbiting(value: boolean) {
    this.orbit.enabled = value;
    this.canvas.style.touchAction = value ? "pan-y" : "none";
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    const room = Math.max(120, height - this.margins.top - this.margins.bottom);
    const aspect = width / room;
    this.camera.aspect = width / height;
    this.camera.setViewOffset(width, height, 0, (this.margins.bottom - this.margins.top) / 2, width, height);
    const base = this.view === "ball" ? VIEWS.side : VIEWS[this.view];
    const { from, fit, at } = aspect < 1 && (this.view === "side" || this.view === "top") ? UPRIGHT : base;
    // Far enough back for the whole table to fit between the bars.
    const spread = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * (room / height);
    const distance = Math.max(fit[1] / spread, fit[0] / (spread * aspect)) + (this.view === "top" ? 0 : 2);
    const target = new THREE.Vector3(...at);
    this.camera.position.set(...from).normalize().multiplyScalar(distance).add(target);
    this.camera.updateProjectionMatrix();
    this.orbit.target.copy(target);
    this.orbit.update();
  }

  /** The point on the field under a screen position, or undefined if it misses. */
  pointOnField(clientX: number, clientY: number): { x: number; z: number } | undefined {
    const { left, top, width, height } = this.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - left) / width) * 2 - 1, 1 - ((clientY - top) / height) * 2), this.camera);
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -BALL_RADIUS), new THREE.Vector3()) ?? undefined;
  }

  /** Shows the table as described by one frame: the ball, then each rod's slide and angle. */
  show(pose: ArrayLike<number>): void {
    const position = new THREE.Vector3(pose[0], pose[1], pose[2]);
    const moved = position.clone().sub(this.lastBall).setY(0);
    const distance = moved.length();
    const turn = new THREE.Quaternion();
    if (distance > 1e-5 && distance < 2) turn.setFromAxisAngle(new THREE.Vector3(moved.z, 0, -moved.x).normalize(), distance / BALL_RADIUS);
    for (const ball of this.table.balls) {
      ball.position.copy(position);
      ball.quaternion.premultiply(turn);
    }
    this.lastBall.copy(position);
    this.table.rods.forEach(({ figures, grip, gripScale }, i) => {
      const [z, angle] = [pose[3 + 2 * i]!, pose[4 + 2 * i]!];
      for (const men of figures) {
        men.position.z = z;
        men.rotation.z = angle;
      }
      grip.position.z = z * gripScale;
      grip.rotation.z = angle;
    });
  }

  /** Paints the figures so that player one is white, also when it starts on the right. */
  swap(swapped: boolean): void {
    this.table.paint[0].color.set(TEAM_COLORS[swapped ? 1 : 0]);
    this.table.paint[1].color.set(TEAM_COLORS[swapped ? 0 : 1]);
    this.swapped = swapped;
  }
  private swapped = false;

  /** The score of white, then grey. */
  setScore(score: readonly [number, number]): void {
    this.score[0] = score[this.swapped ? 1 : 0];
    this.score[1] = score[this.swapped ? 0 : 1];
  }

  render(elapsed: number): void {
    // Cubes slide along their rod as if pushed by a finger.
    const ease = 1 - Math.exp(-elapsed * 9);
    this.table.scorers.forEach((cubes, team) => {
      cubes.forEach((cube, i) => (cube.position.z += (cubeAt(i, this.score[team]!) - cube.position.z) * ease));
    });
    if (this.view === "ball") {
      // Follow the ball closely, without copying every twitch.
      const { x, z } = this.lastBall;
      const target = this.orbit.target;
      const follow = 1 - Math.exp(-elapsed * 3.5);
      target.x += (x * 0.85 - target.x) * follow;
      target.z += (z * 0.6 - target.z) * follow;
      const wanted = new THREE.Vector3(target.x * 0.8, 10.5, target.z + 7);
      this.camera.position.lerp(wanted, follow);
      this.camera.lookAt(target);
    }
    this.renderer.render(this.scene, this.camera);
  }
}
