import type { LeagueState } from "../../src/evolve/league.ts";
import type { MatchEvent, TeamStats } from "../../src/sim/match.ts";

export type { LeagueState, Round } from "../../src/evolve/league.ts";

interface ReplayFile {
  round: number;
  home: { player: string; bot: string };
  away: { player: string; bot: string };
  score: [number, number];
  seconds: number;
  stats: [TeamStats, TeamStats];
  events: MatchEvent[];
  hz: number;
  stride: number;
  frames: string;
}
export interface Replay extends Omit<ReplayFile, "frames"> {
  frames: Int16Array;
  count: number;
}

async function load<T>(path: string): Promise<T> {
  const response = await fetch(`/data/${path}`);
  // The dev server answers unknown paths with the page itself.
  if (!response.ok || !response.headers.get("content-type")?.includes("json")) throw new Error(`${path} not found`);
  return response.json() as Promise<T>;
}

export const loadLeague = (): Promise<LeagueState> => load("league.json");

export async function loadReplay(name: string): Promise<Replay> {
  const file = await load<ReplayFile>(`replays/${name}`);
  const bytes = Uint8Array.from(atob(file.frames), (char) => char.charCodeAt(0));
  const frames = new Int16Array(bytes.buffer);
  return { ...file, frames, count: frames.length / file.stride };
}
