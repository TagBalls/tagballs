import { PHYS } from '../../shared/constants';
import { BF_ALIVE, BF_BLUE_FLAG, BF_NEUTRAL_FLAG, BF_RED_FLAG } from '../../shared/protocol';
import { GC_FX } from '../../shared/clientPerfLive';

/* Callouts a minute of play on bot games (scripts/bench/split-gaps.ts, 24 games 4 on 4 at Expert, the ladder maps, about
   74 minutes, 55 of them with a flag carried), by near / gap: 1.0 / 2.0 0.11 (no double), 1.05 / 2.1 0.26 (no double),
   1.1 / 2.2 0.43 (1 double), 1.2 / 2.4 0.62 (2 doubles); no triple in any. */
const SPLIT = {
  gap: 2.1,
  /* tiles, center to center, where the carrier draws level with a single enemy: touching (0.95) plus 0.1, a gap of a
     tenth of a tile (0.105 ball widths) between them; half the widest pair. Was 1.2. Rates on bot games above SPLIT. */
  near: 1.05,
  /* tiles, center to center: clear of an enemy it split */
  clear: 1.5,
  /* ms: a carrier still within `clear` of the enemy this long after drawing level hasn't got past it */
  clearMs: 1000,
  /* tiles a second: the ball's own speed while it crosses, at least (top speed is 6.25) */
  minSpeed: 2,
  /* tiles: a longer step in one frame is a respawn or a portal, not a split */
  maxStep: 1.5,
  /* ms: a frame later than this after the last (a hidden tab) starts over */
  maxGapMs: 250,
  /* ms: the next split within this of the last one by the same carrier joins its run (and its callout) */
  chainMs: 2000,
  /* ms: a pass of one enemy pairs with a pass of another on the other side of the carrier's path this close in time */
  pairMs: 400,
  /* the most a run counts */
  maxChain: 3,
};

/* the callout for a run of n */
const SPLIT_TEXT = ['', 'SPLIT', 'DOUBLE SPLIT', 'TRIPLE SPLIT'];
export const splitText = (n: number) => SPLIT_TEXT[Math.min(Math.max(n, 1), SPLIT.maxChain)];

const FLAG_BITS = BF_RED_FLAG | BF_BLUE_FLAG | BF_NEUTRAL_FLAG;
/* two balls this far apart in height don't touch (two radii) */
const TOUCH_Z = PHYS.ballRadius * 2;

interface SplitBall {
  id: number;
  x: number;
  y: number;
  flags: number;
  /* height off the floor (ramps) */
  z?: number;
  /* its floor on a map with layers (missing: the ground) */
  fl?: number;
  /* in a cannon */
  cannon?: unknown;
  /* a carrier's grab shield: nobody can tag it */
  shield?: boolean;
}
interface SplitWorld {
  now: number;
  /* the game is live (playing or overtime) */
  live: boolean;
  balls: readonly SplitBall[];
  /* flag index → carrier id (with the flag bits on the balls, either says a ball carries) */
  carriers?: ReadonlyMap<number, number>;
  teamOf: (id: number) => number;
  /* everyone for themselves: every other ball is an enemy */
  ffa?: boolean;
}
interface SplitEvent {
  /* the carrier that split them */
  id: number;
  /* enemies split in this run, 1 to SPLIT.maxChain */
  n: number;
  /* when this run began (one callout group per run) */
  chain: number;
}

interface Run {
  start: number;
  last: number;
  /* enemies split and clear of */
  counted: Set<number>;
  /* pairs split this run ("a:b", lower id first), the ones not yet clear of (ids two by two), the ones clear of */
  pairs: Set<string>;
  open: number[];
  done: number;
  /* enemies drawn level with, not yet clear of: id → when */
  pending: Map<number, number>;
  /* the count last called */
  shown: number;
}

type P = { x: number; y: number; z: number; fl: number; ok: boolean; carry: boolean };
/* (GC_FX) what a frame with no callout returns */
const NONE: SplitEvent[] = [];

export class SplitMoves {
  private prev = new Map<number, P>();
  private prevNow = -1;
  private runs = new Map<number, Run>();
  /* (GC_FX) kept from frame to frame: the map the frame before last used (its entries reused), the sets and lists */
  private spare = new Map<number, P>();
  private pool: P[] = [];
  private carriedK = new Set<number>();
  private shieldedK = new Set<number>();
  /* passes of one enemy not yet paired, by carrier: enemy, side of the path (-1 or 1), when */
  private lone = new Map<number, { e: number; side: number; at: number }[]>();
  private passK: number[] = [];
  private threadK: number[] = [];
  private nearK: number[] = [];
  private outK: SplitEvent[] = [];
  private curIds: number[] = [];

  /* one frame; returns the callouts made this frame (most frames none) */
  update(w: SplitWorld): SplitEvent[] {
    const out: SplitEvent[] = GC_FX ? this.outK : [];
    if (GC_FX) out.length = 0;
    const dtMs = this.prevNow < 0 ? Infinity : w.now - this.prevNow;
    const fresh = w.live && dtMs > 0 && dtMs <= SPLIT.maxGapMs;
    this.prevNow = w.now;
    const prev = this.prev;
    const carried = GC_FX ? this.carriedK : new Set<number>();
    if (GC_FX) carried.clear();
    if (w.carriers) for (const id of w.carriers.values()) carried.add(id);
    let cur: Map<number, P>;
    if (GC_FX) {
      /* (the frame before last's map, its entries back in the pool: nothing holds them now; the same order of entries) */
      cur = this.spare;
      for (const q of cur.values()) this.pool.push(q);
      cur.clear();
      this.curIds.length = 0;
      this.spare = prev;
      for (const b of w.balls) {
        if (!(b.flags & BF_ALIVE)) continue;
        const q = this.pool.pop() ?? { x: 0, y: 0, z: 0, fl: 0, ok: false, carry: false };
        q.x = b.x;
        q.y = b.y;
        q.z = b.z ?? 0;
        q.fl = b.fl ?? 0;
        q.ok = !b.cannon;
        q.carry = !!(b.flags & FLAG_BITS) || carried.has(b.id);
        if (!cur.has(b.id)) this.curIds.push(b.id);
        cur.set(b.id, q);
      }
    } else {
      cur = new Map<number, P>();
      for (const b of w.balls) {
        if (!(b.flags & BF_ALIVE)) continue;
        cur.set(b.id, { x: b.x, y: b.y, z: b.z ?? 0, fl: b.fl ?? 0, ok: !b.cannon, carry: !!(b.flags & FLAG_BITS) || carried.has(b.id) });
      }
    }
    const shielded = GC_FX ? this.shieldedK : new Set<number>();
    if (GC_FX) shielded.clear();
    for (const b of w.balls) if (b.shield) shielded.add(b.id);
    this.prev = cur;
    if (!w.live) {
      this.runs.clear();
      this.lone.clear();
      return GC_FX ? NONE : out;
    }
    const enemies = (a: number, b: number) => {
      if (w.ffa) return true;
      const ta = w.teamOf(a), tb = w.teamOf(b);
      /* (team 0 in a team game: a neutral map ball, which tags nobody) */
      return ta !== tb && ta !== 0 && tb !== 0;
    };
    /* could this enemy tag that carrier now: alive (in cur), out of a cannon, on its floor, at its height */
    const canTag = (c: P, e: P | undefined) => !!e && e.ok && e.fl === c.fl && Math.abs(e.z - c.z) < TOUCH_Z;

    /* runs of carriers popped or gone end with nothing more; a carrier alive without the flag now (a cap) is clear of
       everyone it drew level with */
    for (const [id, r] of this.runs) {
      const c = cur.get(id);
      if (!c) this.runs.delete(id);
      else if (!c.carry) {
        for (const e of r.pending.keys()) r.counted.add(e);
        r.pending.clear();
        this.call(id, r, out);
        this.runs.delete(id);
      }
    }
    for (const id of this.lone.keys()) if (!cur.get(id)?.carry) this.lone.delete(id);

    if (fresh && cur.size >= 2) {
      const minStep = (SPLIT.minSpeed * dtMs) / 1000;
      const gap2 = SPLIT.gap * SPLIT.gap;
      /* (GC_FX: the map's keys in its own order from a kept list, not its entries: a new pair a ball a frame) */
      const ids = this.curIds, nIds = GC_FX ? ids.length : 0;
      const each = GC_FX ? null : [...cur];
      for (let ci = 0; ci < (GC_FX ? nIds : each!.length); ci++) {
        const id = GC_FX ? ids[ci] : each![ci][0], p1 = GC_FX ? cur.get(id)! : each![ci][1];
        if (!p1.carry || !p1.ok || shielded.has(id)) continue;
        const p0 = prev.get(id);
        if (!p0 || !p0.carry) continue;
        const mx = p1.x - p0.x, my = p1.y - p0.y, step = Math.hypot(mx, my);
        if (step < minStep || step > SPLIT.maxStep) continue;
        const dx = mx / step, dy = my / step;
        /* this frame's passes (enemy, side two by two) and threaded pairs (two ids each) */
        const passes: number[] = GC_FX ? this.passK : [];
        const threads: number[] = GC_FX ? this.threadK : [];
        /* the enemies near enough to matter this frame (within the widest gap of the carrier) */
        const near: number[] = GC_FX ? this.nearK : [];
        if (GC_FX) { passes.length = 0; threads.length = 0; near.length = 0; }
        for (let cj = 0; cj < (GC_FX ? nIds : each!.length); cj++) {
          const eid = GC_FX ? ids[cj] : each![cj][0], e1 = GC_FX ? cur.get(eid)! : each![cj][1];
          if (eid === id || !enemies(id, eid)) continue;
          const e0 = prev.get(eid);
          if (!canTag(p1, e1) || !canTag(p0, e0)) continue;
          if (Math.abs(e1.x - p1.x) > SPLIT.gap || Math.abs(e1.y - p1.y) > SPLIT.gap) continue;
          near.push(eid);
          /* passing it: ahead along the carrier's way last frame, level or behind now */
          const a0 = (e0!.x - p0.x) * dx + (e0!.y - p0.y) * dy;
          const a1 = (e1.x - p1.x) * dx + (e1.y - p1.y) * dy;
          if (!(a0 > 0 && a1 <= 0)) continue;
          /* the carrier did at least half of the closing (an enemy rushing past a slow carrier doesn't count) */
          if (step < a0 - a1 - step) continue;
          /* how far to the side where they drew level */
          const f = a0 / (a0 - a1);
          const rx = e0!.x - p0.x + (e1.x - p1.x - (e0!.x - p0.x)) * f, ry = e0!.y - p0.y + (e1.y - p1.y - (e0!.y - p0.y)) * f;
          const lat = rx * -dy + ry * dx;
          if (Math.abs(lat) <= SPLIT.near) passes.push(eid, lat < 0 ? -1 : 1);
        }
        /* threading between two of them */
        for (let i = 0; i < near.length; i++) {
          const aid = near[i], a0 = prev.get(aid)!, a1 = cur.get(aid)!;
          for (let j = i + 1; j < near.length; j++) {
            const bid = near[j], b0 = prev.get(bid)!, b1 = cur.get(bid)!;
            const ex1 = b1.x - a1.x, ey1 = b1.y - a1.y;
            const ex0 = b0.x - a0.x, ey0 = b0.y - a0.y;
            if (ex1 * ex1 + ey1 * ey1 > gap2 || ex0 * ex0 + ey0 * ey0 > gap2) continue;
            /* which side of the line A to B the carrier is on, last frame and now: a change is a crossing */
            const s0 = ex0 * (p0.y - a0.y) - ey0 * (p0.x - a0.x);
            const s1 = ex1 * (p1.y - a1.y) - ey1 * (p1.x - a1.x);
            /* (landing exactly on the line counts now; leaving it next frame doesn't count again) */
            if (!((s0 < 0 && s1 >= 0) || (s0 > 0 && s1 <= 0))) continue;
            /* and between them: where it crossed, along A to B (interpolated to the crossing), strictly inside */
            const f = s0 / (s0 - s1);
            const ax = a0.x + (a1.x - a0.x) * f, ay = a0.y + (a1.y - a0.y) * f;
            const ex = ex0 + (ex1 - ex0) * f, ey = ey0 + (ey1 - ey0) * f;
            const px = p0.x + mx * f, py = p0.y + my * f;
            const u = ((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey);
            if (u <= 0 || u >= 1) continue;
            /* the carrier did the moving: its own step across the line is most of the crossing (two enemies sliding
               over a slow carrier don't count) */
            const len = Math.hypot(ex1, ey1) || 1;
            const across = Math.abs((mx * -ey1 + my * ex1) / len);
            const mid0x = (a0.x + b0.x) / 2, mid0y = (a0.y + b0.y) / 2, mid1x = (a1.x + b1.x) / 2, mid1y = (a1.y + b1.y) / 2;
            const pairAcross = Math.abs(((mid1x - mid0x) * -ey1 + (mid1y - mid0y) * ex1) / len);
            if (across < pairAcross) continue;
            threads.push(aid, bid);
          }
        }
        for (let k = 0; k < threads.length; k += 2) this.pair(id, threads[k], w.now, threads[k + 1], w.now, w.now);
        if (!passes.length) continue;
        /* a pass pairs with the latest pass of another enemy on the other side within SPLIT.pairMs */
        let lone = this.lone.get(id);
        if (!lone) this.lone.set(id, (lone = []));
        for (let k = lone.length - 1; k >= 0; k--) if (w.now - lone[k].at > SPLIT.pairMs) lone.splice(k, 1);
        for (let k = 0; k < passes.length; k += 2) {
          const e = passes[k], side = passes[k + 1];
          let m: { e: number; side: number; at: number } | undefined;
          for (const q of lone) if (q.e !== e && q.side !== side && (!m || q.at >= m.at)) m = q;
          if (m) this.pair(id, m.e, m.at, e, w.now, w.now);
          lone.push({ e, side, at: w.now });
        }
      }
    }

    /* clear of the enemies drawn level with: counted; still beside one too long: not */
    for (const [id, r] of this.runs) {
      const c = cur.get(id)!;
      for (const [e, at] of r.pending) {
        const q = cur.get(e);
        /* (popped or gone since: it can't catch the carrier now) */
        if (!canTag(c, q) || Math.hypot(q!.x - c.x, q!.y - c.y) > SPLIT.clear) {
          r.pending.delete(e);
          r.counted.add(e);
        } else if (w.now - at > SPLIT.clearMs) r.pending.delete(e);
      }
      this.call(id, r, out);
      if (!r.pending.size && w.now - r.last > SPLIT.chainMs) this.runs.delete(id);
    }
    /* (GC_FX: a frame's callouts in a list of their own, the rare frame that has any) */
    return GC_FX ? (out.length ? out.slice() : NONE) : out;
  }

  /* carrier `id` split enemies a (drawn level at atA) and b (at atB): the pair joins its run, or starts one */
  private pair(id: number, a: number, atA: number, b: number, atB: number, now: number) {
    let r = this.runs.get(id);
    if (!r || now - r.last > SPLIT.chainMs) {
      r = { start: now, last: now, counted: new Set(), pending: new Map(), pairs: new Set(), open: [], done: 0, shown: 0 };
      this.runs.set(id, r);
    }
    r.last = now;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (r.pairs.has(key)) return;
    r.pairs.add(key);
    r.open.push(a, b);
    if (!r.counted.has(a) && !r.pending.has(a)) r.pending.set(a, atA);
    if (!r.counted.has(b) && !r.pending.has(b)) r.pending.set(b, atB);
  }

  /* a callout when nobody is left pending and the count went up */
  private call(id: number, r: Run, out: SplitEvent[]) {
    /* pairs clear of both: done; a pair with one not got past (neither pending nor clear): dropped */
    const lost = (e: number) => !r.counted.has(e) && !r.pending.has(e);
    for (let k = r.open.length - 2; k >= 0; k -= 2) {
      const a = r.open[k], b = r.open[k + 1];
      if (r.counted.has(a) && r.counted.has(b)) { r.done++; r.open.splice(k, 2); }
      else if (lost(a) || lost(b)) r.open.splice(k, 2);
    }
    if (r.pending.size) return;
    const n = Math.min(r.done, SPLIT.maxChain);
    if (n <= r.shown) return;
    r.shown = n;
    out.push({ id, n, chain: r.start });
  }
}
