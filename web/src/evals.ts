import { percent, type Evals, type League, type Side } from "./data.ts";
import { el, svg } from "./dom.ts";
import { describe, hideTip, showAt } from "./tip.ts";

const SIDES = ["white", "grey"] as const;

/** Rating of each champion after every round, with rejected rewrites as loose dots. */
function drawRatings(league: League, width: number): SVGElement {
  const { rounds } = league.state;
  const size = { width, height: Math.min(400, 240 + width / 8), left: 48, right: width < 600 ? 112 : 134, top: 18, bottom: 34 };
  const lines = ([0, 1] as Side[]).map((side) => [
    { round: 0, id: `${league.state.players[side]!.id}-0` },
    ...rounds.map((round) => ({ round: round.number, id: league.championAfter(round, side) })),
  ].map((point) => ({ ...point, rating: league.rating(point.id) ?? 1000 })));
  const rejected = league.state.bots
    .filter(({ id, round }) => round > 0 && !league.isChampion(id))
    .map((bot) => ({ ...bot, side: league.sideOf(bot.player), rating: league.rating(bot.id) ?? 1000 }));
  const regular = league.rating("regular");
  const all = [...lines.flat(), ...rejected].map(({ rating }) => rating).concat(regular ?? []);
  const step = Math.max(...all) - Math.min(...all) > 900 ? 400 : 200;
  const [low, high] = [Math.floor(Math.min(...all) / step) * step, Math.ceil(Math.max(...all) / step) * step];
  const last = Math.max(1, rounds.length);
  const x = (round: number) => size.left + (round / last) * (size.width - size.left - size.right);
  const y = (rating: number) => size.top + ((high - rating) / (high - low || 1)) * (size.height - size.top - size.bottom);

  const chart = svg("svg", { width: size.width, height: size.height, role: "img", "aria-label": "Rating of each champion by round. The table below has the same numbers." });
  for (let rating = low; rating <= high; rating += step) {
    chart.append(
      svg("line", { class: "grid", x1: size.left, x2: size.width - size.right, y1: y(rating), y2: y(rating) }),
      svg("text", { class: "tick", x: size.left - 10, y: y(rating) + 4, "text-anchor": "end" }, rating),
    );
  }
  // As many round numbers as fit.
  const every = Math.ceil(34 / (x(1) - x(0)));
  for (let round = 0; round <= last; round += every) {
    chart.append(svg("text", { class: "tick", x: x(round), y: size.height - 10, "text-anchor": "middle" }, round === 0 ? "Start" : round));
  }
  // Names at the ends of the lines, pushed apart if they would overlap.
  const ends = lines.map((line, side) => ({ text: league.shortName(side as Side), y: y(line.at(-1)!.rating) }));
  const marks: { text: string; y: number }[] = [...ends];
  if (regular !== undefined) {
    chart.append(svg("line", { class: "reference", x1: size.left, x2: size.width - size.right, y1: y(regular), y2: y(regular) }));
    marks.push({ text: width < 600 ? "Regular bot" : `Regular bot, ${regular}`, y: y(regular) });
  }
  marks.sort((a, b) => a.y - b.y);
  marks.forEach((mark, i) => {
    const wanted = mark.y;
    if (i > 0) mark.y = Math.max(mark.y, marks[i - 1]!.y + 17);
    if (mark.y !== wanted) chart.append(svg("line", { class: "leader", x1: size.width - size.right + 6, x2: size.width - size.right + 14, y1: wanted, y2: mark.y }));
    chart.append(svg("text", { class: "name", x: size.width - size.right + 18, y: mark.y + 4 }, mark.text));
  });
  lines.forEach((line, side) => {
    const path = line.map(({ round, rating }, i) => `${i ? "L" : "M"}${x(round)} ${y(rating)}`).join("");
    chart.append(svg("path", { class: `line ${SIDES[side]}`, d: path }));
    if (side === 0) chart.append(svg("path", { class: "line core", d: path }));
  });
  for (const { round, rating, side } of rejected) chart.append(svg("circle", { class: `rejected ${SIDES[side]}`, cx: x(round), cy: y(rating), r: 3.5 }));
  lines.forEach((line, side) => {
    for (const { round, rating } of line) chart.append(svg("circle", { class: `dot ${SIDES[side]}`, cx: x(round), cy: y(rating), r: 5.5 }));
  });

  const cursor = svg("line", { class: "cursor", y1: size.top, y2: size.height - size.bottom, visibility: "hidden" });
  chart.append(cursor);
  const point = (round: number) => {
    cursor.setAttribute("visibility", "visible");
    cursor.setAttribute("x1", String(x(round)));
    cursor.setAttribute("x2", String(x(round)));
    const out = rejected.filter((bot) => bot.round === round);
    showAt(cursor.getBoundingClientRect(), [
      el("strong", {}, round === 0 ? "Start" : `Round ${round}`),
      ...lines.map((line, side) => el("span", {}, el("i", { class: `chip ${SIDES[side]}` }), `${league.shortName(side as Side)} ${line[round]!.rating}`)),
      ...out.map((bot) => el("small", {}, `Rejected: ${league.shortName(bot.side)} ${bot.rating}`)),
    ]);
  };
  const leave = () => (cursor.setAttribute("visibility", "hidden"), hideTip());
  for (let round = 0; round <= last; round++) {
    const width = (x(1) - x(0)) || 1;
    const band = svg("rect", { class: "band", x: x(round) - width / 2, width, y: size.top, height: size.height - size.top - size.bottom });
    band.addEventListener("pointerenter", () => point(round));
    band.addEventListener("pointerleave", leave);
    chart.append(band);
  }
  return chart;
}

function ratingChart(league: League): HTMLElement {
  const holder = el("div", { class: "scroller" });
  let drawn = 0;
  // Drawn at its real size, so the text stays readable on every screen.
  new ResizeObserver(() => {
    const width = Math.round(Math.min(1240, Math.max(340, holder.clientWidth)));
    if (holder.clientWidth && width !== drawn) holder.replaceChildren(drawRatings(league, (drawn = width)));
  }).observe(holder);
  return el(
    "figure",
    { class: "chart" },
    el("figcaption", {}, el("h3", {}, "Strength by round"), el("p", {}, "400 points more means winning about ten times as often. The starting bot is 1000.")),
    el(
      "div",
      { class: "legend" },
      ...([0, 1] as Side[]).map((side) => el("span", {}, el("i", { class: `chip ${SIDES[side]}` }), `${league.shortName(side)}'s champion`)),
      el("span", {}, el("i", { class: "chip small" }), "Rejected rewrite"),
    ),
    holder,
  );
}

/** Everyone against everyone, laid out like a chess tournament's cross table. */
function crossTable(league: League, evals: Evals): HTMLElement {
  const body = el("div", { class: "scroller" });
  const draw = (everyone: boolean) => {
    const shown = evals.bots.map((bot, i) => ({ ...bot, i })).filter(({ id }) => everyone || league.ownerOf(id) === undefined || league.isChampion(id));
    body.replaceChildren(
      el(
        "table",
        { class: "cross" },
        el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Bot"), el("th", { scope: "col", class: "number" }, "Rating"), ...shown.map((_, n) => el("th", { scope: "col" }, n + 1)))),
        el(
          "tbody",
          {},
          ...shown.map((row, n) => {
            const owner = league.ownerOf(row.id);
            return el(
              "tr",
              {},
              el("th", { scope: "row" }, el("span", { class: "rank" }, n + 1), owner !== undefined && el("i", { class: `chip ${SIDES[owner]}` }), league.label(row.id)),
              el("td", { class: "number" }, row.rating),
              ...shown.map((column) => {
                const result = evals.results[row.i]![column.i];
                if (!result) return el("td", { class: "self" });
                const cell = el("td", { class: "share", data: { step: String(Math.round(result.share * 5)) } }, Math.round(result.share * 100));
                describe(cell, () => [
                  el("strong", {}, `${league.label(row.id)} against ${league.label(column.id)}`),
                  el("span", {}, `Won ${percent(result.share)}, goals ${result.goals[0]} to ${result.goals[1]}`),
                ]);
                return cell;
              }),
            );
          }),
        ),
      ),
    );
  };
  draw(false);
  const toggle = el("input", { type: "checkbox", onchange: () => draw(toggle.checked) });
  return el(
    "section",
    { class: "chart" },
    el(
      "header",
      {},
      el("h3", {}, "Everyone against everyone"),
      el("p", {}, `Share of matches won by the bot in the row, in percent, with draws as half. Each pair played ${evals.matchesPerPair} matches.`),
    ),
    evals.bots.some(({ id }) => league.ownerOf(id) !== undefined && !league.isChampion(id)) && el("label", { class: "check" }, toggle, "Include rejected rewrites"),
    body,
  );
}

function statsTable(league: League, evals: Evals): HTMLElement {
  const columns: [string, (bot: Evals["bots"][number]) => string][] = [
    ["Rating", (bot) => String(bot.rating)],
    ["Goals for", (bot) => bot.perMatch.goals.toFixed(1)],
    ["Goals against", (bot) => bot.perMatch.conceded.toFixed(1)],
    ["Shots", (bot) => bot.perMatch.shots.toFixed(0)],
    ["On target", (bot) => bot.perMatch.onTarget.toFixed(1)],
    ["Saves", (bot) => bot.perMatch.saves.toFixed(1)],
    ["Own goals", (bot) => bot.perMatch.ownGoals.toFixed(1)],
    ["Held too long", (bot) => bot.perMatch.held.toFixed(1)],
    ["Off the table", (bot) => bot.perMatch.offTable.toFixed(1)],
    ["Possession", (bot) => percent(bot.possession)],
    ["Fastest shot", (bot) => `${bot.fastestShot.toFixed(1)} m/s`],
  ];
  return el(
    "section",
    { class: "chart" },
    el("header", {}, el("h3", {}, "How they play"), el("p", {}, "Averages per 90-second match, over every opponent above.")),
    el(
      "div",
      { class: "scroller" },
      el(
        "table",
        { class: "stats" },
        el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Bot"), ...columns.map(([name]) => el("th", { scope: "col" }, name)))),
        el(
          "tbody",
          {},
          ...evals.bots.map((bot) => {
            const owner = league.ownerOf(bot.id);
            return el(
              "tr",
              { class: owner !== undefined && !league.isChampion(bot.id) ? "out" : "" },
              el("th", { scope: "row" }, owner !== undefined && el("i", { class: `chip ${SIDES[owner]}` }), league.label(bot.id)),
              ...columns.map(([, value]) => el("td", { class: "number" }, value(bot))),
            );
          }),
        ),
      ),
    ),
  );
}

export function drawEvals(league: League, evals: Evals): HTMLElement[] {
  return [
    el(
      "header",
      { class: "head" },
      el("h2", {}, "Evals"),
      el("p", {}, "After every round each bot ever written plays all the others, rejected ones too. These ratings decide nothing: they show whether the models really get better, or only better at beating each other."),
    ),
    ratingChart(league),
    crossTable(league, evals),
    statsTable(league, evals),
  ];
}
