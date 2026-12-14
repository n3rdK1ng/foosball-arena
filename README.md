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
- The ball is served again from the centre if it stops for 4 seconds, or if one line holds it for 10. The goalie and defence count as one line.
