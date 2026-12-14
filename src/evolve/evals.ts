import type { MatchPool } from "../arena/pool.ts";
import { matchPoints, seriesJobs, type MatchReport } from "../arena/series.ts";
import { ROLES, type Role, type Team } from "../sim/table.ts";

export interface BotSource {
  id: string;
  source: string;
}

/** How one bot did against every other bot of the league. */
export interface BotEval {
  id: string;
  /** Strength on the Elo scale. The starting bot is 1000. */
  rating: number;
  matches: number;
  /** Average points per match. */
  points: number;
  perMatch: {
    goals: number;
    conceded: number;
    shots: number;
    onTarget: number;
    saves: number;
    ownGoals: number;
    /** Balls lost by holding on too long or getting stuck. */
    held: number;
    offTable: number;
  };
  possession: number;
  /** Top shot speed in m/s. */
  fastestShot: number;
  /** Goals per match by the line that scored them. */
  goalsBy: Record<Role, number>;
}

export interface Evals {
  /** Sorted by rating, best first. */
  bots: BotEval[];
  /** results[row][column]: goals for and against, and points share, of row against column. */
  results: ({ goals: [number, number]; share: number } | null)[][];
  matchesPerPair: number;
}

const STARTER_RATING = 1000;

/**
 * Ratings under which the results are most likely (Bradley-Terry), on the Elo
 * scale: 400 more means winning 10 times as often. `wins[i][j]` counts draws as half.
 */
export function rate(wins: readonly (readonly number[])[], anchor: number): number[] {
  const n = wins.length;
  let strength = wins.map(() => 1);
  for (let round = 0; round < 500; round++) {
    const next = strength.map((mine, i) => {
      // One imaginary draw against an average bot keeps unbeaten bots finite.
      let won = 0.5;
      let expected = 1 / (mine + 1);
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        won += wins[i]![j]!;
        expected += (wins[i]![j]! + wins[j]![i]!) / (mine + strength[j]!);
      }
      return won / expected;
    });
    strength = next;
  }
  return strength.map((s) => Math.round(STARTER_RATING + 400 * Math.log10(s / strength[anchor]!)));
}

const COUNTS = ["goals", "conceded", "shots", "onTarget", "saves", "ownGoals", "held", "offTable"] as const;

/** What one bot did against one opponent, summed over their matches. */
interface Tally {
  matches: number;
  /** Matches won, with draws as half. */
  won: number;
  points: number;
  possession: number;
  fastestShot: number;
  sum: BotEval["perMatch"];
  goalsBy: Record<Role, number>;
}
const emptyTally = (): Tally => ({
  matches: 0,
  won: 0,
  points: 0,
  possession: 0,
  fastestShot: 0,
  sum: { goals: 0, conceded: 0, shots: 0, onTarget: 0, saves: 0, ownGoals: 0, held: 0, offTable: 0 },
  goalsBy: { goalie: 0, defence: 0, midfield: 0, attack: 0 },
});

function addMatch(tally: Tally, report: MatchReport, team: Team): void {
  const [mine, theirs] = [report.score[team], report.score[1 - team]!];
  const stats = report.stats[team];
  tally.matches++;
  tally.won += mine > theirs ? 1 : mine === theirs ? 0.5 : 0;
  tally.points += matchPoints(mine, theirs);
  tally.possession += stats.possession;
  tally.sum.goals += mine;
  tally.sum.conceded += theirs;
  tally.sum.shots += stats.shots;
  tally.sum.onTarget += stats.shotsOnTarget;
  tally.sum.saves += stats.saves;
  for (const event of report.events) {
    if (event.type === "goal" && event.by === team && event.role) {
      if (event.ownGoal) tally.sum.ownGoals++;
      else tally.goalsBy[event.role]++;
    }
    if (event.type === "shot" && event.team === team) tally.fastestShot = Math.max(tally.fastestShot, event.speed / 10);
    if (event.type === "restart" && event.holder?.team === team) {
      if (event.reason === "off the table") tally.sum.offTable++;
      else tally.sum.held++;
    }
  }
}

function merge(tallies: readonly Tally[]): Tally {
  const total = emptyTally();
  for (const tally of tallies) {
    total.matches += tally.matches;
    total.won += tally.won;
    total.points += tally.points;
    total.possession += tally.possession;
    total.fastestShot = Math.max(total.fastestShot, tally.fastestShot);
    for (const key of COUNTS) total.sum[key] += tally.sum[key];
    for (const role of ROLES) total.goalsBy[role] += tally.goalsBy[role];
  }
  return total;
}

/** Remembers the pairs already played, so each round only adds the new bots' matches. */
export class Evaluator {
  private readonly pairs = new Map<string, Promise<[Tally, Tally]>>();
  private readonly pool: Pick<MatchPool, "playAll">;
  private readonly seeds: readonly number[];

  constructor(pool: Pick<MatchPool, "playAll">, seeds: readonly number[]) {
    this.pool = pool;
    this.seeds = seeds;
  }

  private play(a: BotSource, b: BotSource): Promise<[Tally, Tally]> {
    const key = `${a.id} ${b.id}`;
    const known = this.pairs.get(key);
    if (known) return known;
    const played = this.pool.playAll(seriesJobs(a.source, b.source, this.seeds)).then((reports): [Tally, Tally] => {
      const tallies: [Tally, Tally] = [emptyTally(), emptyTally()];
      reports.forEach((report, match) => {
        addMatch(tallies[0], report, (match % 2) as Team);
        addMatch(tallies[1], report, ((match + 1) % 2) as Team);
      });
      return tallies;
    });
    this.pairs.set(key, played);
    return played;
  }

  /** Plays every bot against every other. The first bot is the one rated 1000. */
  async rateAll(bots: readonly BotSource[]): Promise<Evals> {
    const grid: (Tally | null)[][] = bots.map(() => bots.map(() => null));
    await Promise.all(
      bots.flatMap((a, i) =>
        bots.slice(i + 1).map(async (b, k) => {
          const j = i + 1 + k;
          [grid[i]![j], grid[j]![i]] = await this.play(a, b);
        }),
      ),
    );
    const ratings = rate(grid.map((row) => row.map((tally) => tally?.won ?? 0)), 0);
    const order = bots.map((_, i) => i).sort((a, b) => ratings[b]! - ratings[a]!);
    return {
      bots: order.map((i) => {
        const { matches, points, possession, fastestShot, sum, goalsBy } = merge(grid[i]!.filter((tally) => tally !== null));
        const average = <K extends string>(sums: Record<K, number>) =>
          Object.fromEntries(Object.entries<number>(sums).map(([key, value]) => [key, round(value / matches)])) as Record<K, number>;
        return {
          id: bots[i]!.id,
          rating: ratings[i]!,
          matches,
          points: round(points / matches),
          perMatch: average(sum),
          possession: round(possession / matches),
          fastestShot: round(fastestShot),
          goalsBy: average(goalsBy),
        };
      }),
      results: order.map((i) =>
        order.map((j) => {
          const tally = grid[i]![j]!;
          return tally && { goals: [tally.sum.goals, tally.sum.conceded], share: round(tally.won / tally.matches) };
        }),
      ),
      matchesPerPair: this.seeds.length * 2,
    };
  }
}

const round = (value: number): number => Math.round(value * 1000) / 1000;
