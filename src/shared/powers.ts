/* A ball's powers as snapshot flags, and back. The server works out a ball's flags from its powerups (powerFlags),
 then sets the ball's power (physics.ts BallPower) from those flags with applyPowerFlags; prediction sets it from the
 same flags in each snapshot with syncPower. One function both ways, so the two never disagree about what a flag does. */
import type { BodyLike as Body } from './simData/bodyLike';
import { KEY_ACTION, POWER } from './constants';
import { fitBall } from './simData/fit';
import { powerOf, type BallPower } from './simData/ballState';
import { BF_BLUE_FLAG, BF_BOUNCY, BF_FROZEN, BF_GROW, BF_LIGHT, BF_MAGNET, BF_NEUTRAL_FLAG, BF_RED_FLAG, BF_REPEL, BF_SHRINK, BF_STUN, actionOf, blinkCharges, dashCharges, type BallSnap } from './protocol';
import type { Phys } from './rules';
import { gpRead } from './simData/powers';
export { gpRead, gpWire } from './simData/powers';

/* size, mass, bounce, Magnet and Repel, what the action key does, and flag carrying, from a ball's flags */
function applyPowerFlags(p: BallPower, flags: number) {
  p.scale = flags & BF_SHRINK ? POWER.shrinkScale : flags & BF_GROW ? POWER.growScale : 1;
  /* Shrink keeps your mass (density up as the area goes down); Grow keeps the density, so it's heavier */
  p.density = (flags & BF_SHRINK ? 1 / (POWER.shrinkScale * POWER.shrinkScale) : 1) * (flags & BF_LIGHT ? POWER.lightDensity : 1);
  p.accel = flags & BF_LIGHT ? POWER.lightAccel : 1;
  p.bounce = flags & BF_BOUNCY ? POWER.bouncyRestitution : 0;
  p.magnet = (flags & BF_MAGNET) !== 0;
  p.repel = (flags & BF_REPEL) !== 0;
  p.act = actionOf(flags);
  p.carrier = (flags & (BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG)) !== 0;
}

/* Prediction: a ball's power exactly as the server had it at this snapshot (its counters included), and its fixture
   to match. */
export function syncPower(body: Body, sb: BallSnap, team: number, phys: Phys) {
  const p = powerOf(body);
  p.team = team;
  applyPowerFlags(p, sb.flags);
  p.stun = sb.stun ?? (sb.flags & BF_STUN ? 1 : 0);
  p.frozen = sb.frozen ?? (sb.flags & BF_FROZEN ? 1 : 0);
  p.lock = sb.lock ?? 0;
  p.slow = sb.slow ?? 0;
  p.dashCd = sb.dcd ?? 0;
  p.dash = dashCharges(sb.flags);
  p.blink = blinkCharges(sb.flags);
  p.oil = sb.oilc ?? 0;
  /* the Heavy powerup: ticks of it left and heavy now (the snapshot's Heavy block); fitBall below gives the mass */
  p.hvy = sb.hvy ?? 0;
  p.hvOn = !!sb.hvo;
  /* Rocket's gauge and Spin dash's charge (SNAP_SR_MARK): the predictor takes them as they are (rustPredict.ts) */
  p.sr = sb.sr ?? 0;
  /* the gravity powerups held, Jet Burst's charges and a Ground Pound under way (gpWire) */
  const g = gpRead(sb.gp ?? 0);
  p.gp = g.held;
  p.jet = g.jet;
  p.pounding = g.pounding;
  p.oily = sb.oily ?? 0;
  p.action = ((sb.keys ?? 0) & KEY_ACTION) !== 0;
  /* the Jump key held then (protocol 19: the snapshot's extra keys block), so the next fresh press is the same one */
  p.jumpKey = ((sb.xk ?? 0) & 1) !== 0;
  /* motion pieces (pieces.ts): its layer and cannon state; in a cannon gravity is off */
  p.layer = sb.layer ?? 0;
  p.can = sb.can ?? 0;
  p.aim = sb.aim ?? 0;
  p.chg = sb.chg ?? 0;
  p.cin = sb.cin ?? 0;
  p.rest = sb.crest ?? 0;
  p.from = sb.cfrom ?? 0;
  p.cturn = sb.cturn ?? 0;
  p.ck0 = sb.ck0 ?? 0;
  const gs = p.can ? 0 : 1;
  if (body.getGravityScale() !== gs) body.setGravityScale(gs);
  fitBall(body, phys);
}

