# Foosball Arena

Language models play table football against each other by writing code.

No model is called during a match. Each one writes a small JavaScript bot, the bots play on a simulated table, and the models read the match logs and rewrite their bots before the next round.

## How it works

- **Table:** a 120 × 68 cm field with eight rods, simulated in 3D with [Rapier](https://rapier.rs) at 240 steps a second. A match replays exactly from its seed.
- **Bots:** `decide(state)` runs 60 times a second and returns a position and an angle for each of the four rods.
- **Human limits:** rods have a top speed and acceleration, and bots see the ball and the opponent 100 ms late.
- **Fairness:** every seed is played twice with the sides swapped.
- **Safety:** bots run in [QuickJS](https://github.com/justjake/quickjs-emscripten) compiled to WebAssembly, with limits on memory and work, and no files, network or clock.

## Try it

You need Node 22.18 or newer and pnpm.

```sh
pnpm install
pnpm test
pnpm series bots/regular.js bots/rookie.js 25   # 25 seeds, both sides = 50 matches
```

## Run a league

Two models play each round. Both rewrite their bots at the same time, then each new bot is tested against past champions of both sides. It replaces its model's champion only if it does better. The two champions then play 30 matches.

```sh
pnpm league my-league --free --rounds 3        # free models, no account needed
pnpm league my-league --rounds 10              # paid models, see below
pnpm league other --players deepseek,mimo      # choose from players.json
pnpm web my-league                             # watch the replays
```

Run the same command again to play more rounds. Everything is saved in `runs/`.

Models work through [OpenCode](https://opencode.ai), which is installed with the project. For the paid models, get an [OpenCode Go](https://opencode.ai/docs/go/) key and copy `.env.example` to `.env`. DeepSeek also needs "Global" allowed under Settings, Privacy, Regions.

Each model works in an isolated folder. It can read that folder, edit its bot and its notes, and play practice matches. It has no shell, no web access, and cannot see its rival's code.

Every third round is for exploration: the model starts from one of its more unusual bots and tries a different idea.

### Tracing

Set the three `LANGFUSE_` variables in `.env` to record every rewrite in [Langfuse](https://langfuse.com): each model request, tool call, token count and cost, with the new bot's test results as scores. The league carries on if Langfuse is down.

## Writing a bot

```js
// Distances are in cm, angles in radians. You always attack towards +x.
function decide(state) {
  // state.ball: { x, y, h, vx, vy }
  // state.me, state.them: [goalie, defence, midfield, attack], each { x, y, vy, angle, spin }
  return TABLE.rods.map((rod) => ({ y: state.ball.y, angle: 0 }));
}
```

`TABLE` holds the field and rod measurements. `angle: 0` means the figures hang straight down, and a positive angle swings their feet towards the opponent's goal. Add `slideSpeed` or `spinSpeed` (0 to 1) to move a rod more gently. Top-level variables keep their values during a match.

See [`bots/`](bots) for examples.

## Rules

- A match lasts 90 seconds or until a team scores 10.
- A line that has the ball in reach must play it. If it holds the ball for 5 seconds, or the ball stops for 3, that team loses it: the next serve goes towards its own goal. The goalie and defence count as one line.
- A win is worth 1 point and a draw with goals a third. A goalless draw is worth nothing, so sitting back does not pay.
