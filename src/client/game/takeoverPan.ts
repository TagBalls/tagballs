import { INTRO_PAN_S } from './introPan';
import { SPAWN_PAN_MS, easeInOut, type Pt } from './spawnPan';

/* the pan's longest: the pregame pan's */
const TAKEOVER_PAN_MS = INTRO_PAN_S * 1000;
/* the "Joining" line names the next count as yours this long */
const TAKEOVER_CLAIM_MS = 1500;

export class TakeoverPan {
  id = 0;
  private start = 0;
  private dur = 0;
  private fromX = 0;
  private fromY = 0;
  private out = false;
  private still = false;
  private claimAt = -1e9;
  private pendId = 0;
  private pendAt = -1e9;
  private pendMs = 0;
  /* the room told you "Joining" (you will take the next counted ball; it may come just before or after the count) */
  claim(nowMs: number) {
    this.claimAt = nowMs;
  }
  /* a takeCount as heard (the room's tick list): a count that does not hold still may be yours; until 0 calls one off */
  heard(ev: { id: number; until: number; h?: 1 }, nowMs: number, countMs: number) {
    if (!(ev.until > 0)) {
      if (ev.id === this.id) this.stop();
      if (ev.id === this.pendId) this.pendId = 0;
      return;
    }
    /* (another count on the ball you wait for: a hold count is someone else taking it) */
    if (ev.h) {
      if (ev.id === this.id) this.stop();
      return;
    }
    this.pendId = ev.id;
    this.pendAt = nowMs;
    this.pendMs = countMs;
  }
  /* each frame before step: the claim and a count heard close together start the pan (only while you watch) */
  match(nowMs: number, cam: Pt, still: boolean, watching: boolean) {
    if (!watching) {
      this.id = 0;
      return;
    }
    if (!this.pendId || Math.abs(this.pendAt - this.claimAt) > TAKEOVER_CLAIM_MS) return;
    const ms = this.pendMs - (nowMs - this.pendAt);
    this.id = this.pendId;
    this.pendId = 0;
    this.claimAt = -1e9;
    this.still = still;
    this.out = false;
    this.begin(nowMs, cam, Math.max(0, Math.min(TAKEOVER_PAN_MS, ms / 2)));
  }
  private begin(nowMs: number, cam: Pt, dur: number) {
    this.start = nowMs;
    this.dur = this.still ? 0 : dur;
    this.fromX = cam.x;
    this.fromY = cam.y;
  }
  stop() {
    this.id = 0;
  }
  /* each frame while active: `ball` the drawn ball (null: not drawn); writes the camera into `cam` */
  step(nowMs: number, ball: { x: number; y: number; alive: boolean } | null, cam: Pt) {
    if (!this.id) return;
    if (!ball || !ball.alive) {
      /* popped: hold where it is; the pan starts again when the ball is back */
      this.out = true;
      return;
    }
    if (this.out) {
      this.out = false;
      this.begin(nowMs, cam, SPAWN_PAN_MS);
    }
    const e = this.dur <= 0 ? 1 : easeInOut((nowMs - this.start) / this.dur);
    cam.x = this.fromX + (ball.x - this.fromX) * e;
    cam.y = this.fromY + (ball.y - this.fromY) * e;
  }
}
