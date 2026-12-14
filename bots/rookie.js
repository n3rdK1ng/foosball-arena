// The starting bot: every rod follows the ball and kicks when it is in reach.
function decide(s) {
  const ballY = s.ball.y + s.ball.vy * TABLE.reactionDelay;
  const ballX = s.ball.x + s.ball.vx * TABLE.reactionDelay;
  return TABLE.rods.map((rod, i) => {
    // Use the figure that has to travel least to reach the ball.
    let y = 0;
    let best = Infinity;
    for (const man of rod.men) {
      const wanted = Math.max(-rod.travel, Math.min(rod.travel, ballY - man));
      const cost = Math.abs(wanted + man - ballY) * 10 + Math.abs(wanted - s.me[i].y);
      if (cost < best) {
        best = cost;
        y = wanted;
      }
    }
    const ahead = ballX - rod.x;
    let angle = 0;
    if (ahead < -2) angle = 1.5; // ball is behind: lift the feet and let it through
    else if (ahead < 6.5) angle = 1.1; // in reach: kick
    else if (ahead < 15) angle = -0.8; // coming closer: wind up
    return { y, angle };
  });
}
