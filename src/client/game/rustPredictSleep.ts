/* A Mars ball at rest in a Rust predictor opened mid-map (pred-b13; shared/rustSimLive.ts RP_LATE_SLEEP, server-rs
   predict_sleep.rs). At each snapshot's reset client.ts tells the predictor which Mars balls the snapshots show at
   rest; it puts them to sleep, so they stay where the server has them until something touches them. The rule reads the
   place as well as the speed: a ball Box2D is pushing out of a wall moves with almost no speed of its own. */
import { KEY_DOWN, KEY_UP } from '../../shared/constants';
import { BF_ALIVE, type BallSnap } from '../../shared/protocol';
import { RP_LATE_STAND_REST, RP_LATE_STAND_TICKS } from '../../shared/rustSimLive';

/* tiles a tick, tiles a second, radians a second */
const REST_MOVE = 1e-5, REST_SPEED = 1e-4, REST_SPIN = 1e-3;
/* the snapshots at most this many ticks apart */
const REST_TICKS = 4;

/* in play in this snapshot and the one before, moved at most REST_MOVE a tick between them, and slower than
   REST_SPEED and REST_SPIN now */
export function ballAtRest(now: BallSnap, was: BallSnap | undefined, ticks: number): boolean {
  if (!was || ticks < 1 || ticks > REST_TICKS || !(now.flags & BF_ALIVE) || !(was.flags & BF_ALIVE)) return false;
  const m = REST_MOVE * ticks;
  return Math.abs(now.x - was.x) <= m && Math.abs(now.y - was.y) <= m && Math.hypot(now.vx, now.vy) < REST_SPEED && Math.abs(now.w ?? 0) < REST_SPIN;
}

/* Your ball standing, for a mid-map open on a gravity map (shared/rustSimLive.ts RP_LATE_STAND): told a snapshot at a
   time while the map follows the server. Standing: in play, no speed up or down (under STAND_SPEED tiles a second)
   and as high as a tick before (within STAND_MOVE), for RP_LATE_STAND_REST ticks; and at the open's own tick neither
   Up nor Down nor a jump key held (what the JumpState's `up` and `dn` say of that tick). A ball on a slope, in the air
   or gone is not standing. */
const STAND_SPEED = 1e-3, STAND_MOVE = 1e-4;
export class StandWatch {
  private tick = -1;
  private y = 0;
  /* the tick it has stood since, and the tick an open was first held for it */
  private since = -1;
  private heldAt = -1;
  /* (no jump key held in the last snapshot seen) */
  private quiet = false;
  /* (tests) the snapshots an open was held for, and whether the last answer was the wait running out */
  held = 0;
  timedOut = false;
  reset() {
    this.tick = this.since = this.heldAt = -1;
  }
  /* each snapshot while following: your ball in it (none: nothing of yours to predict) */
  see(tick: number, sb: BallSnap | undefined) {
    const still = !!sb && (sb.flags & BF_ALIVE) !== 0 && Math.abs(sb.vy) < STAND_SPEED;
    this.quiet = !!sb && sb.keys !== undefined && !(sb.keys & (KEY_UP | KEY_DOWN)) && !sb.xk;
    const dt = tick - this.tick;
    if (!still) this.since = -1;
    else if (this.since < 0 || this.tick < 0 || dt < 1 || dt > 2 || Math.abs(sb!.y - this.y) > STAND_MOVE * dt) this.since = tick;
    this.tick = tick;
    this.y = sb?.y ?? 0;
  }
  /* may the predictor open at this snapshot: your ball has stood RP_LATE_STAND_REST ticks, you have none, or the open
     has been held RP_LATE_STAND_TICKS already */
  ok(tick: number, has: boolean): boolean {
    this.timedOut = false;
    if (!has || (this.quiet && this.since >= 0 && tick - this.since >= RP_LATE_STAND_REST)) return true;
    if (this.heldAt < 0) this.heldAt = tick;
    if (tick - this.heldAt >= RP_LATE_STAND_TICKS) return (this.timedOut = true);
    this.held++;
    return false;
  }
}
