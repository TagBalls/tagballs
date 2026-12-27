/* Other balls' keys past the newest snapshot (shared/othersSmoothLive.ts). Each snapshot carries the keys every ball
   held at its tick; prediction used to hold those keys for every tick it guesses past it. Bots change keys every 2 or
   3 ticks (bot.ts think), so the further past the snapshot, the less those keys say: here a ball keeps its snapshot
   keys for `hold` ticks, then pushes the way it pushed on average over its last `span` snapshots, fading toward
   coasting by `fade` ticks. A share of a push is pressed on that share of ticks, evenly (the same ticks on every
   replay), so the shared physics (applyInput) runs unchanged. */
import { KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP } from '../../shared/constants';

const MOVE = KEY_UP | KEY_DOWN | KEY_LEFT | KEY_RIGHT;
const N = 16;
/* (track) ticks planned past a snapshot */
const PLAN = 40;

export interface GuessTune {
  /* ticks past the snapshot that keep its keys as they were */
  hold: number;
  /* snapshots averaged for the push after that */
  span: number;
  /* ticks (past hold) over which the push fades to a third; 0: no fade */
  fade: number;
  /* (shared/othersSmoothLive.ts COAST) past hold, no keys at all: the ball coasts on its speed under friction */
  coast?: number;
  /* what the push fades to by `fade` (default a third) */
  floor?: number;
  /* (confidence) a ball whose recent corrections average over this (tiles) fades to `floor`; the rest to a third */
  trust?: number;
  /* (shared/othersGuessLive.ts) past hold, the push is the expected one: the snapshot's keys weighted by how likely they
     still are (exp(-ticks past hold / mix)), the recent average push for the rest; 0: the average push alone */
  mix?: number;
  /* (shared/othersGuessLive.ts TRACK) past hold, each axis steered the way a bot drives (bot.ts keysToward): pressed
     toward a speed it holds, the one its recent snapshots averaged, when over `th` off; held right on while its recent
     keys held it all the time, never pressed while they never did; the ball's speed carried on by the physics' push
     (acc a tick, top speed max) and damping (damp a tick) from the snapshot's speed */
  track?: { th: number; acc: number; max: number; damp: number };
}

export class OthersKeys {
  /* by ball: its move keys at the last N snapshot ticks (tick % N), and the newest tick noted */
  private hist = new Map<number, { k: Int8Array; t: Int32Array; vx: Float32Array; vy: Float32Array }>();

  note(id: number, tick: number, keys: number, vx = 0, vy = 0) {
    let h = this.hist.get(id);
    if (!h) this.hist.set(id, (h = { k: new Int8Array(N), t: new Int32Array(N).fill(-1), vx: new Float32Array(N), vy: new Float32Array(N) }));
    h.k[tick % N] = keys & MOVE;
    h.t[tick % N] = tick;
    h.vx[tick % N] = vx;
    h.vy[tick % N] = vy;
  }

  /* (track) a ball's planned keys past its newest snapshot, worked out once per snapshot */
  private plans = new Map<number, { from: number; keys: Int8Array }>();
  private plan(id: number, from: number, g: GuessTune) {
    const p = this.plans.get(id);
    if (p && p.from === from) return p.keys;
    const h = this.hist.get(id)!, t = g.track!, keys = new Int8Array(PLAN);
    const at = (x: number) => ((x % N) + N) % N;
    let dx = 0, dy = 0, mx = 0, my = 0, n = 0;
    for (let q = from; q > from - g.span; q--) {
      if (h.t[at(q)] !== q) continue;
      const kk = h.k[at(q)];
      dx += (kk & KEY_RIGHT ? 1 : 0) - (kk & KEY_LEFT ? 1 : 0);
      dy += (kk & KEY_DOWN ? 1 : 0) - (kk & KEY_UP ? 1 : 0);
      mx += h.vx[at(q)];
      my += h.vy[at(q)];
      n++;
    }
    let vx = h.vx[at(from)], vy = h.vy[at(from)];
    if (n) { dx /= n; dy /= n; mx /= n; my /= n; }
    /* the speed each axis steers toward: on while always on, off while never on, else what it averaged */
    const wx = dx >= 0.9 ? Infinity : dx <= -0.9 ? -Infinity : mx, wy = dy >= 0.9 ? Infinity : dy <= -0.9 ? -Infinity : my;
    for (let k = 1; k < PLAN; k++) {
      const kx = !dx ? 0 : wx - vx > t.th ? 1 : wx - vx < -t.th ? -1 : 0;
      const ky = !dy ? 0 : wy - vy > t.th ? 1 : wy - vy < -t.th ? -1 : 0;
      keys[k] = (kx > 0 ? KEY_RIGHT : kx < 0 ? KEY_LEFT : 0) | (ky > 0 ? KEY_DOWN : ky < 0 ? KEY_UP : 0);
      if (kx && kx * vx < t.max) vx += kx * t.acc;
      if (ky && ky * vy < t.max) vy += ky * t.acc;
      vx *= t.damp;
      vy *= t.damp;
    }
    this.plans.set(id, { from, keys });
    return keys;
  }

  drop(id: number) {
    this.hist.delete(id);
    this.missAvg.delete(id);
    this.plans.delete(id);
  }

  /* by ball: its snapshot corrections, averaged over about the last five (tiles) */
  private missAvg = new Map<number, number>();
  miss(id: number, d: number) {
    const m = this.missAvg.get(id) ?? 0;
    this.missAvg.set(id, m + (Math.min(d, 1) - m) * 0.2);
  }

  /* the move keys to step ball `id` with at server tick `tick`, `k` ticks past its newest snapshot (whose keys are
     `held`) */
  keysAt(id: number, held: number, k: number, from: number, g: GuessTune) {
    if (k <= g.hold) return held;
    if (g.coast) return held & ~MOVE;
    const h = this.hist.get(id);
    if (!h) return held;
    if (g.track && h.t[((from % N) + N) % N] === from) return (held & ~MOVE) | this.plan(id, from, g)[Math.min(k, PLAN - 1)];
    let sx = 0, sy = 0, n = 0;
    for (let t = from; t > from - g.span; t--) {
      if (h.t[((t % N) + N) % N] !== t) continue;
      const kk = h.k[((t % N) + N) % N];
      sx += (kk & KEY_RIGHT ? 1 : 0) - (kk & KEY_LEFT ? 1 : 0);
      sy += (kk & KEY_DOWN ? 1 : 0) - (kk & KEY_UP ? 1 : 0);
      n++;
    }
    if (!n) return held;
    const lo = g.trust !== undefined && (this.missAvg.get(id) ?? 0) <= g.trust ? 1 / 3 : g.floor ?? 1 / 3;
    const f = g.fade > 0 ? Math.max(lo, 1 - ((k - g.hold) / g.fade) * (1 - lo)) : 1;
    let mx = (sx / n) * f, my = (sy / n) * f;
    if (g.mix) {
      const p = Math.exp(-(k - g.hold) / g.mix);
      const hx = (held & KEY_RIGHT ? 1 : 0) - (held & KEY_LEFT ? 1 : 0), hy = (held & KEY_DOWN ? 1 : 0) - (held & KEY_UP ? 1 : 0);
      mx = p * hx + (1 - p) * mx;
      my = p * hy + (1 - p) * my;
    }
    /* the share of ticks pressed, spread evenly over the ticks past hold */
    const j = k - g.hold;
    const on = (m: number) => Math.floor(j * Math.abs(m) + 0.5) > Math.floor((j - 1) * Math.abs(m) + 0.5);
    let out = held & ~MOVE;
    if (on(mx)) out |= mx > 0 ? KEY_RIGHT : KEY_LEFT;
    if (on(my)) out |= my > 0 ? KEY_DOWN : KEY_UP;
    return out;
  }
}
