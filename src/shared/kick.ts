/* The kick (Rally, and Hockey's puck): a fresh press of the action key (Space) with no Space powerup, while your ball
 is touching the big ball or within KICK.reach of it, kicks it. The big ball gets a push away from you (bent toward
 the way you're rolling when you roll into it), harder the faster you go; then KICK.cd before the next. The room runs
 it before the tick's input (room.ts kick) and prediction runs the same for your own ball at the same point
 (client.ts predictKick), so a kick shows at once. Other players' kicks come with the server's word, like their pops.
 Out of reach, Space does what it did before (your horn).
 Rally only (not Hockey): holding Space charges the next kick (CHARGE, chargeStep); a charged kick fires as soon as your
 ball is in reach while Space is still held. */
import { Vec2 } from './simData/geom';
import type { BodyLike as Body } from './simData/bodyLike';
import { PHYS } from './constants';
import { KICK, CHARGE, chargeFrac } from './simData/kick';
export { KICK, kickOn, CHARGE, CHARGE_SPENT, chargeStep, chargeFrac, bigInGoal } from './simData/kick';

/* your ball is close enough to kick the big one */
export function kickInReach(me: Body, ball: Body, ballR: number = PHYS.ballRadius, bigR: number = PHYS.puckRadius) {
  const a = me.getPosition(), b = ball.getPosition();
  return Math.hypot(b.x - a.x, b.y - a.y) - ballR - bigR <= KICK.reach;
}

/* The kick: the big ball's new velocity, set straight (the same on both sides). Returns where it was struck (the
   point between the balls), the big ball's middle, and how hard (0 to 1, for the sound and the ring), or null when out
   of reach. `chg`: ticks of charge (CHARGE), 0 for a tap. */
export function kickApply(me: Body, ball: Body, ballR: number = PHYS.ballRadius, bigR: number = PHYS.puckRadius, chg = 0): { x: number; y: number; bx: number; by: number; s: number } | null {
  if (!kickInReach(me, ball, ballR, bigR)) return null;
  const a = me.getPosition(), b = ball.getPosition(), v = me.getLinearVelocity();
  const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  let ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
  const hx = a.x + ux * ballR, hy = a.y + uy * ballR, bx = b.x, by = b.y;
  const sp = Math.hypot(v.x, v.y);
  /* rolling into it: the kick bends toward the way you roll */
  const into = sp > 0.5 ? (v.x * ux + v.y * uy) / sp : 0;
  if (into > 0) {
    const kx = ux + (v.x / sp) * KICK.bend, ky = uy + (v.y / sp) * KICK.bend, kl = Math.hypot(kx, ky) || 1;
    ux = kx / kl;
    uy = ky / kl;
  }
  let push = KICK.base + KICK.perSpeed * Math.max(0, v.x * ux + v.y * uy);
  let max: number = KICK.max;
  /* (charged: a harder push and a higher cap, by how full; a tap's numbers untouched) */
  if (chg > 0) {
    const f = chargeFrac(chg);
    push *= 1 + (CHARGE.mul - 1) * f;
    max += (CHARGE.max - KICK.max) * f;
  }
  const bv = ball.getLinearVelocity();
  let nx = bv.x + ux * push, ny = bv.y + uy * push;
  const ns = Math.hypot(nx, ny);
  if (ns > max) {
    nx *= max / ns;
    ny *= max / ns;
  }
  ball.setLinearVelocity(Vec2(nx, ny));
  ball.setAwake(true);
  return { x: hx, y: hy, bx, by, s: Math.min(1, push / (KICK.base + KICK.perSpeed * PHYS.maxSpeed)) };
}
