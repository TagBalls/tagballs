import { BF_ALIVE, BF_BLUE_FLAG, BF_NEUTRAL_FLAG, BF_RED_FLAG } from '../../shared/protocol';
import { isBigBall } from '../../shared/constants';
import { EGG_ID } from '../../shared/simData/eggball';
import { CROWD_LABELS } from '../../shared/clientPerfLive';

const FULL = 24, TRAILS = 32, TITLES = 48;
const CROWD_ON = 16, CROWD_OFF = 12, CROWD_OFF_MS = 5000, CROWD_KEEP = 8, CROWD_FADE_MS = 400;

/* the crowd's on and off with its two lines and the wait (a count hovering at the line never flickers) */
class CrowdGate {
  on = false;
  private below = -1;
  update(n: number, now: number): boolean {
    if (!this.on) {
      if (n > CROWD_ON) {
        this.on = true;
        this.below = -1;
      }
    } else if (n > CROWD_OFF) this.below = -1;
    else if (this.below < 0) this.below = now;
    else if (now - this.below >= CROWD_OFF_MS) {
      this.on = false;
      this.below = -1;
    }
    return this.on;
  }
}

type B = { id: number; x: number; y: number; flags: number };

export class SceneBudget {
  level = 0;
  /* (slow-pc, fxTiers.ts budgetLimits) the counts at this setting; High keeps FULL, TRAILS, TITLES */
  lim = { full: FULL, trails: TRAILS, titles: TITLES };
  /* balls in view counted at the last plan, and how many of them were far */
  inView = 0;
  far = 0;
  private frame = 0;
  private stamp = new Map<number, number>();
  private idx = new Int32Array(64);
  private dist = new Float64Array(64);
  crowd = false;
  readonly gate = new CrowdGate();
  private fade = new Map<number, number>();
  private fadeSeen = new Map<number, number>();
  private at = -1;

  isFar(id: number) {
    return this.level > 0 && this.stamp.get(id) === this.frame;
  }
  crowdA(id: number): number {
    return this.fade.get(id) ?? 1;
  }

  /* balls: the frame's; the view box in tiles (the balls phase's inView, its pad of 1); hide: the frame's own test;
     you, eggHolder: always full detail, as is any flag carrier; (cx, cy): where nearness is measured from */
  plan(balls: B[], x0: number, y0: number, x1: number, y1: number, hide: (id: number) => boolean, you: number, eggHolder: number, cx: number, cy: number, now = performance.now()) {
    this.frame++;
    /* (ids that have left, dropped now and then) */
    if (this.stamp.size > 4 * balls.length + 64) this.stamp.clear();
    let n = 0;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (!(b.flags & BF_ALIVE) || isBigBall(b.id) || b.id === EGG_ID || !(b.x > x0 && b.x < x1 && b.y > y0 && b.y < y1) || hide(b.id)) continue;
      if (n >= this.idx.length) {
        const I = new Int32Array(this.idx.length * 2), D = new Float64Array(this.idx.length * 2);
        I.set(this.idx);
        D.set(this.dist);
        this.idx = I;
        this.dist = D;
      }
      this.idx[n] = i;
      const kept = b.id === you || b.id === eggHolder || (b.flags & (BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG)) !== 0;
      this.dist[n] = kept ? -1 : (b.x - cx) ** 2 + (b.y - cy) ** 2;
      n++;
    }
    this.inView = n;
    this.far = 0;
    const L = this.lim;
    this.level = n > L.titles ? 3 : n > L.trails ? 2 : n > L.full ? 1 : 0;
    const dt = this.at < 0 ? 0 : Math.max(0, Math.min(250, now - this.at));
    this.at = now;
    this.crowd = CROWD_LABELS && this.gate.update(n, now);
    if (!this.level && !this.crowd) {
      if (this.fade.size) this.fadeIn(balls, n, dt);
      return;
    }
    /* nearest first (kept ones at -1); insertion sort, ties by the frame's order */
    const I = this.idx, D = this.dist;
    for (let a = 1; a < n; a++) {
      const ia = I[a], da = D[a];
      let k = a;
      while (k > 0 && (D[k - 1] > da || (D[k - 1] === da && I[k - 1] > ia))) { I[k] = I[k - 1]; D[k] = D[k - 1]; k--; }
      I[k] = ia;
      D[k] = da;
    }
    /* the FULL nearest stay, and the kept ones wherever they rank; the rest are far */
    let full = 0;
    const step = dt / CROWD_FADE_MS;
    for (let a = 0; a < n; a++) {
      const id = balls[I[a]].id;
      /* (a crowd: past the CROWD_KEEP nearest, faded out; nearer, kept or back in) */
      if (this.crowd || this.fade.size) this.ease(id, this.crowd && D[a] >= 0 && full >= CROWD_KEEP ? 0 : 1, step);
      if (D[a] < 0) continue;
      if (full < L.full) { full++; continue; }
      if (!this.level) continue;
      this.stamp.set(id, this.frame);
      this.far++;
    }
    this.dropUnseen();
  }
  /* (CROWD_LABELS) one ball's strength a step toward `to`; back at 1 it leaves the map (an empty map: nothing faded) */
  private ease(id: number, to: number, step: number) {
    const a = this.fade.get(id) ?? 1;
    const b = to > a ? Math.min(to, a + step) : Math.max(to, a - step);
    if (b >= 1) this.fade.delete(id);
    else {
      this.fade.set(id, b);
      this.fadeSeen.set(id, this.frame);
    }
  }
  /* no crowd now, some balls still faded: those in view come back in; the rest as below */
  private fadeIn(balls: B[], n: number, dt: number) {
    const step = dt / CROWD_FADE_MS;
    for (let a = 0; a < n; a++) {
      const id = balls[this.idx[a]].id;
      if (this.fade.has(id)) this.ease(id, 1, step);
    }
    this.dropUnseen();
  }
  /* (a faded ball out of view this frame: forgotten, so it comes back drawn in full) */
  private dropUnseen() {
    for (const [id, f] of this.fadeSeen) {
      if (f === this.frame) continue;
      this.fadeSeen.delete(id);
      this.fade.delete(id);
    }
  }

  off() {
    this.level = 0;
    this.inView = 0;
    this.far = 0;
    this.crowd = false;
    this.fade.clear();
    this.fadeSeen.clear();
  }
}
