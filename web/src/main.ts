import { League, loadEvals, loadLeague, type PublicRound } from "./data.ts";
import { $, calm, el } from "./dom.ts";
import { drawEvals } from "./evals.ts";
import { drawHistory, markWatched } from "./history.ts";
import { drawPlayers } from "./players.ts";
import { Stage } from "./stage.ts";

function show(id: string, content: HTMLElement[]): void {
  $(id).replaceChildren(...content);
  $(id).hidden = false;
}

function drawIntro(league: League): void {
  const { rounds } = league.state;
  const matches = rounds.reduce((sum, { scores }) => sum + scores.length, 0);
  const written = league.state.bots.filter(({ round }) => round > 0).length;
  show("intro", [
    el("h1", {}, `${league.name(0)} and ${league.name(1)} play table football by writing code`),
    el(
      "div",
      {},
      el(
        "p",
        {},
        "Neither model moves a rod itself. Each writes a program that sees the ball a tenth of a second late and steers four rods. After every series it reads what went wrong, practises, and rewrites the program. A rewrite only plays if it beats the model's own champion.",
      ),
      el("p", {}, `So far: ${rounds.length} rounds, ${matches} matches, ${written} rewrites.`),
    ),
  ]);
}

/** #r3m12 opens match 12 of round 3. */
function linkedMatch(rounds: readonly PublicRound[]): [PublicRound, number] | undefined {
  const [, number, match] = /^#r(\d+)m(\d+)$/.exec(location.hash) ?? [];
  const round = rounds.find((entry) => entry.number === Number(number));
  const index = Number(match) - 1;
  return round && round.scores[index] ? [round, index] : undefined;
}

async function start(): Promise<void> {
  const [state, evals] = await Promise.all([loadLeague(), loadEvals()]);
  const league = new League(state, evals);
  const latest = state.rounds.at(-1);
  if (!latest) throw new Error("No rounds have been played yet");

  const stage = new Stage(league);
  stage.onWatch = markWatched;
  const watch = (round: PublicRound, match: number) => {
    history.replaceState(null, "", `#r${round.number}m${match + 1}`);
    scrollTo({ top: 0, behavior: calm.matches ? "auto" : "smooth" });
    void stage.watch(round, match);
  };

  drawIntro(league);
  show("history", drawHistory(league, watch));
  if (evals) show("evals", drawEvals(league, evals));
  show("players", drawPlayers(league, (bot) => stage.openSetup(bot)));

  const champions = state.players.map(({ id }) => state.champions[id]!.at(-1)!).filter((id) => league.ownerOf(id) !== undefined);
  const older = state.bots.filter(({ id, round }) => round > 0 && !champions.includes(id)).map(({ id }) => id);
  const strongest = champions.toSorted((a, b) => (league.rating(b) ?? 0) - (league.rating(a) ?? 0));
  const group = (label: string, ids: string[]) =>
    ids.length > 0 && el("optgroup", { label }, ...ids.map((id) => el("option", { value: id }, league.label(id))));
  $("opponent").append(
    ...[group("Champions", strongest), group("Written by hand", ["regular", "starter"]), group("Earlier bots", older.toReversed())].filter((node) => node !== false),
  );
  $("challenge").hidden = false;

  const linked = linkedMatch(state.rounds);
  if (linked) void stage.watch(...linked);
  else stage.watchLatest();
}

start().catch((error: unknown) => {
  console.warn(error);
  $("stage").hidden = true;
  $("empty").hidden = false;
});
