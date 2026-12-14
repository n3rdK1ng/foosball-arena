import type { MatchReport } from "../arena/series.ts";
import type { MatchEvent } from "../sim/match.ts";
import type { Snapshot } from "../sim/observe.ts";
import { CM_PER_UNIT as CM, TEAM_RODS, type Team } from "../sim/table.ts";

type Goal = Extract<MatchEvent, { type: "goal" }>;

const cm = (v: number): string => (Math.round(v * CM) + 0).toString();
const other = (team: Team): Team => (team === 0 ? 1 : 0);

function traceRow(snap: Snapshot, team: Team, secondsBefore: number): string {
  const s = team === 0 ? 1 : -1;
  const { ball, rods } = snap;
  const side = (owner: Team) =>
    TEAM_RODS[owner].map((i) => `${cm(s * rods[i]!.z)}/${(s * rods[i]!.angle).toFixed(1)}`).join(" ");
  return [
    `-${secondsBefore.toFixed(1)}`,
    `${cm(s * ball.x)},${cm(s * ball.z)}`,
    `${cm(s * ball.vx)},${cm(s * ball.vz)}`,
    side(team),
    side(other(team)),
  ].join(" | ");
}

function describeGoal(goal: Goal, team: Team): string {
  const mine = goal.team === team;
  const who = goal.ownGoal
    ? mine
      ? `own goal by their ${goal.role}`
      : `OWN GOAL by your ${goal.role}`
    : goal.role
      ? `${mine ? "your" : "their"} ${goal.role}`
      : "straight from the serve";
  const last = goal.trace.length - 1;
  // Every second sample is enough to follow the ball and keeps the report short.
  const rows = goal.trace
    .map((snap, i) => ({ snap, before: (last - i) / 10 }))
    .filter((_, i) => (last - i) % 2 === 0)
    .map(({ snap, before }) => traceRow(snap, team, before));
  return [
    `${mine ? "You scored" : "You conceded"} at ${goal.t.toFixed(1)} s (${who}).`,
    "s before | ball x,y | ball vx,vy | your rods y/angle (goalie defence midfield attack) | their rods",
    ...rows,
  ].join("\n");
}

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

/** Explains a set of matches to a bot's author, in the units and directions its code uses. */
export function describeMatches(
  matches: readonly { report: MatchReport; team: Team }[],
  { conceded = 2, scored = 1 } = {},
): string {
  const n = matches.length || 1;
  const mean = (pick: (entry: (typeof matches)[number]) => number) => (sum(matches.map(pick)) / n).toFixed(1);
  const lines = [
    `Scores (you-them): ${matches.map(({ report, team }) => `${report.score[team]}-${report.score[other(team)]}`).join(", ")}`,
    `Per match, you vs them: goals ${mean((m) => m.report.score[m.team])} vs ${mean((m) => m.report.score[other(m.team)])}, ` +
      `shots ${mean((m) => m.report.stats[m.team].shots)} vs ${mean((m) => m.report.stats[other(m.team)].shots)}, ` +
      `on target ${mean((m) => m.report.stats[m.team].shotsOnTarget)} vs ${mean((m) => m.report.stats[other(m.team)].shotsOnTarget)}, ` +
      `possession ${mean((m) => m.report.stats[m.team].possession * 100)}%`,
  ];
  const goals = matches.flatMap(({ report, team }) =>
    report.events.flatMap((event) => (event.type === "goal" ? [{ goal: event, team }] : [])),
  );
  const tally = (wanted: (entry: (typeof goals)[number]) => boolean) => {
    const counts = new Map<string, number>();
    for (const { goal } of goals.filter(wanted)) {
      const key = `${goal.role ?? "serve"}${goal.ownGoal ? " (own goal)" : ""}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([key, count]) => `${key} ${count}`).join(", ") || "none";
  };
  lines.push(
    `Your goals came from: ${tally((g) => g.goal.team === g.team)}`,
    `Goals against you came from: ${tally((g) => g.goal.team !== g.team)}`,
  );
  const restarts = matches.flatMap(({ report, team }) =>
    report.events.flatMap((event) => (event.type === "restart" ? [{ restart: event, team }] : [])),
  );
  if (restarts.length) {
    const holders = new Map<string, number>();
    for (const { restart, team } of restarts) {
      const { holder } = restart;
      const key = holder ? `${holder.team === team ? "YOUR" : "their"} ${holder.role}` : "nobody (out of reach)";
      holders.set(key, (holders.get(key) ?? 0) + 1);
    }
    const ranked = [...holders].sort((x, y) => y[1] - x[1]).map(([key, count]) => `${key} ${(count / n).toFixed(1)}`);
    const example = restarts.find(({ restart, team }) => restart.holder?.team === team);
    lines.push(
      `Balls lost by holding on or getting stuck, per match: ${ranked.join(", ")}`,
      ...(example
        ? [`  e.g. yours at x,y = ${cm((example.team === 0 ? 1 : -1) * example.restart.x)},${cm((example.team === 0 ? 1 : -1) * example.restart.z)}`]
        : []),
    );
  }
  const faults = sum(matches.map(({ report, team }) => report.stats[team].faults));
  if (faults) {
    const errors = new Set(matches.flatMap(({ report, team }) => report.errors[team]));
    lines.push(`!! ${faults} of your decisions FAILED. Errors:`, ...[...errors].slice(0, 5));
  }
  const pick = (wanted: boolean, count: number) =>
    goals.filter(({ goal, team }) => (goal.team === team) === wanted).slice(0, count);
  for (const { goal, team } of [...pick(false, conceded), ...pick(true, scored)]) lines.push("", describeGoal(goal, team));
  return lines.join("\n");
}
