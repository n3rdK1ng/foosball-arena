import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { BALL_RADIUS, FIELD, FOOT, FOOT_REACH, RODS, ROD_HEIGHT } from "../../src/sim/table.ts";
import type { Replay } from "./data.ts";

export type View = "side" | "top" | "home" | "away";

const { halfLength: L, halfWidth: W, goalHalfWidth: G } = FIELD;
const WALL = 0.35;
const RAIL = 1.35;
const VIEWS: Record<View, [number, number, number]> = {
  side: [0, 12.2, 10.6],
  top: [0, 17, 0.01],
  home: [-14, 6, 0],
  away: [14, 6, 0],
};

/** The pitch as printed on the table: stripes, lines and penalty areas. */
function pitchTexture(): THREE.Texture {
  const scale = 100;
  const canvas = document.createElement("canvas");
  canvas.width = 2 * L * scale;
  canvas.height = 2 * W * scale;
  const ctx = canvas.getContext("2d")!;
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = i % 2 ? "#1e7b4f" : "#227f53";
    ctx.fillRect(i * scale, 0, scale, canvas.height);
  }
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(scale, scale);
  ctx.strokeStyle = ctx.fillStyle = "#e9f2ec";
  ctx.lineWidth = 0.05;
  const line = (draw: () => void) => {
    ctx.beginPath();
    draw();
    ctx.stroke();
  };
  line(() => ctx.rect(-L + 0.05, -W + 0.05, 2 * L - 0.1, 2 * W - 0.1));
  line(() => (ctx.moveTo(0, -W), ctx.lineTo(0, W)));
  line(() => ctx.arc(0, 0, 1.05, 0, 2 * Math.PI));
  for (const end of [-1, 1]) {
    line(() => ctx.rect(end * L, -2, -end * 1.75, 4));
    line(() => ctx.rect(end * L, -1.35, -end * 0.75, 2.7));
    ctx.beginPath();
    ctx.arc(end * (L - 1.25), 0, 0.06, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(0, 0, 0.08, 0, 2 * Math.PI);
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function ballTexture(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffe04a";
  ctx.fillRect(0, 0, 128, 64);
  // Marks make the roll visible.
  ctx.fillStyle = "#20262e";
  for (const [x, y] of [[16, 32], [48, 14], [48, 50], [80, 32], [112, 14], [112, 50]] as const) {
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, 2 * Math.PI);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class TableScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  private readonly orbit: OrbitControls;
  private readonly rods: { men: THREE.Group; grip: THREE.Object3D; gripTravel: number }[];
  private readonly paint: [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial];
  private readonly ball: THREE.Mesh;
  private readonly lastBall = new THREE.Vector3();
  private view: View = "side";

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.scene.background = new THREE.Color("#c8d6df");
    const environment = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = environment.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;

    const lamp = new THREE.DirectionalLight("#fff6e6", 2.4);
    lamp.position.set(-4, 13, 5);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(2048, 2048);
    lamp.shadow.normalBias = 0.02;
    Object.assign(lamp.shadow.camera, { left: -9, right: 9, top: 7, bottom: -7, near: 4, far: 24 });
    this.scene.add(lamp);

    const paint = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.35 });
    this.paint = [paint("#4d7cff"), paint("#ff7a3d")];
    this.buildTable();
    this.rods = this.buildRods();
    this.ball = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS, 32, 24),
      new THREE.MeshStandardMaterial({ map: ballTexture(), roughness: 0.45 }),
    );
    this.ball.castShadow = true;
    this.scene.add(this.ball);

    this.orbit = new OrbitControls(this.camera, canvas);
    Object.assign(this.orbit, { enableZoom: false, enablePan: false, maxPolarAngle: 1.45 });
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  private add(geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number, to?: THREE.Object3D) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    (to ?? this.scene).add(mesh);
    return mesh;
  }

  private buildTable(): void {
    const wood = new THREE.MeshStandardMaterial({ color: "#6b4128", roughness: 0.55 });
    const inside = new THREE.MeshStandardMaterial({ color: "#8a5a38", roughness: 0.6 });
    const net = new THREE.MeshStandardMaterial({ color: "#16202e", roughness: 1 });
    const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);

    const pitch = this.add(
      new THREE.PlaneGeometry(2 * L, 2 * W),
      new THREE.MeshStandardMaterial({ map: pitchTexture(), roughness: 0.7 }),
      0,
      0,
      0,
    );
    pitch.rotation.x = -Math.PI / 2;
    pitch.castShadow = false;

    const outer = L + 1.1;
    for (const side of [-1, 1]) {
      this.add(box(2 * outer, RAIL, WALL), wood, 0, RAIL / 2, side * (W + WALL / 2));
      for (const end of [-1, 1]) {
        const half = (W - G) / 2;
        this.add(box(WALL, RAIL, 2 * half), inside, end * (L + WALL / 2), RAIL / 2, side * (G + half));
      }
    }
    for (const end of [-1, 1]) {
      // Above the goal, and the box the ball drops into.
      this.add(box(WALL, RAIL - FIELD.ceiling, 2 * G), inside, end * (L + WALL / 2), (RAIL + FIELD.ceiling) / 2, 0);
      this.add(box(WALL, RAIL, 2 * W + 2 * WALL), wood, end * (outer + WALL / 2), RAIL / 2, 0);
      this.add(box(outer - L, 0.05, 2 * W), net, (end * (outer + L)) / 2, -0.03, 0);
    }
    this.add(new RoundedBoxGeometry(2 * outer + 2 * WALL, 1.5, 2 * W + 2 * WALL, 3, 0.1), wood, 0, -0.82, 0);
  }

  private buildRods(): TableScene["rods"] {
    const chrome = new THREE.MeshStandardMaterial({ color: "#dfe6ec", metalness: 1, roughness: 0.18 });
    const rubber = new THREE.MeshStandardMaterial({ color: "#16202e", roughness: 0.8 });
    const torso = new RoundedBoxGeometry(0.24, 0.5, 0.36, 3, 0.07);
    const legs = new RoundedBoxGeometry(0.15, 0.42, 0.22, 3, 0.05);
    const foot = new RoundedBoxGeometry(2 * FOOT.hx, 2 * FOOT.hy, 2 * FOOT.hz, 3, FOOT.round);
    const head = new THREE.SphereGeometry(0.15, 20, 16);
    const skin = new THREE.MeshStandardMaterial({ color: "#f0d9c0", roughness: 0.5 });

    return RODS.map((spec) => {
      const group = new THREE.Group();
      group.position.set(spec.x, ROD_HEIGHT, 0);
      // Telescopic rods, as on many home tables: only the grip slides out, on
      // the side where its team stands.
      const wall = W + WALL;
      const bar = this.add(new THREE.CylinderGeometry(0.075, 0.075, 2 * wall + 0.1, 20), chrome, spec.x, ROD_HEIGHT, 0);
      bar.rotation.x = Math.PI / 2;
      const side = spec.team === 0 ? 1 : -1;
      const gripTravel = Math.min(spec.travel, 0.9);
      const handle = new THREE.Group();
      handle.position.set(spec.x, ROD_HEIGHT, 0);
      const arm = this.add(new THREE.CylinderGeometry(0.075, 0.075, 2.2, 20), chrome, 0, 0, side * (wall + 0.1), handle);
      arm.rotation.x = Math.PI / 2;
      const grip = this.add(new THREE.CylinderGeometry(0.17, 0.2, 0.9, 8), rubber, 0, 0, side * (wall + 1.5), handle);
      grip.rotation.x = (side * Math.PI) / 2;
      this.scene.add(handle);
      const paint = this.paint[spec.team];
      for (const z of spec.men) {
        this.add(torso, paint, 0, 0.02, z, group);
        this.add(legs, paint, 0, -0.32, z, group);
        this.add(foot, paint, 0, FOOT.hy - FOOT_REACH, z, group);
        this.add(head, skin, 0, 0.4, z, group);
      }
      this.scene.add(group);
      return { men: group, grip: handle, gripTravel: gripTravel / spec.travel };
    });
  }

  setColors(home: string, away: string): void {
    this.paint[0].color.set(home);
    this.paint[1].color.set(away);
  }

  setView(view: View): void {
    this.view = view;
    this.resize();
  }

  private resize(): void {
    const canvas = this.renderer.domElement;
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    // Step back on narrow screens so the whole table stays in view.
    const distance = Math.max(1, 1.75 / this.camera.aspect);
    this.camera.position.set(...VIEWS[this.view]).multiplyScalar(this.view === "side" || this.view === "top" ? distance : 1);
    this.orbit.target.set(0, 0, 0);
    this.orbit.update();
  }

  /** Shows the table at a point in time, blending between recorded frames. */
  show({ frames, stride, count, hz }: Replay, time: number): void {
    const at = Math.min(Math.max(time * hz, 0), count - 1);
    const from = Math.floor(at);
    const to = Math.min(from + 1, count - 1);
    const a = from * stride;
    const b = to * stride;
    // A serve moves the ball across the table in one frame; do not blend that.
    const jump = Math.abs(frames[a]! - frames[b]!) + Math.abs(frames[a + 2]! - frames[b + 2]!) > 2500;
    const value = (i: number, blend = at - from) => (frames[a + i]! * (1 - blend) + frames[b + i]! * blend) / 1000;
    const ballBlend = jump ? 0 : at - from;
    const position = new THREE.Vector3(value(0, ballBlend), value(1, ballBlend), value(2, ballBlend));
    const moved = position.clone().sub(this.lastBall).setY(0);
    const distance = moved.length();
    if (distance > 1e-5 && distance < 2) {
      const axis = new THREE.Vector3(moved.z, 0, -moved.x).normalize();
      this.ball.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, distance / BALL_RADIUS));
    }
    this.ball.position.copy(position);
    this.lastBall.copy(position);
    this.rods.forEach(({ men, grip, gripTravel }, i) => {
      men.position.z = value(3 + 2 * i);
      men.rotation.z = value(4 + 2 * i);
      // Long-travel grips move less than the figures, or they would leave the screen.
      grip.position.z = men.position.z * gripTravel;
      grip.rotation.z = men.rotation.z;
    });
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}

