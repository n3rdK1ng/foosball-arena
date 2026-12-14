// A sensible club player: guards the goal, winds up, then strikes.
const REACH = 6.5;

function predictBall(s) {
  const t = TABLE.reactionDelay;
  let y = s.ball.y + s.ball.vy * t;
  const wall = TABLE.halfWidth - TABLE.ballRadius;
  if (y > wall) y = 2 * wall - y;
  if (y < -wall) y = -2 * wall - y;
  return { x: s.ball.x + s.ball.vx * t, y, vx: s.ball.vx, vy: s.ball.vy };
}

// Where the ball will cross this rod, or where it is now if it is not heading here.
function arrivalY(ball, rodX) {
  const t = (rodX - ball.x) / ball.vx;
  if (!(t > 0 && t < 0.6)) return ball.y;
  const wall = TABLE.halfWidth - TABLE.ballRadius;
  let y = ball.y + ball.vy * t;
  while (Math.abs(y) > wall) y = Math.sign(y) * 2 * wall - y;
  return y;
}

function slideTo(rod, current, targetY) {
  let best = { cost: Infinity, y: 0 };
  for (const man of rod.men) {
    const y = Math.max(-rod.travel, Math.min(rod.travel, targetY - man));
    const cost = Math.abs(y + man - targetY) * 10 + Math.abs(y - current);
    if (cost < best.cost) best = { cost, y };
  }
  return best.y;
}

function decide(s) {
  const ball = predictBall(s);
  return TABLE.rods.map((rod, i) => {
    const me = s.me[i];
    const ahead = ball.x - rod.x;
    let target = arrivalY(ball, rod.x);

    if (rod.role === "goalie" && ahead > REACH) {
      // Stand on the line between the ball and the middle of the goal.
      const share = ahead / (ball.x + TABLE.halfLength);
      const guard = ball.vx < -40 ? target : ball.y * (1 - share);
      target = Math.max(-TABLE.goalHalfWidth, Math.min(TABLE.goalHalfWidth, guard));
    }
    const y = slideTo(rod, me.y, target);

    if (ahead < -3.5) return { y, angle: 1.5 }; // out of reach behind us: let it through
    if (ahead > REACH + 3) return { y, angle: ahead < 25 && ball.vx > -60 ? -0.6 : 0 };

    const footX = rod.x + 7.5 * Math.sin(me.angle);
    const gaps = rod.men.map((man) => ball.y - (me.y + man));
    const gap = gaps.reduce((a, b) => (Math.abs(a) < Math.abs(b) ? a : b));
    if (footX < ball.x - 2) {
      // Behind the ball: line up, then strike.
      return { y, angle: Math.abs(gap) < 1.5 ? 1.2 : -0.9 };
    }
    if (ball.vx < -60) return { y, angle: 0 }; // too fast to play around: block it
    // In front of the ball: step aside first, so it is not kicked backwards.
    const CLEAR = 3.4;
    if (Math.abs(gap) >= CLEAR) return { y: me.y, angle: -0.9 };
    const room = (dir) => Math.abs(me.y + dir * CLEAR) <= rod.travel;
    const dir = room(-Math.sign(gap || 1)) ? -Math.sign(gap || 1) : Math.sign(gap || 1);
    return { y: me.y + dir * (CLEAR + 0.5), angle: me.angle };
  });
}
