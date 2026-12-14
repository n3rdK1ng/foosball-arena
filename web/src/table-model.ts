// The Garlando G-500 Pure White, built from the same numbers as the physics.
// 1 unit is 10 cm. Cabinet, legs, rods and handles follow the maker's sheet.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { BALL_RADIUS, FIELD, FOOT, FOOT_REACH, LEGS, RAMP, RODS, ROD_HEIGHT, ROD_RADIUS, TORSO } from "../../src/sim/table.ts";

const { halfLength: L, halfWidth: W, goalHalfWidth: G, goalHeight, wallHeight: H } = FIELD;
/** 25 mm boards; 143 × 76 cm outside. */
const BOARD = 0.25;
const OUT_X = 7.15;
const OUT_Z = W + BOARD;
const DEPTH = 1.9;
const LEG = 0.9;
const LEG_HEIGHT = 8.8 - H - DEPTH;
const CUBES = 10;
const CUBE = 0.27;
const PITCH = CUBE + 0.012;

export const TEAM_COLORS = ["#fbfcfc", "#59636a"] as const;
export const BALL_COLOR = "#ff6a13";

export interface Rod {
  figures: THREE.Object3D[];
  grip: THREE.Object3D;
  gripScale: number;
}
export interface TableModel {
  group: THREE.Group;
  rods: Rod[];
  balls: THREE.Object3D[];
  scorers: [THREE.Mesh[], THREE.Mesh[]];
  /** The plastic of each team's figures and cubes. */
  paint: [THREE.MeshPhysicalMaterial, THREE.MeshPhysicalMaterial];
}

const box = (w: number, h: number, d: number, r = 0.02) => new RoundedBoxGeometry(w, h, d, 2, r);
const plain = (geometry: THREE.BufferGeometry) => {
  const copy = geometry.index ? geometry.toNonIndexed() : geometry;
  copy.deleteAttribute("uv");
  return copy;
};
const place = (geometry: THREE.BufferGeometry, x: number, y: number, z: number) => geometry.translate(x, y, z);

/** White glass printed from below with grey lines. */
function fieldTexture(): THREE.Texture {
  const scale = 170;
  const canvas = document.createElement("canvas");
  canvas.width = 2 * L * scale;
  canvas.height = 2 * W * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#e9eef0";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(scale, scale);
  ctx.strokeStyle = ctx.fillStyle = "#8d989e";
  ctx.lineWidth = 0.055;
  const line = (draw: () => void) => {
    ctx.beginPath();
    draw();
    ctx.stroke();
  };
  const dot = (x: number, r: number) => {
    ctx.beginPath();
    ctx.arc(x, 0, r, 0, 2 * Math.PI);
    ctx.fill();
  };
  const edge = W - RAMP.side - 0.06;
  line(() => ctx.rect(-L + 0.06, -edge, 2 * L - 0.12, 2 * edge));
  line(() => (ctx.moveTo(0, -edge), ctx.lineTo(0, edge)));
  line(() => ctx.arc(0, 0, 1.05, 0, 2 * Math.PI));
  dot(0, 0.09);
  for (const end of [-1, 1]) {
    line(() => ctx.rect(end * L, -2.05, -end * 1.95, 4.1));
    line(() => ctx.rect(end * L, -1.4, -end * 0.8, 2.8));
    const spot = end * (L - 1.35);
    dot(spot, 0.07);
    const reach = Math.acos(0.6 / 1.05);
    line(() => ctx.arc(spot, 0, 1.05, end > 0 ? Math.PI - reach : -reach, end > 0 ? Math.PI + reach : reach));
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 16;
  return texture;
}

/** The legs fade away towards the floor, so they never run behind the controls. */
function fadeTexture(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const fade = ctx.createLinearGradient(0, 0, 0, 64);
  fade.addColorStop(0, "#fff");
  fade.addColorStop(0.45, "#000");
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 1, 64);
  return new THREE.CanvasTexture(canvas);
}

/** A figure moulded in one colour: block feet, arms at its sides, and hair and collar in relief. */
function figureGeometry(): THREE.BufferGeometry {
  const torso = box(2 * TORSO.hx, 2 * TORSO.hy, 2 * TORSO.hz, 0.06);
  const points = torso.getAttribute("position");
  for (let i = 0; i < points.count; i++) {
    // Broad shoulders, narrow waist.
    const up = points.getY(i) / TORSO.hy;
    points.setZ(i, points.getZ(i) * (0.88 + 0.14 * up));
  }
  torso.computeVertexNormals();
  const parts = [
    place(torso, 0, TORSO.y, 0),
    place(box(2 * LEGS.hx, 2 * LEGS.hy + 0.06, 2 * LEGS.hz, 0.035), 0, LEGS.y, 0),
    place(box(2 * LEGS.hx + 0.045, 0.16, 2 * LEGS.hz + 0.07, 0.035), 0, LEGS.y + 0.13, 0),
    place(box(2 * FOOT.hx, 2 * FOOT.hy, 2 * FOOT.hz, FOOT.round), 0, FOOT.hy - FOOT_REACH, 0),
    place(new THREE.CylinderGeometry(0.055, 0.07, 0.1, 16), 0, TORSO.y + TORSO.hy + 0.02, 0),
    place(new THREE.TorusGeometry(0.066, 0.016, 8, 20).rotateX(Math.PI / 2), 0, TORSO.y + TORSO.hy + 0.005, 0),
    place(new THREE.SphereGeometry(0.115, 24, 18).scale(1, 1.16, 0.94), 0, TORSO.y + TORSO.hy + 0.17, 0),
    place(new THREE.SphereGeometry(0.127, 24, 12, 0, 2 * Math.PI, 0, 1.45).rotateX(0).rotateZ(0.28), -0.008, TORSO.y + TORSO.hy + 0.182, 0),
  ];
  for (const side of [-1, 1]) {
    parts.push(place(new THREE.CapsuleGeometry(0.044, 0.26, 4, 12).rotateX(side * 0.1), 0, TORSO.y + 0.01, side * (TORSO.hz + 0.005)));
  }
  return mergeGeometries(parts.map(plain))!;
}

/** A coil spring along the rod. */
function springGeometry(length: number): THREE.BufferGeometry {
  const turns = 6;
  const points = Array.from({ length: turns * 12 + 1 }, (_, i) => {
    const angle = (i / 12) * 2 * Math.PI;
    return new THREE.Vector3(0.115 * Math.cos(angle), 0.115 * Math.sin(angle), (i / (turns * 12)) * length);
  });
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), turns * 14, 0.017, 6);
}

export function buildTable(): TableModel {
  const group = new THREE.Group();
  const gloss = new THREE.MeshPhysicalMaterial({ color: "#f7f8f8", roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.06 });
  const inside = new THREE.MeshPhysicalMaterial({ color: "#eef1f2", roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.15 });
  const silver = new THREE.MeshStandardMaterial({ color: "#c3cacf", metalness: 0.9, roughness: 0.36 });
  const chrome = new THREE.MeshStandardMaterial({ color: "#e9eef1", metalness: 1, roughness: 0.13 });
  const rosette = new THREE.MeshStandardMaterial({ color: "#8c969c", roughness: 0.55 });
  const wenge = new THREE.MeshStandardMaterial({ color: "#3a2a22", roughness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: "#23292d", roughness: 0.9 });
  const legs = new THREE.MeshStandardMaterial({ color: "#c3cacf", metalness: 0.9, roughness: 0.36, transparent: true, alphaMap: fadeTexture() });
  const teams = TEAM_COLORS.map((color) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.38, clearcoat: 0.35, clearcoatRoughness: 0.3 }));

  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number, to: THREE.Object3D = group) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    to.add(mesh);
    return mesh;
  };

  // Everything that moves over the field is drawn again upside down below it.
  // The glass is slightly see-through, so that reads as its reflection.
  const mirror = new THREE.Group();
  mirror.scale.y = -1;
  group.add(mirror);
  const field = add(
    new THREE.PlaneGeometry(2 * L, 2 * W),
    new THREE.MeshPhysicalMaterial({ map: fieldTexture(), roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.03, transparent: true, opacity: 0.86 }),
    0, 0, 0,
  );
  field.rotation.x = -Math.PI / 2;
  field.castShadow = false;
  const under = add(new THREE.PlaneGeometry(2 * L, 2 * W), new THREE.MeshBasicMaterial({ color: "#e3e8ea" }), 0, -1.3, 0);
  under.rotation.x = -Math.PI / 2;
  under.castShadow = under.receiveShadow = false;

  // Side walls, with the silver edging along their tops.
  for (const side of [-1, 1]) {
    add(box(2 * OUT_X, H + DEPTH, BOARD), gloss, 0, (H - DEPTH) / 2, side * (W + BOARD / 2));
    add(box(2 * OUT_X + 0.03, 0.05, BOARD + 0.03, 0.015), silver, 0, H + 0.012, side * (W + BOARD / 2));
    const slope = new THREE.BufferGeometry();
    const strip = (points: number[]) => {
      slope.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
      slope.computeVertexNormals();
    };
    const [near, far] = [side * (W - RAMP.side), side * W];
    const quad = [[-L, 0.002, near], [L, 0.002, near], [L, RAMP.sideRise, far], [-L, RAMP.sideRise, far]];
    const order = side > 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    strip(order.flatMap((i) => quad[i]!));
    add(slope, inside, 0, 0, 0).castShadow = false;
  }
  for (const end of [-1, 1]) {
    // End walls with the goal opening, the box behind it, and the deck the scorer stands on.
    const wide = W - G;
    for (const side of [-1, 1]) {
      add(box(BOARD, H, wide), inside, end * (L + BOARD / 2), H / 2, side * (G + wide / 2));
      const corner = new THREE.BufferGeometry();
      const points = [
        [end * (L - RAMP.corner), 0.003, side * W],
        [end * L, 0.003, side * (W - RAMP.corner)],
        [end * L, RAMP.cornerRise, side * W],
      ];
      const order = end * side > 0 ? [0, 2, 1] : [0, 1, 2];
      corner.setAttribute("position", new THREE.Float32BufferAttribute(order.flatMap((i) => points[i]!), 3));
      corner.computeVertexNormals();
      add(corner, inside, 0, 0, 0).castShadow = false;
    }
    add(box(BOARD, H - goalHeight, 2 * G), inside, end * (L + BOARD / 2), (H + goalHeight) / 2, 0);
    for (const z of [-G, G]) add(box(0.05, goalHeight, 0.05, 0.012), silver, end * (L - 0.01), goalHeight / 2, z);
    add(box(0.05, 0.05, 2 * G + 0.05, 0.012), silver, end * (L - 0.01), goalHeight, 0);
    const room = OUT_X - BOARD - (L + BOARD);
    add(new THREE.PlaneGeometry(room + BOARD, 2 * G).rotateX(-Math.PI / 2), dark, end * (L + (room + BOARD) / 2), -0.2, 0);
    add(box(0.02, goalHeight + 0.3, 2 * G, 0.005), dark, end * (OUT_X - BOARD - 0.02), goalHeight / 2 - 0.15, 0);
    add(box(room + 0.04, 0.06, 2 * W, 0.01), gloss, end * (L + BOARD + room / 2), H - 0.06, 0);
    add(box(BOARD, H + DEPTH, 2 * W), gloss, end * (OUT_X - BOARD / 2), (H - DEPTH) / 2, 0);
    add(box(BOARD + 0.03, 0.05, 2 * W, 0.015), silver, end * (OUT_X - BOARD / 2), H + 0.012, 0);
    for (const side of [-1, 1]) {
      add(new THREE.BoxGeometry(LEG, LEG_HEIGHT, LEG), legs, end * (OUT_X - LEG / 2 - 0.12), -DEPTH - LEG_HEIGHT / 2, side * (OUT_Z - LEG / 2 - 0.12));
    }
  }
  add(box(2 * OUT_X - 0.1, 0.1, 2 * OUT_Z - 0.1), gloss, 0, -DEPTH + 0.05, 0);
  // The ball comes in through a hole in the middle of each long side.
  for (const side of [-1, 1]) {
    const cup = add(new THREE.CylinderGeometry(0.27, 0.27, 0.03, 32), rosette, 0, 0.42, side * (W - 0.005));
    cup.rotation.x = Math.PI / 2;
    const hole = add(new THREE.CylinderGeometry(0.21, 0.21, 0.034, 32), dark, 0, 0.42, side * (W - 0.008));
    hole.rotation.x = Math.PI / 2;
  }

  const figure = figureGeometry();
  const spring = springGeometry(0.3);
  const rods = RODS.map((spec): Rod => {
    const bar = add(new THREE.CylinderGeometry(ROD_RADIUS, ROD_RADIUS, 2 * OUT_Z + 0.12, 24), chrome, spec.x, ROD_HEIGHT, 0);
    bar.rotation.x = Math.PI / 2;
    for (const side of [-1, 1]) {
      for (const at of [W - 0.02, OUT_Z + 0.03]) {
        const ring = add(new THREE.CylinderGeometry(0.2, 0.22, 0.07, 28), rosette, spec.x, ROD_HEIGHT, side * at);
        ring.rotation.x = Math.PI / 2;
      }
      const coil = add(spring, silver, spec.x, ROD_HEIGHT, side > 0 ? W - 0.34 : -W + 0.04);
      coil.castShadow = false;
    }
    // Telescopic rods: only the handle slides out, on the side where its team stands.
    const side = spec.team === 0 ? 1 : -1;
    const reach = Math.min(spec.travel, 0.85);
    const grip = new THREE.Group();
    grip.position.set(spec.x, ROD_HEIGHT, 0);
    const turned = (geometry: THREE.BufferGeometry, material: THREE.Material, z: number) => {
      const mesh = add(geometry, material, 0, 0, side * z, grip);
      mesh.rotation.x = (side * Math.PI) / 2;
    };
    const start = OUT_Z + reach + 0.16;
    turned(new THREE.CylinderGeometry(ROD_RADIUS, ROD_RADIUS, 2, 20), chrome, start - 0.9);
    turned(new THREE.CylinderGeometry(0.17, 0.12, 0.2, 24), silver, start + 0.1);
    turned(new THREE.CylinderGeometry(0.185, 0.17, 0.72, 10), wenge, start + 0.56);
    turned(new THREE.CylinderGeometry(0.15, 0.19, 0.14, 24), silver, start + 0.99);
    group.add(grip);

    const figures = [group, mirror].map((parent) => {
      const men = new THREE.Group();
      men.position.set(spec.x, ROD_HEIGHT, 0);
      for (const z of spec.men) {
        const man = add(figure, teams[spec.team]!, 0, 0, z, men);
        // Figures face the goal they attack.
        man.rotation.y = spec.team === 0 ? 0 : Math.PI;
        if (parent === mirror) man.castShadow = false;
      }
      parent.add(men);
      return men;
    });
    const image = add(new THREE.CylinderGeometry(ROD_RADIUS, ROD_RADIUS, 2 * W, 16), chrome, spec.x, ROD_HEIGHT, 0, mirror);
    image.rotation.x = Math.PI / 2;
    image.castShadow = image.receiveShadow = false;
    return { figures, grip, gripScale: reach / spec.travel };
  });

  const ballMaterial = new THREE.MeshPhysicalMaterial({ map: ballTexture(), roughness: 0.5, clearcoat: 0.25 });
  const balls = [group, mirror].map((parent) => {
    const ball = add(new THREE.SphereGeometry(BALL_RADIUS, 36, 24), ballMaterial, 0, BALL_RADIUS, 0, parent);
    ball.castShadow = parent === group;
    return ball;
  });

  const scorers = ([0, 1] as const).map((team) => {
    const x = (team === 0 ? -1 : 1) * ((L + OUT_X) / 2 - 0.02);
    const y = H + 0.22;
    const bar = add(new THREE.CylinderGeometry(0.035, 0.035, 6.2, 12), chrome, x, y, 0);
    bar.rotation.x = Math.PI / 2;
    for (const z of [-3.08, 3.08]) add(box(0.14, 0.42, 0.1, 0.03), silver, x, H + 0.14, z);
    const cube = box(CUBE, CUBE, CUBE, 0.035);
    return Array.from({ length: CUBES }, (_, i) => {
      const mesh = add(cube, teams[team]!, x, y, cubeAt(i, 0));
      return mesh;
    });
  }) as [THREE.Mesh[], THREE.Mesh[]];

  return { group, rods, balls, scorers, paint: [teams[0]!, teams[1]!] };
}

/** Where a scorer's cube sits: goals have been pushed towards the viewer. */
export function cubeAt(index: number, score: number): number {
  const end = 2.95 - CUBE / 2;
  return index < score ? end - index * PITCH : -end + (CUBES - 1 - index) * PITCH;
}

/** Faint moulding marks make the roll visible. */
function ballTexture(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = BALL_COLOR;
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = "#d94f00";
  ctx.fillRect(0, 60, 256, 7);
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.ellipse(22 + i * 42.6, i % 2 ? 28 : 98, 11, 8, 0, 0, 2 * Math.PI);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
