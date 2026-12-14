import type { Controller } from "../../src/sim/match.ts";
import { TABLE_FOR_BOTS, type Observation } from "../../src/sim/observe.ts";
import { ROD_HEIGHT } from "../../src/sim/table.ts";

const KICK_SECONDS = 0.2;
/** A shot let go this long before the ball arrives still counts. */
const BUFFER_SECONDS = 0.35;
/** In cm: pointing this close to where the ball will be puts the figure right on it. */
const MAGNET = 9;
const WIND_UP = -0.75;
const FOLLOW_THROUGH = 1.2;
const LIFTED = 1.45;
/** In cm: how far in front of a rod its feet can still play the ball, and how far behind they still touch it. */
const REACH = 10;
const BEHIND = -1.5;
/** Height of the rods above the glass, in cm. */
const ROD_CM = ROD_HEIGHT * 10;
/** In cm: a figure this far to the side of the ball misses it. */
const CLEAR = 4.5;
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
  /** When you last let go, and when that shot was struck. */
  private released = -1;
  private struck = -1;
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
    const { rods, reactionDelay } = TABLE_FOR_BOTS;
    // The nearest line that still has the ball in front of it, or else the goalie.
    const mine = Math.max(0, rods.findLastIndex(({ x }) => ball.x - x > BEHIND));
    // The ball is seen late, so play it where it is by now.
    const now = { ...ball, x: ball.x + ball.vx * reactionDelay, y: ball.y + ball.vy * reactionDelay };
    const reachable = now.x - rods[mine]!.x;
    if (this.released >= 0 && reachable > BEHIND && reachable < REACH) {
      if (t - this.released < BUFFER_SECONDS) this.struck = t;
      this.released = -1;
    }
    const kicking = this.struck >= 0 && t - this.struck < KICK_SECONDS;
    return rods.map(({ x, men, travel }, i) => {
      const ahead = now.x - x;
      const meet = crossing(now, x);
      const wanted = i !== mine || Math.abs(this.aim - meet) < MAGNET ? meet : this.aim;
      const at = me[i]!.y;
      let y = at;
      let best = Infinity;
      for (const man of men) {
        const target = Math.min(travel, Math.max(-travel, wanted - man));
        // Prefer the figure that gets there, then the one that is closest already.
        const cost = 4 * Math.abs(target + man - wanted) + Math.abs(target - at);
        if (cost < best) [best, y] = [cost, target];
      }
      // Lines the ball has passed lift their feet, so your own shots get through.
      if (ahead < BEHIND) return { y, angle: LIFTED };
      // Feet in front of the ball would drag it back on their way down: step aside first.
      const { angle } = me[i]!;
      if (ahead < REACH && angle > Math.atan2(ahead, ROD_CM) + 0.1 && !(i === mine && kicking)) {
        const gap = Math.min(...men.map((man) => Math.abs(at + man - now.y)));
        if (gap < CLEAR) {
          const side = y + CLEAR <= travel ? CLEAR : -CLEAR;
          return { y: y + side, angle: LIFTED };
        }
        return { y: at, angle: i === mine ? WIND_UP : 0 };
      }
      if (i !== mine) return { y, angle: 0 };
      const ready = this.charging || this.released >= 0;
      return { y, angle: kicking ? FOLLOW_THROUGH : ready ? WIND_UP : 0 };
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

/** The same bot with slower hands, so a person has a chance. `share` is the part of its top speeds it keeps. */
export function slowHands(bot: Controller, share: number): Controller {
  if (share >= 1) return bot;
  return {
    decide(observation) {
      const commands = bot.decide(observation);
      if (!Array.isArray(commands)) return commands;
      return commands.map((command) => {
        if (typeof command !== "object" || command === null) return command;
        const { slideSpeed = 1, spinSpeed = 1 } = command as { slideSpeed?: number; spinSpeed?: number };
        return { ...command, slideSpeed: slideSpeed * share, spinSpeed: spinSpeed * share };
      });
    },
  };
}
