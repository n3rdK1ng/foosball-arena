import type { Evals } from "../../src/evolve/evals.ts";
import type { PublicLeague, PublicPlayerRound, PublicRound } from "../../src/evolve/publish.ts";

export type { Evals, PublicLeague, PublicPlayerRound, PublicRound };
export type Side = 0 | 1;

const cache = new Map<string, Promise<string>>();
function text(path: string): Promise<string> {
  let file = cache.get(path);
  if (!file) {
    file = fetch(`/data/${path}`).then((response) => {
      // The dev server answers unknown paths with the page itself.
      if (!response.ok || response.headers.get("content-type")?.includes("html")) throw new Error(`${path} not found`);
      return response.text();
    });
    cache.set(path, file);
  }
  return file;
}

export const loadLeague = async (): Promise<PublicLeague> => JSON.parse(await text("league.json"));
export const loadEvals = async (): Promise<Evals | undefined> =>
  text("evals.json").then((file) => JSON.parse(file) as Evals).catch(() => undefined);
export const loadBot = (id: string): Promise<string> => text(`bots/${id}.js`);
export const loadNotes = (player: string, round: number): Promise<string> => text(`notes/${player}-${round}.md`);

/** Looks things up in a league by the IDs its files use. */
export class League {
  readonly state: PublicLeague;
  readonly evals: Evals | undefined;
  constructor(state: PublicLeague, evals: Evals | undefined) {
    this.state = state;
    this.evals = evals;
  }
  name = (side: Side): string => this.state.players[side]!.name;
  /** "Haiku 5.5" rather than "Claude Haiku 5.5", where space is short. */
  shortName = (side: Side): string => this.name(side).replace(/^Claude /, "");
  sideOf = (player: string): Side => (this.state.players[0]!.id === player ? 0 : 1);
  bot = (id: string) => this.state.bots.find((bot) => bot.id === id);
  /** The owner of a bot, or undefined for the two bots no model wrote. */
  ownerOf(id: string): Side | undefined {
    const bot = this.bot(id);
    return bot && bot.round > 0 ? this.sideOf(bot.player) : undefined;
  }
  label(id: string): string {
    const bot = this.bot(id);
    if (id === "regular") return "Regular bot";
    if (!bot || bot.round === 0) return "Starting bot";
    return `${this.shortName(this.sideOf(bot.player))}, round ${bot.round}`;
  }
  /** Both models start with the same bot, which is rated once. */
  rating(id: string): number | undefined {
    const key = this.bot(id)?.round === 0 ? "starter" : id;
    return this.evals?.bots.find((bot) => bot.id === key)?.rating;
  }
  isChampion = (id: string): boolean => Object.values(this.state.champions).some((list) => list.includes(id));
  championAfter = (round: PublicRound, side: Side): string => round.players.find(({ player }) => this.sideOf(player) === side)!.champion;
}

export const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
export const percent = (share: number): string => `${Math.round(share * 100)}%`;
export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : word.endsWith("h") ? "es" : "s"}`;
