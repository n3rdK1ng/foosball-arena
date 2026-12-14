import type { SandboxedBot } from "../../src/arena/sandbox.ts";
import type { LiveMatch } from "../../src/sim/match.ts";
import { CM_PER_UNIT, CONTROL_HZ } from "../../src/sim/table.ts";
import { clock, loadBot, type League, type PublicRound, type Side } from "./data.ts";
import { $, calm, el } from "./dom.ts";
import { Human, slowHands } from "./human.ts";
import { POSE_LENGTH, Replay } from "./replay.ts";
import { TableScene, type View } from "./scene.ts";
import { goalSound, listen, toggleSound } from "./sound.ts";

const CALL_SECONDS = 1.5;

interface Watching {
  kind: "watching";
  replay: Replay;
  /** Player one is always white. Sides swap between matches, so it may start on the right. */
  swapped: boolean;
  time: number;
  playing: boolean;
}
interface Playing {
  kind: "playing";
  match: LiveMatch;
  bot: SandboxedBot;
  human: Human;
  owed: number;
  names: [string, string];
}

/** The table at the top of the page: shows league matches, or lets a visitor play. */
export class Stage {
  private readonly league: League;
  private readonly scene = new TableScene($<HTMLCanvasElement>("table"));
  private readonly pose = new Float32Array(POSE_LENGTH);
  private mode: Watching | Playing | undefined;
  private request = 0;
  private speed = 1;
  private shownGoals = 0;
  private callUntil = 0;
  private drawnMarks = "";
  /** Called with the round and match on show, so the history can point at it. */
  onWatch: (round: number, match: number) => void = () => {};

  constructor(league: League) {
    this.league = league;
    this.connect();
    this.layout();
    new ResizeObserver(() => this.layout()).observe($("stage"));
    let previous = performance.now();
    const frame = (now: number) => {
      const elapsed = Math.min(0.1, (now - previous) / 1000);
      previous = now;
      this.advance(elapsed);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  private connect(): void {
    const on = (id: string, event: string, action: (value: string) => void) =>
      $(id).addEventListener(event, () => action(($(id) as HTMLInputElement).value));
    on("play", "click", () => this.setPlaying(this.mode?.kind === "watching" && !this.mode.playing));
    on("seek", "input", (value) => {
      if (this.mode?.kind === "watching") this.mode.time = Math.min(Number(value) / CONTROL_HZ, this.mode.replay.ready);
    });
    on("speed", "change", (value) => (this.speed = Number(value)));
    on("camera", "change", (value) => {
      this.scene.setView(value as View);
      $("stage").classList.toggle("close", value === "ball");
    });
    on("sound", "click", () => {
      const heard = toggleSound();
      $("sound").textContent = heard ? "Sound on" : "Sound off";
      $("sound").ariaPressed = String(heard);
    });
    on("challenge", "click", () => (this.mode?.kind === "playing" ? this.watchLatest() : this.openSetup()));
    on("cancel", "click", () => this.watchLatest());
    $("setup").addEventListener("submit", (event) => {
      event.preventDefault();
      void this.play(($("opponent") as HTMLSelectElement).value);
    });

    const { canvas } = this.scene;
    const human = () => (this.mode?.kind === "playing" ? this.mode.human : undefined);
    const aim = (event: PointerEvent) => {
      const player = human();
      const point = player && this.scene.pointOnField(event.clientX, event.clientY);
      if (point) player.aim = point.z * CM_PER_UNIT;
    };
    canvas.addEventListener("pointermove", aim);
    canvas.addEventListener("pointerdown", (event) => {
      if (!human()) return;
      aim(event);
      canvas.setPointerCapture(event.pointerId);
      human()!.press();
    });
    for (const type of ["pointerup", "pointercancel"] as const) canvas.addEventListener(type, () => human()?.release());

    const held = new Set<string>();
    addEventListener("keydown", (event) => {
      const player = human();
      if (player && event.code === "Escape") return this.watchLatest();
      if ((event.target as HTMLElement).closest?.("button, select, a, input, summary")) return;
      if (event.code === "Space") {
        event.preventDefault();
        if (player && !event.repeat) player.press();
        else if (!player) this.setPlaying(this.mode?.kind === "watching" && !this.mode.playing);
      }
      if (player && event.code.startsWith("Arrow")) {
        event.preventDefault();
        held.add(event.code);
      }
    });
    addEventListener("keyup", (event) => {
      held.delete(event.code);
      if (event.code === "Space") human()?.release();
    });
    addEventListener("blur", () => held.clear());
    this.steer = (elapsed) => {
      const player = human();
      const way = Number(held.has("ArrowDown")) - Number(held.has("ArrowUp"));
      if (player && way) player.aim = Math.min(34, Math.max(-34, player.aim + way * elapsed * 75));
    };
  }
  private steer: (elapsed: number) => void = () => {};

  /** Keeps the table clear of the scoreboard and the controls. */
  private layout(): void {
    const stage = $("stage").getBoundingClientRect();
    const top = document.querySelector(".scoreboard")!.getBoundingClientRect().bottom - stage.top;
    const bottom = stage.bottom - $("controls").getBoundingClientRect().top;
    this.scene.setMargins(top, this.mode?.kind === "playing" ? 24 : bottom);
  }

  private setPlaying(playing: boolean): void {
    if (this.mode?.kind !== "watching") return;
    if (playing && this.mode.time >= this.mode.replay.seconds - 0.05) this.mode.time = 0;
    this.mode.playing = playing;
    $("play").textContent = playing ? "Pause" : "Play";
  }

  private leave(): number {
    if (this.mode?.kind === "watching") this.mode.replay.dispose();
    if (this.mode?.kind === "playing") {
      this.mode.match.end();
      this.mode.bot.dispose();
    }
    this.mode = undefined;
    this.shownGoals = 0;
    this.callUntil = 0;
    $("call").classList.remove("show");
    return ++this.request;
  }
  private heading(white: string, grey: string, about: string): void {
    $("home-name").textContent = white;
    $("away-name").textContent = grey;
    $("about").textContent = about;
  }

  watchLatest(): void {
    const latest = this.league.state.rounds.at(-1);
    if (latest) void this.watch(latest, latest.highlight, !calm.matches);
  }

  /** Simulates one match of an official series and shows it. */
  async watch(round: PublicRound, index: number, autoplay = true): Promise<void> {
    const request = this.leave();
    this.showSetup(false);
    this.scene.orbiting = true;
    $("controls").hidden = false;
    this.layout();
    this.heading(this.league.name(0), this.league.name(1), `Round ${round.number}, match ${index + 1} of ${round.scores.length}`);
    this.onWatch(round.number, index);
    const [a, b] = await Promise.all(([0, 1] as Side[]).map((side) => loadBot(this.league.championAfter(round, side))));
    if (request !== this.request) return;
    // Each seed is played twice with sides swapped.
    const swapped = index % 2 === 1;
    const [home, away] = swapped ? [b!, a!] : [a!, b!];
    const replay = new Replay({ home, away, seed: round.seeds[Math.floor(index / 2)]! });
    this.mode = { kind: "watching", replay, swapped, time: 0, playing: false };
    this.scene.swap(swapped);
    this.setPlaying(autoplay);
  }

  private showSetup(open: boolean): void {
    $("setup").hidden = !open;
    $("challenge").hidden = open;
    $("challenge").textContent = "Play a bot";
  }
  openSetup(opponent?: string): void {
    this.setPlaying(false);
    if (opponent) ($("opponent") as HTMLSelectElement).value = opponent;
    this.showSetup(true);
    scrollTo({ top: 0, behavior: calm.matches ? "auto" : "smooth" });
    $("opponent").focus({ preventScroll: true });
  }

  private async play(opponent: string): Promise<void> {
    const request = this.leave();
    this.showSetup(false);
    const name = this.league.label(opponent);
    this.heading("You", name, "Setting up the table");
    // The physics and the sandbox are only needed by visitors who play.
    const [{ SandboxedBot }, { startMatch }, { initPhysics }, source] = await Promise.all([
      import("../../src/arena/sandbox.ts"),
      import("../../src/sim/match.ts"),
      import("../../src/sim/world.ts"),
      loadBot(opponent),
    ]);
    await initPhysics();
    const seed = Math.floor(Math.random() * 2 ** 31);
    const bot = await SandboxedBot.create(source, seed);
    if (request !== this.request) return bot.dispose();
    const human = new Human();
    this.scene.swap(false);
    this.mode = { kind: "playing", match: startMatch([human, slowHands(bot, Number($<HTMLSelectElement>("hands").value))], { seed, goalLimit: 10 }), bot, human, owed: 0, names: ["You", name] };
    this.scene.orbiting = false;
    $("challenge").textContent = "Stop playing";
    $("controls").hidden = true;
    this.layout();
    $("table").focus();
  }

  private advance(elapsed: number): void {
    const { mode } = this;
    if (mode?.kind === "watching") this.advanceReplay(mode, elapsed);
    if (mode?.kind === "playing") this.advanceLive(mode, elapsed);
    $("call").classList.toggle("show", performance.now() < this.callUntil);
    this.scene.render(elapsed);
  }

  private advanceReplay(mode: Watching, elapsed: number): void {
    const { replay } = mode;
    if (replay.failed) {
      $("about").textContent = "This match could not be simulated in your browser.";
      return;
    }
    const before = mode.time;
    if (mode.playing) mode.time = Math.min(replay.ready, mode.time + elapsed * this.speed);
    if (mode.playing && replay.done && mode.time >= replay.seconds) this.setPlaying(false);
    if (!replay.pose(mode.time, this.pose)) return;
    this.scene.show(this.pose);
    if (mode.playing) listen(this.pose, mode.time - before);

    const [home, away] = replay.scoreAt(mode.time);
    const score: [number, number] = mode.swapped ? [away, home] : [home, away];
    this.showScore(score);
    const goals = replay.events.filter((event) => event.type === "goal" && event.t <= mode.time);
    const latest = goals.at(-1);
    if (goals.length > this.shownGoals && latest?.type === "goal" && mode.playing && mode.time - latest.t < 0.3) {
      const side = (mode.swapped ? 1 - latest.team : latest.team) as Side;
      this.announce(latest.ownGoal ? `Own goal, point to ${this.league.shortName(side)}` : `Goal for ${this.league.shortName(side)}`);
    }
    this.shownGoals = goals.length;

    $("clock").textContent = clock(mode.time);
    const seek = $<HTMLInputElement>("seek");
    seek.max = String(Math.round(replay.seconds * CONTROL_HZ));
    seek.value = String(Math.round(mode.time * CONTROL_HZ));
    seek.setAttribute("aria-valuetext", clock(mode.time));
    $("rod").style.setProperty("--ready", String(replay.ready / replay.seconds));
    this.drawMarks(mode);
  }

  /** Marks every goal on the time rod. */
  private drawMarks({ replay, swapped }: Watching): void {
    const goals = replay.events.flatMap((event) => (event.type === "goal" ? [event] : []));
    const key = `${this.request} ${goals.length} ${replay.seconds}`;
    if (key === this.drawnMarks) return;
    this.drawnMarks = key;
    $("goals").replaceChildren(
      ...goals.map(({ t, team }) =>
        el("i", { class: (team === 0) !== swapped ? "chip white" : "chip grey", style: { left: `${(t / replay.seconds) * 100}%` } }),
      ),
    );
  }

  private advanceLive(mode: Playing, elapsed: number): void {
    const { match, names } = mode;
    this.steer(elapsed);
    const pace = Number(($("pace") as HTMLSelectElement).value);
    mode.owed = Math.min(0.1, mode.owed + elapsed * pace);
    while (mode.owed >= 1 / CONTROL_HZ && !match.finished) {
      match.advance();
      mode.owed -= 1 / CONTROL_HZ;
    }
    const { ball, rods } = match.world;
    this.pose.set([ball.x, ball.y, ball.z, ...rods.flatMap(({ z, angle }) => [z, angle])]);
    this.scene.show(this.pose);
    listen(this.pose, elapsed);
    const score: [number, number] = [match.score[0], match.score[1]];
    this.showScore(score);
    const goals = score[0] + score[1];
    if (goals > this.shownGoals) {
      const latest = match.events.findLast((event) => event.type === "goal")!;
      this.announce(latest.team === 0 ? "You scored" : `Goal for ${names[1]}`);
    }
    this.shownGoals = goals;
    $("about").textContent = match.finished
      ? score[0] === score[1] ? "A draw" : score[0] > score[1] ? "You won" : `${names[1]} won`
      : `${clock(90 - match.time)} left`;
    if (match.finished && $("setup").hidden) this.showSetup(true);
  }

  private showScore(score: [number, number]): void {
    this.scene.setScore(score);
    $("home-score").textContent = String(score[0]);
    $("away-score").textContent = String(score[1]);
  }
  private announce(text: string): void {
    $("call").textContent = text;
    this.callUntil = performance.now() + CALL_SECONDS * 1000;
    goalSound();
  }
}
