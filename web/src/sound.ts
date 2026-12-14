import { POSE_LENGTH } from "./replay.ts";

// Knocks are read off the ball itself: whenever its speed jumps, something hit it.
let audio: AudioContext | undefined;
const last = new Float32Array(POSE_LENGTH);
let velocity = [0, 0, 0];

export function toggleSound(): boolean {
  if (audio) {
    void audio.close();
    audio = undefined;
  } else audio = new AudioContext();
  return audio !== undefined;
}

function knock(strength: number, pitch: number, length: number): void {
  if (!audio) return;
  const now = audio.currentTime;
  const gain = audio.createGain();
  gain.gain.setValueAtTime(Math.min(0.5, strength), now);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + length);
  gain.connect(audio.destination);
  const tone = audio.createOscillator();
  tone.type = "triangle";
  tone.frequency.setValueAtTime(pitch, now);
  tone.frequency.exponentialRampToValueAtTime(pitch * 0.45, now + length);
  tone.connect(gain);
  tone.start(now);
  tone.stop(now + length);
}

/** Call once per drawn frame. */
export function listen(pose: Float32Array, elapsed: number): void {
  if (!audio || elapsed <= 0) return;
  const next = [0, 1, 2].map((i) => (pose[i]! - last[i]!) / elapsed);
  const jump = Math.hypot(...next.map((v, i) => v - velocity[i]!));
  const served = Math.hypot(pose[0]! - last[0]!, pose[2]! - last[2]!) > 1;
  // A figure knocks lower than the cabinet's boards.
  const atWall = Math.abs(pose[2]!) > 3.2 || Math.abs(pose[0]!) > 5.7;
  if (!served && jump > 9) knock(jump / 160, atWall ? 720 : 430 + jump * 2, 0.07);
  velocity = served ? [0, 0, 0] : next;
  last.set(pose);
}
export function goalSound(): void {
  knock(0.5, 150, 0.35);
  setTimeout(() => knock(0.3, 110, 0.4), 140);
}
