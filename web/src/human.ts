import type { Controller } from "../../src/sim/match.ts";
import { TABLE_FOR_BOTS, type Observation } from "../../src/sim/observe.ts";

const KICK_SECONDS = 0.2;
const WIND_UP = -0.75;
const FOLLOW_THROUGH = 1.2;
const LIFTED = 1.45;
/** In cm: how far in front of a rod its feet can still play the ball, and how far behind they still touch it. */
const REACH = 10;
const BEHIND = -1.5;
const EDGE = TABLE_FOR_BOTS.halfWidth - TABLE_FOR_BOTS.ballRadius;

/**
 * Lets one person play with one pointer. You steer the line nearest the ball,
 * and your other lines cover the ball's path by themselves. Everything obeys the
 * same limits as a bot: a rod only moves as fast as a hand could.
 */
export class Human implements Controller {
  /** Where you point, in cm across the table. */
  aim = 0;
  charging = false;
  private released = -1;
  private time = 0;

  press(): void {
    this.charging = true;
  }
  release(): void {
    if (this.charging) this.released = this.time;
    this.charging = false;
  }

  decide({ t, ball, me }: Observation): unknown {
    this.time = t;
    const kicking = t - this.released < KICK_SECONDS;
    const { rods } = TABLE_FOR_BOTS;
    // The nearest line that still has the ball in front of it, or else the goalie.
    const mine = Math.max(0, rods.findLastIndex(({ x }) => ball.x - x > BEHIND));
    return rods.map(({ x, men, travel }, i) => {
      const ahead = ball.x - x;
      const wanted = i === mine ? this.aim : crossing(ball, x);
      const now = me[i]!.y;
      let y = now;
      let best = Infinity;
      for (const man of men) {
        const target = Math.min(travel, Math.max(-travel, wanted - man));
        // Prefer the figure that gets there, then the one that is closest already.
        const cost = 4 * Math.abs(target + man - wanted) + Math.abs(target - now);
        if (cost < best) [best, y] = [cost, target];
      }
      // Lines the ball has passed lift their feet, so your own shots get through.
      if (ahead < BEHIND) return { y, angle: LIFTED };
      const playing = i === mine && ahead < REACH;
      return { y, angle: playing && kicking ? FOLLOW_THROUGH : playing && this.charging ? WIND_UP : 0 };
    });
  }
}

/** Where a ball coming towards a line will cross it, bounces off the sides included. */
function crossing(ball: Observation["ball"], x: number): number {
  const time = (x - ball.x) / ball.vx;
  if (!(time > 0 && time < 0.7)) return ball.y;
  let y = ball.y + ball.vy * time;
  while (Math.abs(y) > EDGE) y = Math.sign(y) * 2 * EDGE - y;
  return y;
}
