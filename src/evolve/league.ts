import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { MatchPool } from "../arena/pool.ts";
import { readBot } from "../arena/read-bot.ts";
import { seriesJobs, summarise, type MatchReport, type SeriesResult } from "../arena/series.ts";
import { createRng } from "../sim/math.ts";
import type { Team } from "../sim/table.ts";
import { Evaluator } from "./evals.ts";
import { describeUsage, type Langfuse } from "./langfuse.ts";
import { rewriteBot, totalUsage, type Usage } from "./rewrite.ts";
import { describeMatches } from "./report.ts";

const BOTS = resolve(import.meta.dirname, "../../bots");

export interface Player {
  id: string;
  name: string;
  /** "claude/<model>" for Claude Code, otherwise an OpenCode model as provider/model. */
  model: string;
  variant?: string;
}

export interface BotRecord {
  id: string;
  player: string;
  round: number;
  parent: string | null;
  /** Share of points won against this round's gauntlet. */
  fitness: number;
  /** How it plays, for example "busy, shoots from the back". */
  style: string;
}

export interface PlayerRound {
  player: string;
  /** The bot written this round, if it could play at all. */
  bot: string | null;
  promoted: boolean;
  champion: string;
  fitness: number | null;
  championFitness: number | null;
  /** Share of points won against its own champion. */
  duel: number | null;
  problem?: string;
  practice: { opponent: string; points: number }[];
  usage: Usage;
  seconds: number;
}

export interface Round {
  number: number;
  players: PlayerRound[];
  /** The official series between champions, from the first player's side. */
  result: SeriesResult;
  scores: [number, number][];
  /** Each seed was played twice with sides swapped, so any of these matches can be replayed. */
  seeds: number[];
  /** Index of the match most worth watching. */
  highlight: number;
}

export interface LeagueState {
  id: string;
  /** The version of the physics it is played on. Replays only work on the same one. */
  table: string;
  startedAt: string;
  players: [Player, Player];
  bots: BotRecord[];
  /** Every champion each player has had, oldest first. */
  champions: Record<string, string[]>;
  rounds: Round[];
}

export interface LeagueOptions {
  practiceCalls: number;
  timeoutMs: number;
  stallMs: number;
  /** Seeds per opponent when judging a new bot. */
  judgeSeeds: number;
  /** Seeds in the official series. */
  officialSeeds: number;
  /** Seeds per pair of bots when rating them all. */
  evalSeeds: number;
}

const DEFAULTS: LeagueOptions = { practiceCalls: 12, timeoutMs: 25 * 60_000, stallMs: 6 * 60_000, judgeSeeds: 12, officialSeeds: 15, evalSeeds: 6 };
/** Change this whenever the physics or the rules change. */
const TABLE = "g500-1";
const EXPLORE_EVERY = 3;
const MAX_FAULT_SHARE = 0.1;

const seedsFor = (league: string, purpose: string, count: number): number[] => {
  let hash = 2166136261;
  for (const char of `${league}/${purpose}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  const rng = createRng(hash);
  return Array.from({ length: count }, () => Math.floor(rng() * 2 ** 31));
};

/** Sorts a bot into a coarse playing style, so unusual bots are kept even if they are not the best. */
export function styleOf(matches: readonly { report: MatchReport; team: Team }[]): string {
  let shots = 0;
  let fromAttack = 0;
  for (const { report, team } of matches) {
    for (const event of report.events) {
      if (event.type !== "shot" || event.team !== team) continue;
      shots++;
      if (event.role === "attack") fromAttack++;
    }
  }
  const perMatch = shots / (matches.length || 1);
  const pace = perMatch < 10 ? "patient" : perMatch < 25 ? "balanced" : "busy";
  return `${pace}, shoots from the ${shots > 0 && fromAttack / shots >= 0.5 ? "front" : "back"}`;
}

/** Two models take turns improving their own bots, then their champions meet. */
export class League {
  private readonly options: LeagueOptions;
  readonly state: LeagueState;
  private readonly dir: string;
  private readonly pool: MatchPool;
  private readonly langfuse: Langfuse | undefined;
  private readonly evaluator: Evaluator;

  private constructor(
    dir: string,
    state: LeagueState,
    pool: MatchPool,
    langfuse: Langfuse | undefined,
    options: Partial<LeagueOptions>,
  ) {
    this.dir = dir;
    this.state = state;
    this.pool = pool;
    this.langfuse = langfuse;
    this.options = { ...DEFAULTS, ...options };
    this.evaluator = new Evaluator(pool, seedsFor(state.id, "evals", this.options.evalSeeds));
  }

  /** Continues the league in this folder, or starts a new one. */
  static async open(
    dir: string,
    players: [Player, Player],
    pool: MatchPool,
    langfuse?: Langfuse,
    options: Partial<LeagueOptions> = {},
  ): Promise<League> {
    for (const sub of ["bots", "notes", "reports"]) {
      await mkdir(join(dir, sub), { recursive: true });
    }
    const saved = await readFile(join(dir, "league.json"), "utf8").catch(() => undefined);
    if (saved) {
      const state = JSON.parse(saved) as LeagueState;
      const ids = (list: readonly Player[]) => list.map(({ id }) => id).join(" and ");
      if (ids(state.players) !== ids(players)) {
        throw new Error(`This league is between ${ids(state.players)}. Pick another name to start a new one.`);
      }
      if (state.table !== TABLE) throw new Error("This league was played on an older table. Pick another name to start a new one.");
      // The same players may switch models, for example from free to paid.
      return new League(dir, { ...state, players }, pool, langfuse, options);
    }
    const state: LeagueState = {
      id: dir.split("/").at(-1)!,
      table: TABLE,
      startedAt: new Date().toISOString(),
      players,
      bots: [],
      champions: {},
      rounds: [],
    };
    const league = new League(dir, state, pool, langfuse, options);
    for (const { id: player } of players) {
      const id = `${player}-0`;
      await league.saveBot(id, await readBot(join(BOTS, "rookie.js")));
      state.bots.push({ id, player, round: 0, parent: null, fitness: 0, style: "starter" });
      state.champions[player] = [id];
    }
    await league.save();
    return league;
  }

  private async save(): Promise<void> {
    await writeFile(join(this.dir, "league.json"), JSON.stringify(this.state, null, 1));
  }

  private source = (id: string): Promise<string> => readBot(join(this.dir, "bots", `${id}.js`));
  private async saveBot(id: string, source: string): Promise<void> {
    await writeFile(join(this.dir, "bots", `${id}.js`), source);
  }
  private champion = (player: string): string => this.state.champions[player]!.at(-1)!;
  private rivalOf = (player: string): Player => this.state.players.find(({ id }) => id !== player)!;

  async playRound(): Promise<Round> {
    const number = this.state.rounds.length + 1;
    console.log(`\nRound ${number}`);
    // Both write at the same time and are judged against last round's champions,
    // so neither gains from going first.
    const drafts = await Promise.all(this.state.players.map((player) => this.develop(player, number)));
    const judged: PlayerRound[] = [];
    const promotions: [string, string][] = [];
    for (const draft of drafts) {
      const outcome = await this.judge(draft, number);
      judged.push(outcome);
      if (outcome.promoted) promotions.push([outcome.player, outcome.bot!]);
    }
    for (const [player, bot] of promotions) this.state.champions[player]!.push(bot);
    for (const outcome of judged) outcome.champion = this.champion(outcome.player);

    const round = await this.official(number, judged);
    this.state.rounds.push(round);
    await this.save();
    await this.rateBots();
    return round;
  }

  /** Plays every bot of the league against every other, rejected ones too. */
  private async rateBots(): Promise<void> {
    // Both players start with the same bot, so it is only rated once.
    const own = this.state.bots.filter(({ round }) => round > 0);
    const bots = [
      { id: "starter", source: await readBot(join(BOTS, "rookie.js")) },
      { id: "regular", source: await readBot(join(BOTS, "regular.js")) },
      ...(await Promise.all(own.map(async ({ id }) => ({ id, source: await this.source(id) })))),
    ];
    const evals = await this.evaluator.rateAll(bots);
    await writeFile(join(this.dir, "evals.json"), JSON.stringify(evals, null, 1));
    const best = evals.bots.slice(0, 4).map(({ id, rating }) => `${id} ${rating}`);
    console.log(`  Ratings: ${best.join(", ")}`);
  }

  private async develop(player: Player, round: number) {
    const previous = this.state.rounds.at(-1)?.players.find((entry) => entry.player === player.id);
    const stuck = previous !== undefined && previous.bot === null;
    const explore = stuck || round % EXPLORE_EVERY === 0;
    const mine = this.state.bots.filter((bot) => bot.player === player.id);
    const champion = mine.find(({ id }) => id === this.champion(player.id))!;
    const others = this.elites(mine).filter(({ id }) => id !== champion.id);
    const rng = createRng(seedsFor(this.state.id, `${round}/${player.id}/parent`, 1)[0]!);
    const other = others[Math.floor(rng() * others.length)];
    // Most rounds improve the champion. Every third starts from an unusual bot
    // instead, which is how a style that loses today can still win later.
    const parent = explore && other ? other : champion;
    const inspiration = parent === champion ? other : champion;

    const prompt = [
      `Round ${round}. Read AGENTS.md, notes.md, REPORT.md and bot.js, then improve bot.js.`,
      stuck
        ? "Last round you handed in no new bot: small changes to this one lead nowhere. Write a new decide() from scratch around a better idea, then practise until it works."
        : explore
        ? "This is an EXPLORATION round: try a clearly different idea or style of play rather than tuning numbers. It is fine if it might fail."
        : "Find the biggest weakness the report shows and fix it. Prefer one or two well-reasoned changes over many small ones.",
      ...(inspiration ? [`inspiration.js is another of your bots (${inspiration.style}). Borrow from it if it helps.`] : []),
      `Use the practice tool after every change: keep what earns more points and undo what does not. You have ${this.options.practiceCalls} practice calls, so do not stop after a few failures. Change one thing at a time, and when an idea fails, work out why from the report before the next one.`,
      "Always hand in your best NEW version in bot.js, even if practice says it is a little worse than the old one. It is tested against your champion afterwards and only replaces it if it is better, so a failed rewrite costs you nothing. Handing back the old code wastes the round.",
      "Before you finish, update notes.md with what you learned this round.",
    ].join("\n");

    const rewrite = await rewriteBot({
      model: player.model,
      ...(player.variant && { variant: player.variant }),
      home: join(this.dir, "agents", player.id),
      prompt,
      bot: await this.source(parent.id),
      notes: await this.read(`notes/${player.id}-${round - 1}.md`, "# Notes\n\nNothing yet.\n"),
      report: await this.read(`reports/${player.id}.md`, "No matches yet. Your bot.js is the standard starting bot.\n"),
      ...(inspiration && { inspiration: await this.source(inspiration.id) }),
      partners: { "my-champion": await this.source(champion.id), regular: await readBot(join(BOTS, "regular.js")) },
      practiceCalls: this.options.practiceCalls,
      practiceSeeds: seedsFor(this.state.id, `${round}/practice`, 12),
      timeoutMs: this.options.timeoutMs,
      stallMs: this.options.stallMs,
    });
    await writeFile(join(this.dir, "notes", `${player.id}-${round}.md`), rewrite.notes);
    console.log(`  ${player.name} wrote for ${Math.round((rewrite.end - rewrite.start) / 1000)} s: ${describeUsage(rewrite)}`);
    if (rewrite.error) console.log(`  ${player.name}: ${rewrite.error}`);
    const trace = await this.langfuse?.traceRewrite(rewrite, {
      league: this.state.id,
      round,
      player: player.id,
      model: player.model,
    });
    const changed = rewrite.bot.trim() !== (await this.source(parent.id)).trim();
    return { player, parent, rewrite, changed, trace };
  }

  private read = (path: string, fallback: string): Promise<string> =>
    readFile(join(this.dir, path), "utf8").catch(() => fallback);

  /** The best bot of each playing style. */
  private elites(bots: readonly BotRecord[]): BotRecord[] {
    const best = new Map<string, BotRecord>();
    for (const bot of bots) if (bot.fitness >= (best.get(bot.style)?.fitness ?? 0)) best.set(bot.style, bot);
    return [...best.values()];
  }

  private async judge(draft: Awaited<ReturnType<League["develop"]>>, round: number): Promise<PlayerRound> {
    const { player, parent, rewrite, changed, trace } = draft;
    const outcome: PlayerRound = {
      player: player.id,
      bot: null,
      promoted: false,
      champion: this.champion(player.id),
      fitness: null,
      championFitness: null,
      duel: null,
      practice: rewrite.practice.map(({ opponent, points }) => ({ opponent, points })),
      usage: totalUsage(rewrite.steps),
      seconds: Math.round((rewrite.end - rewrite.start) / 1000),
    };
    const problem = changed ? await this.checkPlayable(rewrite.bot) : (rewrite.error ?? "bot.js was not changed");
    if (problem) {
      outcome.problem = problem;
      console.log(`  ${player.name}: no new bot (${problem.split("\n")[0]})`);
      if (trace) await this.langfuse?.score(trace, { promoted: false });
      return outcome;
    }

    const rival = this.rivalOf(player.id).id;
    const gauntlet = [
      await readBot(join(BOTS, "regular.js")),
      ...(await Promise.all(this.state.champions[rival]!.slice(-4).map(this.source))),
      ...(await Promise.all(this.state.champions[player.id]!.slice(-3, -1).map(this.source))),
    ];
    const seeds = seedsFor(this.state.id, `${round}/judge`, this.options.judgeSeeds);
    const champion = await this.source(outcome.champion);
    const run = (bot: string) => this.pool.playAll(gauntlet.flatMap((opponent) => seriesJobs(bot, opponent, seeds)));
    const [mine, theirs, duel] = await Promise.all([
      run(rewrite.bot),
      run(champion),
      this.pool.playAll(seriesJobs(rewrite.bot, champion, seedsFor(this.state.id, `${round}/duel`, 10))),
    ]);
    const fitness = summarise(mine).points;
    const championFitness = summarise(theirs).points;
    const { points: duelPoints, pointsAgainst: championDuelPoints } = summarise(duel);
    // It must do better overall: against past champions of both sides and head to head.
    const promoted = fitness - championFitness + (duelPoints - championDuelPoints) > 0;
    const id = `${player.id}-${round}`;
    const style = styleOf(mine.map((report, i) => ({ report, team: (i % 2) as Team })));
    await this.saveBot(id, rewrite.bot);
    this.state.bots.push({ id, player: player.id, round, parent: parent.id, fitness, style });
    console.log(
      `  ${player.name}: ${percent(fitness)} against the gauntlet (champion ${percent(championFitness)}), ` +
        `${percent(duelPoints)} to ${percent(championDuelPoints)} head to head → ${promoted ? "NEW CHAMPION" : "not promoted"}`,
    );
    if (trace) await this.langfuse?.score(trace, { fitness, duel: duelPoints, promoted });
    return { ...outcome, bot: id, fitness, championFitness, duel: duelPoints, promoted };
  }

  private async checkPlayable(source: string): Promise<string | undefined> {
    try {
      const statue = await readBot(join(BOTS, "statue.js"));
      const report = await this.pool.play({ home: source, away: statue, seed: 1 });
      const share = report.stats[0].faults / (report.seconds * 60);
      if (share > MAX_FAULT_SHARE) return `${percent(share)} of its decisions failed: ${report.errors[0][0] ?? ""}`;
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  private async official(number: number, judged: PlayerRound[]): Promise<Round> {
    const [a, b] = this.state.players;
    const bots = [await this.source(this.champion(a.id)), await this.source(this.champion(b.id))] as const;
    const seeds = seedsFor(this.state.id, `${number}/official`, this.options.officialSeeds);
    const jobs = seriesJobs(...bots, seeds);
    const reports = await this.pool.playAll(jobs);
    const result = summarise(reports);
    console.log(`  Official series: ${a.name} ${result.wins}–${result.losses} ${b.name} (${result.draws} drawn)`);

    for (const [i, player] of this.state.players.entries()) {
      const matches = reports.map((report, match) => ({ report, team: ((match + i) % 2) as Team }));
      const outcome = judged.find((entry) => entry.player === player.id)!;
      await writeFile(join(this.dir, "reports", `${player.id}.md`), this.writeReport(number, i, result, outcome, matches));
    }

    // Show the closest match, and among those the one with the most goals.
    const excitement = ({ score: [x, y] }: MatchReport) => x + y - 3 * Math.abs(x - y);
    const highlight = reports.reduce((top, report, i) => (excitement(report) > excitement(reports[top]!) ? i : top), 0);
    const scores = reports.map(({ score: [x, y] }, i): [number, number] => (i % 2 === 0 ? [x, y] : [y, x]));
    return { number, players: judged, result, scores, seeds, highlight };
  }

  private writeReport(
    round: number,
    index: number,
    result: SeriesResult,
    outcome: PlayerRound,
    matches: { report: MatchReport; team: Team }[],
  ): string {
    const [wins, losses] = index === 0 ? [result.wins, result.losses] : [result.losses, result.wins];
    const rewrite = outcome.problem
      ? `Your rewrite could not be used: ${outcome.problem}. Your previous champion played instead.`
      : outcome.promoted
        ? `Your rewrite became your new champion: ${percent(outcome.fitness!)} of points against the gauntlet, up from ${percent(outcome.championFitness!)}.`
        : `Your rewrite was NOT good enough: ${percent(outcome.fitness!)} of points against the gauntlet, while your champion got ${percent(outcome.championFitness!)}, and it took ${percent(outcome.duel!)} of points when they met. Your previous champion played instead.`;
    return [
      `# Report on round ${round}`,
      "",
      rewrite,
      "",
      `## Official series against your rival's champion: ${wins} won, ${result.draws} drawn, ${losses} lost`,
      "",
      describeMatches(matches, { conceded: 3, scored: 1 }),
      "",
    ].join("\n");
  }
}

const percent = (share: number): string => `${Math.round(share * 100)}%`;
