import type { MatchResult } from "../sim/match.ts";

/** One match to play: bots are given as source code, home is team 0. */
export interface MatchJob {
  home: string;
  away: string;
  seed: number;
  seconds?: number;
  record?: boolean;
}
export interface MatchReport extends MatchResult {
  /** Errors thrown by each bot. */
  errors: [string[], string[]];
}

export interface SeriesResult {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  /** Win = 1, draw = 0.5, as a fraction of matches played. */
  points: number;
}

/** Each seed is played twice with sides swapped, so neither bot gains from the serve. */
export const seriesJobs = (a: string, b: string, seeds: readonly number[]): MatchJob[] =>
  seeds.flatMap((seed) => [
    { home: a, away: b, seed },
    { home: b, away: a, seed },
  ]);

/** Summarises reports in seriesJobs order from the first bot's point of view. */
export function summarise(reports: readonly Pick<MatchReport, "score">[]): SeriesResult {
  const total: SeriesResult = { played: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, points: 0 };
  reports.forEach(({ score }, i) => {
    const [mine, theirs] = i % 2 === 0 ? score : [score[1], score[0]];
    total.played++;
    total.goalsFor += mine;
    total.goalsAgainst += theirs;
    if (mine > theirs) total.wins++;
    else if (mine < theirs) total.losses++;
    else total.draws++;
  });
  total.points = total.played ? (total.wins + total.draws / 2) / total.played : 0;
  return total;
}
