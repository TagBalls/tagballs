import { DT, KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, PHYS, PUCK_ID, isBigBall, isMarsId } from '../../shared/constants';
import { BF_ALIVE, BF_FROZEN, BF_STUN, type BallSnap } from '../../shared/protocol';
import { DOT_Q, DOT_QV, SLOT_DOT, type CtWorld } from '../../shared/simData/contraptions';
import type { Phys } from '../../shared/rules';
import { LIGHT_BIG_CONTACT, LIGHT_IMPULSE_AT_ONCE, LIGHT_WALL_CONTACT } from '../../shared/lightNetLive';

/* ahead: ticks a ball may roll on past its last update at most (it eases to a stop from knee, softAhead); behind: an update from ahead of the moment
   drawn is drawn back along its speed this far at most; blendMs: the spring's time (ms), as prediction's others;
   blendMax: a change this big (tiles) is drawn at once (a respawn, a portal); blendSpeed: most of a speed change
   (tiles/s) smoothed over */
/* lateQ, lateMax: the field is drawn as far behind the clock as this share of updates comes late, at most lateMax
   ticks (client.ts lightDelay) */
/* impulse: your ball's speed news over this (tiles/s; just past what blendSpeed smooths) is drawn at once, place and
   speed (shared/lightNetLive.ts LIGHT_IMPULSE_AT_ONCE) */
export const LIGHT = { ahead: 12, knee: 4, behind: 3, blendMs: 40, blendMax: 4, blendSpeed: 3, lateQ: 0.5, lateMax: 6, impulse: 3.2 };
const MOVE = KEY_UP | KEY_DOWN | KEY_LEFT | KEY_RIGHT;
/* Ticks rolled on for `n` ticks past an update: n up to LIGHT.knee, then slower and slower toward LIGHT.ahead, so a
   stalled feed (an update 100 ms or more late) settles everything gently instead of stopping it dead; never back more
   than LIGHT.behind. `scale` stretches it (the pit's balls, sent every few ticks). */
export function softAhead(n: number, scale = 1) {
  const k = LIGHT.knee * scale, a = LIGHT.ahead * scale;
  if (n <= k) return Math.max(-LIGHT.behind, n);
  return k + (a - k) * (1 - Math.exp(-(n - k) / (a - k)));
}

/* one update of a ball: its state, its tick, the keys it held */
interface Word {
  sb: BallSnap;
  tick: number;
  keys: number;
}
interface Track extends Word {
  /* the updates before the newest (oldest first), for a moment drawn between two of them (client.ts lightDelay) */
  hist: Word[];
  /* the correction still easing out: position (tiles) and speed (tiles per ms) */
  ex: number;
  ey: number;
  evx: number;
  evy: number;
}
/* a mars ball as your ball's roll-on meets it (LIGHT_BIG_CONTACT) */
interface Big { x: number; y: number; vx: number; vy: number }
/* a rolled-on state: x, y, vx, vy */
type Roll = [number, number, number, number];

export class LightNet {
  private tracks = new Map<number, Track>();
  phys!: Phys;
  gravity = false;
  /* the move keys ball `id` holds at server tick `t` */
  keysAt: (id: number, t: number) => number = () => 0;
  /* each update's news for balls already drawn (tiles: where it moves the drawn ball before easing), yours and
     everyone else's, for tests and the Network panel */
  corr = { self: [] as number[], others: [] as number[] };
  news: { id: number; at: number; d: number; dv: number }[] = [];
  you = 0;
  /* the map's solid tiles (x, y in tiles; null: none known), so a ball rolled on bounces off a plain wall instead of
     going into it (the room's own bounce, PHYS.wallRestitution); slopes, drawn walls and props wait for the server */
  solid: ((tx: number, ty: number) => boolean) | null = null;
  private out: Roll = [0, 0, 0, 0];

  clear() {
    this.tracks.clear();
  }

  /* A server update at `tick`; `at`: the tick drawn right now. Balls the server teleported start where it put them. */
  take(tick: number, balls: Map<number, BallSnap>, at: number, teleported: ReadonlySet<number>) {
    for (const id of this.tracks.keys()) if (!balls.has(id)) this.tracks.delete(id);
    for (const [id, sb] of balls) {
      const t = this.tracks.get(id);
      const keys = this.keysAt(id, tick);
      if (!t) {
        this.tracks.set(id, { sb, tick, keys, hist: [], ex: 0, ey: 0, evx: 0, evy: 0 });
        continue;
      }
      const was = (t.sb.flags & BF_ALIVE) !== 0, is = (sb.flags & BF_ALIVE) !== 0;
      /* (a jump its speed can't make, a portal trip however short: drawn there at once) */
      const jump = Math.hypot(sb.x - t.sb.x, sb.y - t.sb.y) - Math.max(Math.hypot(sb.vx, sb.vy), Math.hypot(t.sb.vx, t.sb.vy)) * Math.max(1, tick - t.tick) * DT > 0.8;
      if (!was || !is || teleported.has(id) || jump) {
        Object.assign(t, { sb, tick, keys, hist: [], ex: 0, ey: 0, evx: 0, evy: 0 });
        continue;
      }
      const [ox, oy, ovx, ovy] = this.roll(id, t, at);
      const dx = ox + t.ex, dy = oy + t.ey;
      t.hist.push({ sb: t.sb, tick: t.tick, keys: t.keys });
      while (t.hist.length > 12 || (t.hist.length > 1 && t.hist[1].tick < at - LIGHT.ahead)) t.hist.shift();
      t.sb = sb;
      t.tick = tick;
      t.keys = keys;
      const [nx, ny, nvx, nvy] = this.roll(id, t, at);
      const news = Math.hypot(ox - nx, oy - ny);
      const list = id === this.you ? this.corr.self : this.corr.others;
      if (!isBigBall(id) && list.length < 20000) list.push(news);
      t.ex = dx - nx;
      t.ey = dy - ny;
      /* the drawn speed carries on, then bends to the new path (a big change, like a hit, shows at once) */
      let vx = ovx + t.evx * 1000 - nvx, vy = ovy + t.evy * 1000 - nvy;
      const dv = Math.hypot(vx, vy);
      /* (each update's news for tests, scripts/light-net-test.ts: the tick drawn then, how far it moved where the ball
         would be drawn, and the speed change against what was drawn) */
      if (this.news.length < 50000) this.news.push({ id, at, d: Math.hypot(t.ex, t.ey), dv });
      if (dv > LIGHT.blendSpeed) (vx *= LIGHT.blendSpeed / dv), (vy *= LIGHT.blendSpeed / dv);
      t.evx = vx / 1000;
      t.evy = vy / 1000;
      if (Math.hypot(t.ex, t.ey) > LIGHT.blendMax) t.ex = t.ey = t.evx = t.evy = 0;
      /* (your ball, its speed changed by the room more than the spring smooths, a dash, a pad, a blast, a bump: drawn
         at once, as the hit it is; easing the ticks the roll-on missed kept it up to 39 px behind for ~100 ms:
         LIGHT_IMPULSE_AT_ONCE. Other balls ease as before.) */
      else if (LIGHT_IMPULSE_AT_ONCE && id === this.you && dv > LIGHT.impulse) t.ex = t.ey = t.evx = t.evy = 0;
    }
  }

  /* corrections ease out on a critically damped spring (client.ts frame): no jolt as they start, no overshoot */
  blend(dtMs: number) {
    const w = 1 / LIGHT.blendMs, e = Math.exp(-w * Math.min(dtMs, 1000)), dt = Math.min(dtMs, 1000);
    for (const t of this.tracks.values()) {
      if (!t.ex && !t.ey && !t.evx && !t.evy) continue;
      const cx = t.evx + w * t.ex, cy = t.evy + w * t.ey;
      t.evx = (t.evx - w * cx * dt) * e;
      t.evy = (t.evy - w * cy * dt) * e;
      t.ex = (t.ex + cx * dt) * e;
      t.ey = (t.ey + cy * dt) * e;
      if (Math.abs(t.ex) + Math.abs(t.ey) < 1e-5 && Math.abs(t.evx) + Math.abs(t.evy) < 1e-6) t.ex = t.ey = t.evx = t.evy = 0;
    }
  }

  /* Ball `id` at tick `at` (fractions too), its correction on top: [x, y, vx, vy], or null if there's no word of it.
     (The array is reused: copy what you keep.) */
  at(id: number, at: number): Roll | null {
    const t = this.tracks.get(id);
    if (!t) return null;
    const r = this.roll(id, t, at);
    r[0] += t.ex;
    r[1] += t.ey;
    r[2] += t.evx * 1000;
    r[3] += t.evy * 1000;
    return r;
  }
  /* ticks past its update that ball `id` is drawn at `at` (as rolled on: clamped), for its height and turn */
  ticksPast(id: number, at: number) {
    const t = this.tracks.get(id);
    return t ? softAhead(at - t.tick) : 0;
  }

  /* where a ball going from `from` to `to` along one axis (speed `v`) ends a step into the wall tile its leading edge
     reaches: up to the tile's edge less the radius (kept between the two), and the rest of the step back off it at the
     room's restitution, as the room's step goes */
  private bounce(from: number, to: number, v: number) {
    const r = this.phys.ballRadius, e = Math.floor(to + Math.sign(v) * r);
    const at = v > 0 ? e - r : e + 1 + r;
    const c = v > 0 ? Math.max(from, Math.min(to, at)) : Math.min(from, Math.max(to, at));
    return c + (c - to) * this.phys.wallRestitution;
  }
  /* whether a ball at x, y moving vx (or vy) touches a solid tile with its leading edge */
  private hits(x: number, y: number, vx: number, vy: number) {
    const r = this.phys.ballRadius, s = this.solid!;
    if (vx) {
      const ex = Math.floor(x + Math.sign(vx) * r);
      return s(ex, Math.floor(y - r * 0.7)) || s(ex, Math.floor(y + r * 0.7));
    }
    const ey = Math.floor(y + Math.sign(vy) * r);
    return s(Math.floor(x - r * 0.7), ey) || s(Math.floor(x + r * 0.7), ey);
  }

  /* The update rolled on to tick `at`: tick by tick as physics.ts applyInput moves a ball on plain floor (the keys'
     push under top speed, then the drag), the last part of a tick along the next tick's speed. A ball in a cannon,
     frozen or stunned, the puck and the egg just carry on at their speed; on a gravity map so does every ball. */
  /* Between two updates (a moment drawn a little behind the newest): along the curve through both with their speeds
     (Hermite), straight if it jumped; else rolled on from the one just before. */
  private roll(id: number, t: Track, at: number): Roll {
    const h = t.hist;
    if (at >= t.tick || !h.length || at < h[0].tick) return this.rollFrom(id, at < t.tick && h.length && at < h[0].tick ? h[0] : t, at);
    let i = h.length - 1;
    while (i > 0 && h[i].tick > at) i--;
    const a = h[i].sb, b = (h[i + 1] ?? t).sb, span = (h[i + 1] ?? t).tick - h[i].tick;
    const u = span > 0 ? (at - h[i].tick) / span : 1, o = this.out;
    if (Math.hypot(b.x - a.x, b.y - a.y) > LIGHT.blendMax || span > LIGHT.ahead * 2) return this.rollFrom(id, u < 1 ? h[i] : t, at);
    const T = span * DT, u2 = u * u, u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    o[0] = h00 * a.x + h10 * T * a.vx + h01 * b.x + h11 * T * b.vx;
    o[1] = h00 * a.y + h10 * T * a.vy + h01 * b.y + h11 * T * b.vy;
    o[2] = a.vx + (b.vx - a.vx) * u;
    o[3] = a.vy + (b.vy - a.vy) * u;
    return o;
  }

  /* the mars balls within reach of a ball at x, y rolled on n ticks from tick `t0`, each where its last word rolls it
     on to t0 (LIGHT_BIG_CONTACT): copies, which the roll-on moves and pushes */
  private bigsNear(x: number, y: number, n: number, t0: number): Big[] | null {
    let out: Big[] | null = null;
    const reach = this.phys.ballRadius + PHYS.puckRadius + (this.phys.maxSpeed * 2 + 2) * Math.max(1, n) * DT;
    for (const [bid, b] of this.tracks) {
      if (!isMarsId(bid) || !(b.sb.flags & BF_ALIVE)) continue;
      const m = softAhead(t0 - b.tick), bx = b.sb.x + b.sb.vx * m * DT, by = b.sb.y + b.sb.vy * m * DT;
      if (Math.hypot(bx - x, by - y) > reach + Math.hypot(b.sb.vx, b.sb.vy) * Math.max(1, n) * DT) continue;
      (out ??= []).push({ x: bx, y: by, vx: b.sb.vx, vy: b.sb.vy });
    }
    return out;
  }
  /* your ball at x, y (speed vx, vy) against those mars balls, moved on by `dt` first: overlapping one, the two part
     to touching (by their weights), and closing, they take the hit as the room's balls do (the two weights; Box2D's
     bounce, the larger of the two). Null: no contact. */
  private bigContact(bigs: Big[], dt: number, x: number, y: number, vx: number, vy: number): Roll | null {
    const r = this.phys.ballRadius + PHYS.puckRadius;
    const m1 = this.phys.ballRadius ** 2, m2 = PHYS.puckRadius ** 2 * PHYS.puckDensity, e = Math.max(PHYS.ballRestitution, PHYS.puckRestitution);
    let hit = false;
    for (const b of bigs) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      const dx = x - b.x, dy = y - b.y, d = Math.hypot(dx, dy);
      if (d >= r || d < 1e-6) continue;
      const nx = dx / d, ny = dy / d, over = r - d;
      x += nx * over * (m2 / (m1 + m2));
      y += ny * over * (m2 / (m1 + m2));
      b.x -= nx * over * (m1 / (m1 + m2));
      b.y -= ny * over * (m1 / (m1 + m2));
      const vn = (vx - b.vx) * nx + (vy - b.vy) * ny;
      if (vn < 0) {
        const j = ((1 + e) * vn) / (1 / m1 + 1 / m2);
        vx -= (j / m1) * nx;
        vy -= (j / m1) * ny;
        b.vx += (j / m2) * nx;
        b.vy += (j / m2) * ny;
      }
      hit = true;
    }
    return hit ? [x, y, vx, vy] : null;
  }

  private rollFrom(id: number, t: Word, at: number): Roll {
    const sb = t.sb, P = this.phys, o = this.out;
    let x = sb.x, y = sb.y, vx = sb.vx, vy = sb.vy;
    const n = softAhead(at - t.tick);
    const player = id !== PUCK_ID && id < 250 && !sb.can;
    if (n <= 0 || this.gravity || !player) {
      o[0] = x + vx * n * DT;
      o[1] = y + vy * n * DT;
      o[2] = vx;
      o[3] = vy;
      return o;
    }
    const still = (sb.flags & (BF_FROZEN | BF_STUN)) !== 0;
    const f = 1 / (1 + DT * P.damping), step = P.accel * DT, max = P.maxSpeed;
    const whole = Math.floor(n), frac = n - whole;
    /* (LIGHT_BIG_CONTACT: the mars balls your ball may meet on the way) */
    const bigs = LIGHT_BIG_CONTACT && id === this.you ? this.bigsNear(x, y, n, t.tick) : null;
    for (let k = 1; k <= whole + (frac > 0 ? 1 : 0); k++) {
      /* (the k-th tick's step runs the input the server runs at that tick) */
      const keys = still ? 0 : (id === this.you ? this.keysAt(id, t.tick + k) : t.keys) & MOVE;
      const dx = (keys & KEY_RIGHT ? 1 : 0) - (keys & KEY_LEFT ? 1 : 0), dy = (keys & KEY_DOWN ? 1 : 0) - (keys & KEY_UP ? 1 : 0);
      if (dx && vx * dx < max) vx += dx * step;
      if (dy && vy * dy < max) vy += dy * step;
      vx *= f;
      vy *= f;
      const part = k > whole ? frac : 1;
      /* (a plain wall tile: stop at it and bounce, per axis) */
      const nx = x + vx * DT * part, ny = y + vy * DT * part;
      if (this.solid && !(sb.layer! & 7)) {
        /* (LIGHT_WALL_CONTACT, your ball: up to the wall first and the rest of the step back off it, as the room's ball
           goes; stopping where it was left it a step short, up to 4 px off the room's path until the next update. Other
           balls keep the old way: their keys are guesses, and the audit drew them rolling the wrong way more with it) */
        if (this.hits(nx, y, vx, 0)) {
          if (LIGHT_WALL_CONTACT && id === this.you) x = this.bounce(x, nx, vx);
          vx = -vx * P.wallRestitution;
        } else x = nx;
        if (this.hits(x, ny, 0, vy)) {
          if (LIGHT_WALL_CONTACT && id === this.you) y = this.bounce(y, ny, vy);
          vy = -vy * P.wallRestitution;
        } else y = ny;
      } else {
        x = nx;
        y = ny;
      }
      if (bigs) {
        const c = this.bigContact(bigs, DT * part, x, y, vx, vy);
        if (c) [x, y, vx, vy] = c;
      }
    }
    o[0] = x;
    o[1] = y;
    o[2] = vx;
    o[3] = vy;
    return o;
  }
}

/* The ball pit's balls (contraptions.ts ctSyncBodies dots) in Light: each from its last word (moving ones come every
   few ticks, staggered) rolled on by its speed and drag to the tick drawn, each new word's difference eased out.
   Flat arrays, no physics. */
export class LightDots {
  private cw: CtWorld | null = null;
  /* slot index of each dot, its drag */
  private slots: number[] = [];
  private damp = new Float32Array(0);
  /* the state each dot was drawn from: x, y, vx, vy and its tick */
  private base = new Float64Array(0);
  private err = new Float32Array(0);
  private out = new Float32Array(0);
  private seen: (number[] | undefined)[] = [];
  corr: number[] = [];

  setWorld(cw: CtWorld | null) {
    this.cw = cw;
    this.slots = [];
    if (cw) cw.slots.forEach((s, j) => s.t === SLOT_DOT && s.b && this.slots.push(j));
    const n = this.slots.length;
    this.damp = new Float32Array(n);
    this.slots.forEach((j, i) => (this.damp[i] = cw!.slots[j].b!.getLinearDamping()));
    this.base = new Float64Array(n * 5).fill(NaN);
    this.err = new Float32Array(n * 2);
    this.out = new Float32Array(n * 2);
    this.seen = [];
  }
  get count() {
    return this.slots.length;
  }
  /* where dot i would be at tick `at` from its base, by the drag's sum: each tick v /= 1 + DT·d, then x += v·DT */
  private pos(i: number, at: number, into: { [k: number]: number }, o: number) {
    const b = this.base, k = i * 5;
    const n = softAhead(at - b[k + 4], 2);
    const r = 1 / (1 + DT * this.damp[i]);
    /* (sum over n ticks of r^k: r (1 - r^n) / (1 - r); n ticks of plain speed when there's no drag or going back) */
    const s = n <= 0 || r >= 1 ? n : (r * (1 - Math.pow(r, n))) / (1 - r);
    into[o] = b[k] + b[k + 2] * DT * s;
    into[o + 1] = b[k + 1] + b[k + 3] * DT * s;
  }
  /* after a snapshot's props block was taken (contraptions.ts ctTakeBlock): dots with a new word start from it */
  take(at: number) {
    const cw = this.cw;
    if (!cw) return;
    const tmp = [0, 0];
    for (let i = 0; i < this.slots.length; i++) {
      const j = this.slots[i], v = cw.heard[j];
      if (!v || v === this.seen[i]) continue;
      this.seen[i] = v;
      const s = cw.slots[j], ox = s.o![0], oy = s.o![1], k = i * 5;
      const had = this.base[k] === this.base[k];
      if (had) this.pos(i, at, tmp, 0);
      const dx = had ? tmp[0] + this.err[i * 2] : 0, dy = had ? tmp[1] + this.err[i * 2 + 1] : 0;
      this.base[k] = ox + v[0] / DOT_Q;
      this.base[k + 1] = oy + v[1] / DOT_Q;
      this.base[k + 2] = v[2] / DOT_QV;
      this.base[k + 3] = v[3] / DOT_QV;
      this.base[k + 4] = cw.heardAt?.[j] ?? at;
      if (!had) continue;
      this.pos(i, at, tmp, 0);
      const ex = dx - tmp[0], ey = dy - tmp[1], d = Math.hypot(ex, ey);
      if (this.corr.length < 200000) this.corr.push(Math.hypot(dx - this.err[i * 2] - tmp[0], dy - this.err[i * 2 + 1] - tmp[1]));
      this.err[i * 2] = d > LIGHT.blendMax ? 0 : ex;
      this.err[i * 2 + 1] = d > LIGHT.blendMax ? 0 : ey;
    }
  }
  blend(dtMs: number) {
    if (!this.slots.length) return;
    const k = Math.exp(-Math.min(dtMs, 1000) / LIGHT.blendMs), e = this.err;
    for (let i = 0; i < e.length; i++) e[i] = Math.abs(e[i] * k) < 1e-5 ? 0 : e[i] * k;
  }
  /* where to draw each dot at tick `at`: x, y pairs in slot order (as dotPredict.ts DotTrack.view) */
  view(at: number): Float32Array | undefined {
    if (!this.slots.length) return undefined;
    const cw = this.cw!, out = this.out;
    for (let i = 0; i < this.slots.length; i++) {
      if (this.base[i * 5] !== this.base[i * 5]) {
        /* not heard yet: where the map put it */
        const p = cw.slots[this.slots[i]].b!.getPosition();
        out[i * 2] = p.x;
        out[i * 2 + 1] = p.y;
        continue;
      }
      this.pos(i, at, out, i * 2);
      out[i * 2] += this.err[i * 2];
      out[i * 2 + 1] += this.err[i * 2 + 1];
    }
    return out;
  }
}
