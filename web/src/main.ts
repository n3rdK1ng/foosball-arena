import { loadLeague, loadReplay, type LeagueState, type Replay, type Round } from "./data.ts";
import { TableScene, type View } from "./scene.ts";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const seek = $<HTMLInputElement>("seek");
const playButton = $<HTMLButtonElement>("play");
const call = $("call");

let league: LeagueState;
let replay: Replay | undefined;
let time = 0;
let playing = false;
let speed = 1;
let calledAt = -1;

const playerOf = (id: string) => league.players.find((player) => player.id === id)!;
const text = (tag: string, content: string): HTMLElement => Object.assign(document.createElement(tag), { textContent: content });
const clockText = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const percent = (share: number): string => `${Math.round(share * 100)}%`;

function setPlaying(value: boolean): void {
  if (value && replay && time >= replay.seconds - 0.05) time = 0;
  playing = value;
  playButton.textContent = playing ? "Pause" : "Play";
}

async function watch(round: Round, autoplay: boolean): Promise<void> {
  replay = await loadReplay(round.replay);
  const [home, away] = [playerOf(replay.home.player), playerOf(replay.away.player)];
  scene.setColors(home.color, away.color);
  document.documentElement.style.setProperty("--left", home.color);
  document.documentElement.style.setProperty("--right", away.color);
  $("home-name").textContent = home.name;
  $("away-name").textContent = away.name;
  $("round-name").textContent = `Round ${round.number}`;
  seek.max = String(replay.count - 1);
  $("goals").replaceChildren(
    ...replay.events.flatMap((event) => {
      if (event.type !== "goal") return [];
      const mark = document.createElement("i");
      mark.style.left = `${(event.t / replay!.seconds) * 100}%`;
      mark.style.setProperty("--side", (event.team === 0 ? home : away).color);
      return [mark];
    }),
  );
  for (const item of document.querySelectorAll<HTMLElement>(".round")) {
    item.classList.toggle("playing", item.dataset["round"] === String(round.number));
  }
  time = 0;
  setPlaying(autoplay);
}

function drawOverlay(): void {
  if (!replay) return;
  const score: [number, number] = [0, 0];
  let latest: { t: number; text: string; color: string } | undefined;
  for (const event of replay.events) {
    if (event.type !== "goal" || event.t > time) continue;
    score[event.team]++;
    const scorer = playerOf((event.team === 0 ? replay.home : replay.away).player);
    latest = {
      t: event.t,
      text: event.ownGoal ? `Own goal, point to ${scorer.name}` : `Goal for ${scorer.name}`,
      color: scorer.color,
    };
  }
  $("home-score").textContent = String(score[0]);
  $("away-score").textContent = String(score[1]);
  $("clock").textContent = clockText(time);
  seek.value = String(Math.round(time * replay.hz));
  seek.setAttribute("aria-valuetext", clockText(time));
  const visible = latest !== undefined && time - latest.t < 1.4;
  call.classList.toggle("show", visible);
  if (visible && latest!.t !== calledAt) {
    call.textContent = latest!.text;
    call.style.setProperty("--side", latest!.color);
  }
  calledAt = visible ? latest!.t : -1;
}

/** One bead per official match, pushed to the side of whoever won it. */
function beads({ scores }: Round): HTMLElement {
  const [a, b] = league.players;
  const rail = document.createElement("div");
  rail.className = "beads";
  const groups = [
    { color: a.color, matches: scores.filter(([x, y]) => x > y) },
    { color: "var(--draw)", matches: scores.filter(([x, y]) => x === y) },
    { color: b.color, matches: scores.filter(([x, y]) => x < y) },
  ];
  for (const { color, matches } of groups) {
    const group = document.createElement("span");
    for (const [x, y] of matches) {
      const bead = document.createElement("i");
      bead.title = `${a.name} ${x}, ${b.name} ${y}`;
      bead.style.setProperty("--side", color);
      group.append(bead);
    }
    rail.append(group);
  }
  rail.role = "img";
  rail.ariaLabel = `${a.name} won ${groups[0]!.matches.length}, ${b.name} won ${groups[2]!.matches.length}, ${groups[1]!.matches.length} drawn`;
  return rail;
}

function describeRewrite(round: Round, id: string): HTMLElement {
  const entry = round.players.find(({ player }) => player === id)!;
  const { usage } = entry;
  const note = document.createElement("p");
  const outcome = entry.problem
    ? "Wrote nothing that could play, so its champion stayed on."
    : entry.promoted
      ? `New champion: ${percent(entry.fitness!)} of points in testing, up from ${percent(entry.championFitness!)}.`
      : `Rewrite rejected: ${percent(entry.fitness!)} of points in testing against the champion's ${percent(entry.championFitness!)}, and ${percent(entry.duel!)} when they met.`;
  const tokens = Math.round((usage.output + usage.reasoning) / 1000);
  const link = Object.assign(text("a", "Read its champion's code"), { href: `/data/bots/${entry.champion}.js` });
  note.append(text("strong", playerOf(id).name), `${outcome} Wrote ${tokens}k tokens in ${Math.max(1, Math.round(entry.seconds / 60))} min. `, link);
  return note;
}

function drawLeague(): void {
  const [a, b] = league.players;
  const won = (pick: (round: Round) => boolean) => league.rounds.filter(pick).length;
  const [wonA, wonB] = [won(({ result: r }) => r.wins > r.losses), won(({ result: r }) => r.losses > r.wins)];
  $("tally").textContent = `Rounds won: ${a.name} ${wonA}, ${b.name} ${wonB}`;
  $("rounds").replaceChildren(
    ...league.rounds.toReversed().map((round) => {
      const item = document.createElement("li");
      item.className = "round";
      item.dataset["round"] = String(round.number);
      const header = document.createElement("header");
      const button = Object.assign(text("button", "Watch"), { type: "button" });
      button.ariaLabel = `Watch round ${round.number}`;
      button.addEventListener("click", async () => {
        await watch(round, true);
        scrollTo({ top: 0, behavior: calm ? "auto" : "smooth" });
      });
      const { wins, losses } = round.result;
      const verdict = wins === losses ? "level" : `${(wins > losses ? a : b).name} wins ${Math.max(wins, losses)} to ${Math.min(wins, losses)}`;
      header.append(text("h2", `Round ${round.number}: ${verdict}`), button);
      const notes = document.createElement("div");
      notes.className = "notes";
      notes.append(describeRewrite(round, a.id), describeRewrite(round, b.id));
      item.append(header, beads(round), notes);
      return item;
    }),
  );
}

const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const scene = new TableScene($<HTMLCanvasElement>("table"));

playButton.addEventListener("click", () => setPlaying(!playing));
seek.addEventListener("input", () => (time = Number(seek.value) / (replay?.hz ?? 60)));
$<HTMLSelectElement>("speed").addEventListener("change", (event) => (speed = Number((event.target as HTMLSelectElement).value)));
$<HTMLSelectElement>("camera").addEventListener("change", (event) => scene.setView((event.target as HTMLSelectElement).value as View));
addEventListener("keydown", (event) => {
  if (event.code !== "Space" || (event.target as HTMLElement).closest("button, select, a")) return;
  event.preventDefault();
  setPlaying(!playing);
});

let previous = performance.now();
function frame(now: number): void {
  const elapsed = Math.min(0.1, (now - previous) / 1000);
  previous = now;
  if (replay) {
    if (playing) time = Math.min(replay.seconds, time + elapsed * speed);
    if (playing && time >= replay.seconds) setPlaying(false);
    scene.show(replay, time);
    drawOverlay();
  }
  scene.render();
  requestAnimationFrame(frame);
}

try {
  league = await loadLeague();
  const latest = league.rounds.at(-1);
  if (!latest) throw new Error("no rounds played yet");
  drawLeague();
  await watch(latest, !calm);
  requestAnimationFrame(frame);
} catch (error) {
  console.warn(error);
  document.querySelector<HTMLElement>(".stage")!.hidden = true;
  $("league").hidden = true;
  $("empty").hidden = false;
}
