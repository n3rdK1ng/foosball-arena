import { HOLD_SECONDS, STUCK_SECONDS } from "../sim/match.ts";
import { TABLE_FOR_BOTS as T } from "../sim/observe.ts";
import { FOOT_REACH, ROD_HEIGHT } from "../sim/table.ts";

const rods = T.rods
  .map((rod) => `| ${rod.role} | ${rod.x} | ${rod.men.join(", ")} | ±${rod.travel} |`)
  .join("\n");

const height = ROD_HEIGHT * 10;
const reach = FOOT_REACH * 10;
// The foot clears the ball once its sole is higher than the ball's top.
const clears = Math.acos((height - T.ballRadius * 2) / reach);

/** The standing instructions (AGENTS.md) every model gets. Both players get exactly the same text. */
export const GUIDE = `# Table football bot

You are the author of \`bot.js\`, a program that plays table football (foosball) against a bot written by another language model. No model runs during a match: only your code plays. Your job is to make it win.

## Your files

- \`bot.js\`: your bot. This is the only code that counts.
- \`notes.md\`: your private memory. It is kept between rounds, nothing else you think is. Record what you tried, what worked and what to try next. Keep it under 150 lines.
- \`REPORT.md\` (read-only): how your bot did in the last round, with the moments before important goals.
- \`inspiration.js\` (read-only, sometimes present): another bot of yours with a different style.

You cannot run shell commands. Use the \`practice\` tool to play your current \`bot.js\` against a sparring partner. It reports results, errors and the goals you let in. You get a limited number of practice calls per round, so change something meaningful between them.

## The bot

Plain JavaScript (ES2023), one file, no imports. It must define a top-level function:

\`\`\`js
function decide(state) {
  return [goalie, defence, midfield, attack]; // each { y, angle, slideSpeed?, spinSpeed? } or null to leave it
}
\`\`\`

It is called ${T.decisionsPerSecond} times per second. Top-level variables keep their values during a match and are reset for the next one. There is no clock, network or console. Math.random is seeded. An endless loop or an exception wastes that decision: the rods keep moving to their last targets.

## Units and directions

Centimetres, seconds, radians. You ALWAYS attack towards +x and defend the goal at x = ${-T.halfLength}; the arena mirrors everything when you play on the other side.

\`state\`:
- \`t\`, \`timeLeft\`, \`score: { me, them }\`
- \`ball: { x, y, h, vx, vy }\` (\`h\` is the height of its centre, ${T.ballRadius} when it lies on the table)
- \`me\` and \`them\`: four rods each, in the order goalie, defence, midfield, attack: \`{ x, y, vy, angle, spin }\`

IMPORTANT: the ball and the opponent's rods are shown ${T.reactionDelay * 1000} ms late. Your own rods are live. At 500 cm/s the ball travels ${500 * T.reactionDelay} cm in that time, so predict where it is now, including bounces off the side walls.

A global \`TABLE\` holds these constants: ${Object.keys(T).map((key) => `\`${key}\``).join(", ")}. \`TABLE.rods[i]\` is \`{ role, x, men, travel }\`.

## The table

- Field: x from ${-T.halfLength} to ${T.halfLength}, y from ${-T.halfWidth} to ${T.halfWidth}. Goal mouths: |y| < ${T.goalHalfWidth}. Ball radius ${T.ballRadius}.
- Your rods (the opponent's are the mirror image, at -x):

| rod | x | figures at (relative to rod y) | rod y range |
|---|---|---|---|
${rods}

- Along x, from your goal: your goalie, your defence, THEIR attack, your midfield, THEIR midfield, your attack, THEIR defence, THEIR goalie.
- The figure at offset \`m\` stands at y = rod.y + m. Its foot is ${T.footHalfWidth * 2} wide (y) and ${T.footHalfDepth * 2} deep (x).
- Rods are ${height} above the glass and feet reach ${reach} below the rod. At angle a, the foot is at x = rod.x + ${reach}·sin(a) and its sole is ${height} − ${reach}·cos(a) above the glass.
- \`angle\` 0 hangs straight down. Positive swings the foot towards the opponent's goal. Limits ±${T.maxAngle}.
- The ball is ${T.ballRadius * 2} high, so it passes under a foot when |angle| is above about ${clears.toFixed(2)}.
- It is a glass table: a rolling ball hardly slows down. The side walls have a narrow slope and the corners a wider one that roll a dead ball back into play.
- The ball is light (17 g) and can jump. A foot that meets it well past vertical (angle above about 0.3) lifts it, and a hard enough chip flies off the table.
- A rod gives way a little when the ball hits it, so a blocked shot drops almost dead at the foot.
- \`y\` and \`angle\` are targets. Rods accelerate towards them and slide at up to ${T.maxSlideSpeed} cm/s and turn at up to ${T.maxSpinSpeed} rad/s. \`slideSpeed\` and \`spinSpeed\` (0 to 1) scale those top speeds for gentle play.

## Playing tips

- To shoot, get the foot BEHIND the ball (smaller x), then swing through it. A foot in front of the ball knocks it towards your own goal when it swings back.
- A longer swing hits harder. A straight hit sends the ball straight ahead; a sliding rod or a hit with the edge of the foot sends it at an angle.
- Lift your own figures (|angle| > 1) out of the way when the ball comes from behind them.
- The goalie and the defence should cover different lanes.

## Rules

- A match lasts 90 seconds or until someone scores 10. Every match is played on both sides of the table.
- A line that has the ball within reach must play it. If it keeps the ball for ${HOLD_SECONDS} seconds (goalie and defence count as one line), or the ball stays within 3 cm for ${STUCK_SECONDS} seconds, that team loses it. The team that hits the ball off the table loses it too.
- Serves come in from the middle of a side wall. After a lost ball, the serve drifts towards the goal of the team that lost it.
- What counts is average points over many matches: a win is 1, a draw with goals 0.33, and a goalless draw 0 for both. You cannot get anywhere without scoring.
- A rewritten bot replaces your current champion only if it earns more points.
`;
