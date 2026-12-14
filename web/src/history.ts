import { percent, plural, type League, type PublicRound, type Side } from "./data.ts";
import { el } from "./dom.ts";
import { describe } from "./tip.ts";

type Watch = (round: PublicRound, match: number) => void;

/** One cube per match on a chrome rod, pushed towards whoever won it, like the scorers on the table. */
function rail(league: League, round: PublicRound, watch: Watch): HTMLElement {
  const matches = round.scores.map((score, index) => ({ score, index }));
  const groups = [
    { kind: "white", matches: matches.filter(({ score: [a, b] }) => a > b) },
    { kind: "drawn", matches: matches.filter(({ score: [a, b] }) => a === b) },
    { kind: "grey", matches: matches.filter(({ score: [a, b] }) => a < b) },
  ];
  return el(
    "div",
    { class: "rail" },
    ...groups.map(({ kind, matches }) =>
      el(
        "span",
        {},
        ...matches.map(({ score: [a, b], index }) => {
          const best = index === round.highlight;
          const text = `Match ${index + 1}: ${league.shortName(0)} ${a}, ${league.shortName(1)} ${b}`;
          const cube = el("button", {
            type: "button",
            class: `cube ${kind}${best ? " best" : ""}`,
            "aria-label": `Watch ${text}`,
            data: { match: `${round.number}/${index}` },
            onclick: () => watch(round, index),
          });
          describe(cube, () => [text, best && el("small", {}, "The closest match of the round")]);
          return cube;
        }),
      ),
    ),
  );
}

function outcome(league: League, round: PublicRound, side: Side): HTMLElement {
  const entry = round.players.find(({ player }) => league.sideOf(player) === side)!;
  const { bot, promoted, fitness, championFitness, duel } = entry;
  const [title, detail] = !bot
    ? ["Kept its champion", "It handed in no new bot this round."]
    : promoted
      ? ["New champion", `The rewrite took ${percent(fitness!)} of the points in testing. Its old champion took ${percent(championFitness!)}.`]
      : ["Rewrite rejected", `It took ${percent(fitness!)} of the points in testing against ${percent(championFitness!)} for the champion, and ${percent(duel!)} when the two met.`];
  return el(
    "div",
    {},
    el("h4", {}, el("i", { class: `chip ${side === 0 ? "white" : "grey"}` }), `${league.shortName(side)}: ${title.toLowerCase()}`),
    el("p", {}, detail),
  );
}

export function drawHistory(league: League, watch: Watch): HTMLElement[] {
  const { rounds } = league.state;
  const won = [rounds.filter(({ result: r }) => r.wins > r.losses).length, rounds.filter(({ result: r }) => r.losses > r.wins).length];
  const summary = `${league.shortName(0)} won ${plural(won[0]!, "round")} and ${league.shortName(1)} won ${won[1]}. Every cube is a match: pick one to watch it. It is played again in your browser, from the same code and the same seed.`;
  return [
    el("header", { class: "head" }, el("h2", {}, "History"), el("p", {}, summary)),
    el(
      "ol",
      { class: "rounds", reversed: true },
      ...rounds.toReversed().map((round) => {
        const { wins, losses, draws, goalsFor, goalsAgainst } = round.result;
        const winner = wins === losses ? "Level" : `${league.shortName(wins > losses ? 0 : 1)} won`;
        const [high, low] = [Math.max(wins, losses), Math.min(wins, losses)];
        return el(
          "li",
          { class: "round" },
          el(
            "div",
            { class: "verdict" },
            el("h3", {}, `Round ${round.number}`),
            el("p", {}, `${winner}, ${high} to ${low}`),
            el("small", {}, `${draws} drawn, goals ${goalsFor} to ${goalsAgainst}`),
          ),
          el("div", {}, rail(league, round, watch), el("div", { class: "outcomes" }, outcome(league, round, 0), outcome(league, round, 1))),
        );
      }),
    ),
  ];
}

export function markWatched(round: number, match: number): void {
  for (const cube of document.querySelectorAll<HTMLElement>(".cube")) {
    const on = cube.dataset["match"] === `${round}/${match}`;
    cube.classList.toggle("watched", on);
    cube.ariaCurrent = on ? "true" : null;
  }
}
