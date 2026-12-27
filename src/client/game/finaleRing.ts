import type { BallView } from './client';
import type { EggDraw } from './eggArt';

type Feats = { s: number; u: number }[];
/* a ball's numbers in its slot */
const X = 0, Y = 1, VX = 2, VY = 3, Z = 4, SHIELD = 5, CN = 6, CAIM = 7, CCHG = 8, CIN = 9, FL = 10, OILY = 11, GP = 12, BST = 13, R = 14, VZ = 15, SHAPE = 16, A = 17, SLOW = 18, SLH = 19, HVY = 20, HVO = 21;
const ID = 22, FLAGS = 23;
const NF = 24;
const opt = (v: number | undefined) => (v === undefined ? NaN : v);
const optB = (v: boolean | undefined) => (v === undefined ? NaN : v ? 1 : 0);

export class FinaleRing {
  /* frames: a ring of `cap`, the oldest at `head`, `n` of them */
  private cap = 0;
  private head = 0;
  n = 0;
  private t = new Float64Array(0);
  private tick = new Float64Array(0);
  private nb = new Int32Array(0);
  private nc = new Int32Array(0);
  private feats: (Feats | null)[] = [];
  private eggs: (EggDraw | undefined)[] = [];
  /* balls: `bmax` slots a frame of NF numbers each (ids and flags too, as the numbers they were: a flag in bit 31) */
  private bmax = 0;
  private num = new Float64Array(0);
  /* carriers: `cmax` pairs a frame (flag index, carrier) */
  private cmax = 0;
  private car = new Int32Array(0);

  constructor(cap = 1024, bmax = 16, cmax = 4) {
    this.alloc(cap, bmax, cmax);
  }

  /* (re)lay the arrays out for cap frames of bmax balls and cmax carriers, keeping the frames held, oldest first at 0 */
  private alloc(cap: number, bmax: number, cmax: number) {
    const o = { t: this.t, tick: this.tick, nb: this.nb, nc: this.nc, feats: this.feats, eggs: this.eggs, num: this.num, car: this.car, cap: this.cap, head: this.head, bmax: this.bmax, cmax: this.cmax };
    this.t = new Float64Array(cap);
    this.tick = new Float64Array(cap);
    this.nb = new Int32Array(cap);
    this.nc = new Int32Array(cap);
    this.feats = new Array<Feats | null>(cap).fill(null);
    this.eggs = new Array<EggDraw | undefined>(cap).fill(undefined);
    this.num = new Float64Array(cap * bmax * NF);
    this.car = new Int32Array(cap * cmax * 2);
    for (let k = 0; k < this.n; k++) {
      const i = (o.head + k) % o.cap;
      this.t[k] = o.t[i];
      this.tick[k] = o.tick[i];
      this.nb[k] = o.nb[i];
      this.nc[k] = o.nc[i];
      this.feats[k] = o.feats[i];
      this.eggs[k] = o.eggs[i];
      for (let j = 0; j < o.nb[i]; j++) {
        this.num.set(o.num.subarray((i * o.bmax + j) * NF, (i * o.bmax + j + 1) * NF), (k * bmax + j) * NF);
      }
      this.car.set(o.car.subarray(i * o.cmax * 2, i * o.cmax * 2 + o.nc[i] * 2), k * cmax * 2);
    }
    this.cap = cap;
    this.bmax = bmax;
    this.cmax = cmax;
    this.head = 0;
  }

  private at(k: number) {
    return (this.head + k) % this.cap;
  }

  /* the newest frame's features list (to keep it when nothing changed) */
  lastFeats(): Feats | null {
    return this.n ? this.feats[this.at(this.n - 1)] : null;
  }

  /* this frame, as drawn; then frames older than `keepMs` dropped */
  push(t: number, tick: number, balls: readonly BallView[], feats: Feats, flagState: readonly { i: number; carrier: number }[], egg: EggDraw | undefined, keepMs: number) {
    while (this.n && t - this.t[this.head] > keepMs) this.drop();
    let carriers = 0;
    for (const f of flagState) if (f.carrier) carriers++;
    if (this.n === this.cap || balls.length > this.bmax || carriers > this.cmax) this.alloc(this.n === this.cap ? this.cap * 2 : this.cap, Math.max(this.bmax, balls.length), Math.max(this.cmax, carriers));
    const i = this.at(this.n);
    this.n++;
    this.t[i] = t;
    this.tick[i] = tick;
    this.nb[i] = balls.length;
    this.nc[i] = carriers;
    this.feats[i] = feats;
    this.eggs[i] = egg;
    const N = this.num;
    for (let j = 0; j < balls.length; j++) {
      const b = balls[j], s = i * this.bmax + j, o = s * NF;
      N[o + ID] = b.id;
      N[o + FLAGS] = b.flags;
      N[o + X] = b.x;
      N[o + Y] = b.y;
      N[o + VX] = b.vx;
      N[o + VY] = b.vy;
      N[o + Z] = b.z;
      N[o + SHIELD] = optB(b.shield);
      const c = b.cannon;
      N[o + CN] = c ? c.n : NaN;
      N[o + CAIM] = c ? c.aim : NaN;
      N[o + CCHG] = c ? c.chg : NaN;
      N[o + CIN] = c ? opt(c.in) : NaN;
      N[o + FL] = opt(b.fl);
      N[o + OILY] = opt(b.oily);
      N[o + GP] = opt(b.gp);
      N[o + BST] = optB(b.bst);
      N[o + R] = opt(b.r);
      N[o + VZ] = opt(b.vz);
      N[o + SHAPE] = opt(b.shape);
      N[o + A] = opt(b.a);
      N[o + SLOW] = opt(b.slow);
      N[o + SLH] = opt(b.slh);
      N[o + HVY] = opt(b.hvy);
      N[o + HVO] = opt(b.hvo);
    }
    let k = i * this.cmax * 2;
    for (const f of flagState) if (f.carrier) { this.car[k++] = f.i; this.car[k++] = f.carrier; }
  }

  private drop() {
    const i = this.head;
    this.feats[i] = null;
    this.eggs[i] = undefined;
    this.head = (this.head + 1) % this.cap;
    this.n--;
  }

  frameT(k: number) {
    return this.t[this.at(k)];
  }
  frameTick(k: number) {
    return this.tick[this.at(k)];
  }
  frameFeats(k: number): Feats {
    return this.feats[this.at(k)] ?? [];
  }
  frameEgg(k: number) {
    return this.eggs[this.at(k)];
  }
  /* (the finale only: made afresh) */
  frameCarriers(k: number) {
    const i = this.at(k), m = new Map<number, number>();
    for (let j = 0; j < this.nc[i]; j++) m.set(this.car[(i * this.cmax + j) * 2], this.car[(i * this.cmax + j) * 2 + 1]);
    return m;
  }
  /* frame k's balls as views (the finale only: made afresh) */
  frameBalls(k: number): BallView[] {
    const i = this.at(k), out: BallView[] = [];
    for (let j = 0; j < this.nb[i]; j++) out.push(this.view(i * this.bmax + j));
    return out;
  }
  private view(s: number): BallView {
    const N = this.num, o = s * NF;
    const v: BallView = { id: N[o + ID], x: N[o + X], y: N[o + Y], vx: N[o + VX], vy: N[o + VY], flags: N[o + FLAGS], z: N[o + Z] };
    if (!Number.isNaN(N[o + SHIELD])) v.shield = N[o + SHIELD] === 1;
    if (!Number.isNaN(N[o + CN])) v.cannon = Number.isNaN(N[o + CIN]) ? { n: N[o + CN], aim: N[o + CAIM], chg: N[o + CCHG] } : { n: N[o + CN], aim: N[o + CAIM], chg: N[o + CCHG], in: N[o + CIN] };
    if (!Number.isNaN(N[o + FL])) v.fl = N[o + FL];
    if (!Number.isNaN(N[o + OILY])) v.oily = N[o + OILY];
    if (!Number.isNaN(N[o + GP])) v.gp = N[o + GP];
    if (!Number.isNaN(N[o + BST])) v.bst = N[o + BST] === 1;
    if (!Number.isNaN(N[o + R])) v.r = N[o + R];
    if (!Number.isNaN(N[o + VZ])) v.vz = N[o + VZ];
    if (!Number.isNaN(N[o + SHAPE])) v.shape = N[o + SHAPE];
    if (!Number.isNaN(N[o + A])) v.a = N[o + A];
    if (!Number.isNaN(N[o + SLOW])) v.slow = N[o + SLOW];
    if (!Number.isNaN(N[o + SLH])) v.slh = N[o + SLH];
    if (!Number.isNaN(N[o + HVY])) v.hvy = N[o + HVY];
    if (!Number.isNaN(N[o + HVO])) v.hvo = N[o + HVO];
    return v;
  }
}
