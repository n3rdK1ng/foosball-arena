/** Small seeded generator (mulberry32): integer maths only, so it is identical everywhere. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

// Math.sin and Math.cos may differ between machines, which would break exact
// replays. These Taylor series are accurate to ~1e-9 for |a| <= 1, which covers
// the half angles of every allowed rod rotation.
export function detSin(a: number): number {
  const s = a * a;
  return a * (1 - (s / 6) * (1 - (s / 20) * (1 - (s / 42) * (1 - (s / 72) * (1 - s / 110)))));
}
export function detCos(a: number): number {
  const s = a * a;
  return 1 - (s / 2) * (1 - (s / 12) * (1 - (s / 30) * (1 - (s / 56) * (1 - (s / 90) * (1 - s / 132)))));
}

/** One step of a speed- and acceleration-limited move towards a target. */
export function approach(
  pos: number,
  vel: number,
  target: number,
  maxSpeed: number,
  accel: number,
  dt: number,
): { pos: number; vel: number } {
  const error = target - pos;
  const distance = Math.abs(error);
  if (distance <= accel * dt * dt && Math.abs(vel) <= 2 * accel * dt) return { pos: target, vel: 0 };
  const stopping = 0.95 * Math.sqrt(2 * accel * distance);
  const desired = Math.sign(error) * Math.min(maxSpeed, stopping, distance / dt);
  const next = vel + clamp(desired - vel, -accel * dt, accel * dt);
  return { pos: pos + next * dt, vel: next };
}
