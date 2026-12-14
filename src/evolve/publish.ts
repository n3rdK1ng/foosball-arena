import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { readBot } from "../arena/read-bot.ts";
import type { Evals } from "./evals.ts";
import type { LeagueState, PlayerRound } from "./league.ts";

const BOTS = resolve(import.meta.dirname, "../../bots");

/** What visitors get to see of a league. Only what is listed here leaves the machine. */
export interface PublicLeague {
  id: string;
  startedAt: string;
  table: string;
  players: { id: string; name: string }[];
  bots: LeagueState["bots"];
  champions: LeagueState["champions"];
  rounds: PublicRound[];
}
export interface PublicRound {
  number: number;
  result: LeagueState["rounds"][number]["result"];
  scores: [number, number][];
  seeds: number[];
  highlight: number;
  players: PublicPlayerRound[];
}
export type PublicPlayerRound = Pick<
  PlayerRound,
  "player" | "bot" | "promoted" | "champion" | "fitness" | "championFitness" | "duel" | "practice" | "usage" | "seconds"
>;

export function publicLeague(state: LeagueState): PublicLeague {
  const { id, startedAt, table, champions } = state;
  return {
    id,
    startedAt,
    table,
    champions,
    players: state.players.map(({ id, name }) => ({ id, name })),
    bots: state.bots.map(({ id, player, round, parent, fitness, style }) => ({ id, player, round, parent, fitness, style })),
    rounds: state.rounds.map(({ number, result, scores, seeds, highlight, players }) => ({
      number,
      result,
      scores,
      seeds,
      highlight,
      players: players.map(({ player, bot, promoted, champion, fitness, championFitness, duel, practice, usage, seconds }) => ({
        player,
        bot,
        promoted,
        champion,
        fitness,
        championFitness,
        duel,
        practice,
        usage,
        seconds,
      })),
    })),
  };
}

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/;

/** Throws if a text mentions this machine or a person. Models write freely, and they see where they run. */
export function assertPublishable(name: string, text: string, { home = homedir(), user = userInfo().username } = {}): void {
  const found = EMAIL.test(text)
    ? "an email address"
    : text.includes(home) || /\/(var\/folders|private\/tmp|Users|home)\//.test(text)
      ? "a path on this computer"
      : new RegExp(`\\b${user}\\b`, "i").test(text)
        ? "your user name"
        : undefined;
  if (found) throw new Error(`${name} contains ${found}, so it was not published`);
}

/** Writes the public part of a league into an empty folder. */
export async function exportLeague(run: string, target: string): Promise<void> {
  const files = new Map<string, string>();
  const state = JSON.parse(await readFile(join(run, "league.json"), "utf8")) as LeagueState;
  files.set("league.json", JSON.stringify(publicLeague(state)));
  const evals = await readFile(join(run, "evals.json"), "utf8").catch(() => undefined);
  if (evals) files.set("evals.json", JSON.stringify(JSON.parse(evals) as Evals));
  for (const folder of ["bots", "notes"]) {
    for (const name of await readdir(join(run, folder))) files.set(`${folder}/${name}`, await readFile(join(run, folder, name), "utf8"));
  }
  // The two bots every model is measured against, so visitors can play them too.
  files.set("bots/starter.js", await readBot(join(BOTS, "rookie.js")));
  files.set("bots/regular.js", await readBot(join(BOTS, "regular.js")));
  for (const [name, text] of files) assertPublishable(name, text);

  await rm(target, { recursive: true, force: true });
  for (const folder of ["bots", "notes"]) await mkdir(join(target, folder), { recursive: true });
  for (const [name, text] of files) await writeFile(join(target, name), text);
}
