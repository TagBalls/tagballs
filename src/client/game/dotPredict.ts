/* Small synced bodies in prediction (contraptions.ts ctSyncBodies dots: the ball pit's balls, shared/pitWorld.ts): where
 to draw them, and how corrections blend. CtPredict (ctPredict.ts) calls in at each step, each snapshot and each
 frame, as it does for its props: each dot's drawn path is its position at the last two steps, and when a snapshot
 moves it, an offset keeps it drawn where it was and eases out over BLEND_MS. Flat arrays, so a full pit costs a few
 microseconds a frame. */
import type { BodyLike as Body } from '../../shared/simData/bodyLike';
import { DT } from '../../shared/constants';
import { SLOT_DOT, type CtWorld } from '../../shared/simData/contraptions';

const BLEND_MS = 40;
/* a correction this big (tiles) shows at once (a ball coming back into the pit) */
const BLEND_MAX = 3;

export class DotTrack {
  private bodies: Body[] = [];
  private prev = new Float32Array(0);
  private cur = new Float32Array(0);
  private err = new Float32Array(0);
  private out = new Float32Array(0);
  private ready = false;
  corr: number[] | null = null;

  setWorld(cw: CtWorld | null) {
    this.bodies = cw ? cw.slots.filter((s) => s.t === SLOT_DOT && s.b).map((s) => s.b!) : [];
    const n = this.bodies.length * 2;
    this.prev = new Float32Array(n);
    this.cur = new Float32Array(n);
    this.err = new Float32Array(n);
    this.out = new Float32Array(n);
    this.ready = false;
  }
  get count() {
    return this.bodies.length;
  }
  private read(into: Float32Array) {
    for (let i = 0; i < this.bodies.length; i++) {
      const p = this.bodies[i].getPosition();
      into[i * 2] = p.x;
      into[i * 2 + 1] = p.y;
    }
  }
  /* one step of the local world done */
  stepped() {
    if (!this.bodies.length) return;
    if (!this.ready) {
      this.read(this.cur);
      this.ready = true;
    }
    this.prev.set(this.cur);
    this.read(this.cur);
  }
  /* a snapshot reset them and the inputs were replayed: keep each drawn where it was, an offset that eases out */
  reconciled(alpha: number) {
    const n = this.bodies.length;
    if (!n) return;
    if (!this.ready) {
      this.read(this.cur);
      this.prev.set(this.cur);
      this.ready = true;
      return;
    }
    const { prev, cur, err } = this;
    for (let i = 0; i < n; i++) {
      const b = this.bodies[i], p = b.getPosition(), v = b.getLinearVelocity();
      const j = i * 2;
      const dx = prev[j] + (cur[j] - prev[j]) * alpha + err[j], dy = prev[j + 1] + (cur[j + 1] - prev[j + 1]) * alpha + err[j + 1];
      const d = Math.hypot(cur[j] - p.x, cur[j + 1] - p.y);
      if (this.corr && this.corr.length < 200000) this.corr.push(d);
      /* the new path into this tick runs back along the dot's own speed */
      const bx = p.x - v.x * DT, by = p.y - v.y * DT;
      const ex = dx - (bx + (p.x - bx) * alpha), ey = dy - (by + (p.y - by) * alpha);
      const big = Math.hypot(ex, ey) > BLEND_MAX;
      err[j] = big ? 0 : ex;
      err[j + 1] = big ? 0 : ey;
      prev[j] = bx;
      prev[j + 1] = by;
      cur[j] = p.x;
      cur[j + 1] = p.y;
    }
  }
  blend(dtMs: number) {
    if (!this.bodies.length) return;
    const k = Math.exp(-Math.min(dtMs, 1000) / BLEND_MS);
    const e = this.err;
    for (let i = 0; i < e.length; i++) e[i] = Math.abs(e[i] * k) < 1e-5 ? 0 : e[i] * k;
  }
  /* where to draw each dot: x, y pairs in slot order (undefined when there are none) */
  view(alpha: number): Float32Array | undefined {
    if (!this.bodies.length) return undefined;
    if (!this.ready) {
      this.read(this.cur);
      this.prev.set(this.cur);
      this.ready = true;
    }
    const { prev, cur, err, out } = this;
    for (let j = 0; j < out.length; j++) out[j] = prev[j] + (cur[j] - prev[j]) * alpha + err[j];
    return out;
  }
  /* corrections so far, in px (40 a tile): average, 95th percentile, largest, count */
  stats() {
    const l = (this.corr ?? []).map((c) => c * 40).sort((a, b) => a - b);
    if (!l.length) return { avg: 0, p95: 0, max: 0, n: 0 };
    return { avg: l.reduce((s, v) => s + v, 0) / l.length, p95: l[Math.floor(l.length * 0.95)], max: l[l.length - 1], n: l.length };
  }
}
