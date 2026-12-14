import { loadBot, loadNotes, percent, plural, type League, type Side } from "./data.ts";
import { el } from "./dom.ts";
import { drawMarkdown } from "./markdown.ts";

/** Lines of two files matched up, from their longest common subsequence. */
export function diffLines(before: string[], after: string[]): { kind: "same" | "gone" | "new"; text: string }[] {
  const width = after.length + 1;
  const common = new Uint16Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i * width + j] =
        before[i] === after[j] ? common[(i + 1) * width + j + 1]! + 1 : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);
    }
  }
  const lines: ReturnType<typeof diffLines> = [];
  let [i, j] = [0, 0];
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      lines.push({ kind: "same", text: after[j]! });
      i++;
      j++;
    } else if (j >= after.length || (i < before.length && common[(i + 1) * width + j]! >= common[i * width + j + 1]!)) {
      lines.push({ kind: "gone", text: before[i++]! });
    } else lines.push({ kind: "new", text: after[j++]! });
  }
  return lines;
}

const CONTEXT = 3;
function drawDiff(before: string, after: string): HTMLElement {
  const lines = diffLines(before.split("\n"), after.split("\n"));
  const near = lines.map((_, i) => lines.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some(({ kind }) => kind !== "same"));
  const code = el("pre", { class: "code diff", tabindex: 0 });
  let skipped = 0;
  const flush = () => {
    if (skipped) code.append(el("span", { class: "skip" }, `${plural(skipped, "unchanged line")}\n`));
    skipped = 0;
  };
  lines.forEach(({ kind, text }, i) => {
    if (!near[i]) return void skipped++;
    flush();
    code.append(el("span", { class: kind }, `${{ same: " ", gone: "−", new: "+" }[kind]} ${text}\n`));
  });
  flush();
  return code;
}

type Tab = "notes" | "changes" | "code";
const TABS: [Tab, string][] = [["notes", "Notes"], ["changes", "What changed"], ["code", "Code"]];

/** A shelf of every bot on the left, and whatever is inside the chosen one on the right. */
export function drawPlayers(league: League, challenge: (bot: string) => void): HTMLElement[] {
  const { rounds, bots, players } = league.state;
  let chosen = league.championAfter(rounds.at(-1)!, league.state.rounds.at(-1)!.result.wins >= league.state.rounds.at(-1)!.result.losses ? 0 : 1);
  let tab: Tab = "notes";
  let request = 0;

  const profile = (side: Side) => {
    const entries = rounds.map(({ players }) => players.find(({ player }) => league.sideOf(player) === side)!);
    const total = entries.reduce(
      (sum, { usage, seconds, practice }) => ({
        tokens: sum.tokens + usage.output + usage.reasoning,
        cost: sum.cost + usage.cost,
        minutes: sum.minutes + seconds / 60,
        practice: sum.practice + practice.length,
      }),
      { tokens: 0, cost: 0, minutes: 0, practice: 0 },
    );
    const promoted = entries.filter((entry) => entry.promoted).length;
    const best = league.rating(league.state.champions[players[side]!.id]!.at(-1)!);
    const facts: [string, string][] = [
      ["Rating now", String(best ?? "Not rated")],
      ["Rewrites promoted", `${promoted} of ${rounds.length}`],
      ["Practice series played", String(total.practice)],
      ["Wrote", `${Math.round(total.tokens / 1000)}k tokens in ${Math.round(total.minutes)} min`],
      ...(total.cost > 0 ? [["At API prices", `$${total.cost.toFixed(2)}`] as [string, string]] : []),
    ];
    return el(
      "article",
      { class: "profile" },
      el("h3", {}, el("i", { class: `chip big ${side === 0 ? "white" : "grey"}` }), league.name(side)),
      el("dl", {}, ...facts.flatMap(([term, value]) => [el("dt", {}, term), el("dd", {}, value)])),
    );
  };

  const shelf = el("div", { class: "shelf" });
  const viewer = el("div", { class: "viewer" });
  const drawShelf = () => {
    shelf.replaceChildren(
      ...([0, 1] as Side[]).map((side) =>
        el(
          "div",
          {},
          el("h4", {}, el("i", { class: `chip ${side === 0 ? "white" : "grey"}` }), league.shortName(side)),
          el(
            "ul",
            {},
            ...bots
              .filter((bot) => bot.round > 0 && league.sideOf(bot.player) === side)
              .toReversed()
              .map((bot) => {
                const champion = league.isChampion(bot.id);
                return el(
                  "li",
                  {},
                  el(
                    "button",
                    { type: "button", class: champion ? "champion" : "", "aria-pressed": String(bot.id === chosen), onclick: () => choose(bot.id) },
                    el("span", {}, `Round ${bot.round}`),
                    el("small", {}, champion ? "champion" : "rejected"),
                    el("b", {}, league.rating(bot.id) ?? ""),
                  ),
                );
              }),
          ),
        ),
      ),
    );
  };

  const drawViewer = async () => {
    const current = ++request;
    const bot = league.bot(chosen);
    if (!bot) return;
    const side = league.sideOf(bot.player);
    let content: HTMLElement;
    try {
      if (tab === "notes") content = drawMarkdown(await loadNotes(bot.player, bot.round));
      else if (tab === "code") content = el("pre", { class: "code", tabindex: 0 }, await loadBot(bot.id));
      else content = drawDiff(await loadBot(bot.parent!), await loadBot(bot.id));
    } catch {
      content = el("p", {}, "This file could not be loaded. Reload the page to try again.");
    }
    if (current !== request) return;
    const parent = bot.parent && league.bot(bot.parent);
    const about = [
      `Took ${percent(bot.fitness)} of the points in testing. Style: ${bot.style}.`,
      parent && `Rewritten from ${parent.round === 0 ? "the starting bot" : `its round ${parent.round} bot`}.`,
    ];
    viewer.replaceChildren(
      el(
        "header",
        {},
        el("div", {}, el("h3", {}, `${league.shortName(side)}, round ${bot.round}`), el("p", {}, about.filter(Boolean).join(" "))),
        el("button", { type: "button", onclick: () => challenge(bot.id) }, "Play this bot"),
      ),
      el(
        "div",
        { class: "tabs" },
        ...TABS.map(([id, name]) =>
          el("button", { type: "button", "aria-pressed": String(id === tab), onclick: () => ((tab = id), void drawViewer()) }, name),
        ),
      ),
      content,
    );
  };
  const choose = (id: string) => {
    chosen = id;
    drawShelf();
    void drawViewer();
  };
  // A player may not have written anything yet.
  if (!bots.some(({ id, round }) => id === chosen && round > 0)) chosen = bots.findLast(({ round }) => round > 0)?.id ?? "";
  if (chosen) choose(chosen);

  return [
    el(
      "header",
      { class: "head" },
      el("h2", {}, "Players"),
      el("p", {}, "Each model starts every round fresh. All it has is its own code, the report on the last series and the notes it left for itself."),
    ),
    el("div", { class: "profiles" }, profile(0), profile(1)),
    chosen ? el("div", { class: "library" }, shelf, viewer) : el("p", {}, "Neither model has written a bot that could play yet."),
  ];
}
