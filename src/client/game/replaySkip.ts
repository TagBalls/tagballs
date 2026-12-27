import type { BodyLike as Body, PageWorldLike as World } from '../../shared/simData/bodyLike';
import type { BallSnap } from '../../shared/protocol';
import { BF_ALIVE, BK_SHIELD } from '../../shared/protocol';
import { DT } from '../../shared/constants';
import { HIST_POOL } from '../../shared/clientPerfLive';
import { SLOT_BODY, SLOT_BRIDGE, SLOT_DOT, SLOT_FREE, SLOT_GLASS, SLOT_HINGE, SLOT_SHOT, SLOT_SLIDE, ctDotOwn, ctReadBlock, ctSlotStates, ctWorldOf, type CtWorld } from '../../shared/simData/contraptions';

interface Ball { body: Body; air: { z: number; vz: number }; alive: boolean; flags: number; shield: boolean; keys: number }
interface Rec { v: Float64Array; n: number; props: (number[] | null)[] | null }
interface SkipSnap { ack: number; tick: number; balls: Map<number, BallSnap>; props?: Uint8Array }

/* a ball's record: id, x, y, vx, vy, z, vz, angle, spin, flags, shield, alive, active, the keys it was stepped with */
const NF = 14;
/* input seqs kept (two seconds of 60 Hz ticks; the oldest snapshot still reconciled is well within that) */
const KEEP = 160;
/* how far the server's numbers may be from prediction's and still count as the same state (tiles, tiles a second):
   Box2D's float32 round-trips the wire exactly; planck's float64 loses a few parts in ten million */
const EPS_P = 1e-4;
const EPS_V = 1e-3;
/* a prop's record: its speeds go on the wire in 256ths (contraptions.ts q16), so a prop reset from a record runs on
   with a speed up to a 512th off the server's and its place drifts by that: within a keyframe (30 ticks) under a
   2000th of a tile. A record within these of prediction's numbers is the same prop (no snap of a hundredth of a
   pixel); a bridge's planks and a dot's numbers are the wire's own integers, allowed one unit */
const PROP_P = 2e-3;
const PROP_V = 1 / 128;
/* a full reconcile at least this often (snapshots), whatever matches: a bound on anything the match doesn't see.
   (Every 4 s. At 24, on the Chromebook profile, this cadence made half of all full reconciles and most of the replayed
   steps: an 8-step replay, 8 ms of one frame at 10x, every 0.4 s; scripts/bench/snap-profile.mjs.) */
const MAX_RUN = 240;
/* the props' numbers are read every step only while that pays: after this many full reconciles in a row for a ball
   that differed (the pit: every bump with a pit ball), they're left out until a snapshot's balls match again */
const PROPS_IDLE = 8;
/* the snapshot fields set against the stepped state (or that the stepping covers: keys show in the speed); every other
   field (a power's ticks left, a cannon, a lock, oil) must be what the last full reconcile had, else the replay is
   needed to apply the change */
const MOTION = new Set(['id', 'x', 'y', 'vx', 'vy', 'z', 'vz', 'a', 'w', 'keys', 'xk', 'flags']);

const angleDiff = (a: number, b: number) => {
  let d = a - b;
  d -= Math.PI * 2 * Math.round(d / (Math.PI * 2));
  return d;
};
const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;
/* one prop record (slot j, its decoded values) against prediction's numbers for that slot at tick t */
/* abs: a wire-3 record (the body's own state) against the slot's numbers as slotState makes them */
function propMatch(cw: CtWorld, j: number, v: number[], abs: boolean, states: (number[] | null)[], dots: Map<number, number>, t: number): boolean {
  const s = cw.slots[j];
  if (!s) return false;
  if (abs && (s.t === SLOT_HINGE || s.t === SLOT_SLIDE || s.t === SLOT_FREE || s.t === SLOT_BRIDGE)) {
    const m = states[j];
    if (!m) return false;
    const lv = cw.list[s.li];
    /* (a bridge: prediction's plank angles and spins against the record's, in each plank's six) */
    if (s.t === SLOT_BRIDGE) return m.length * 3 === v.length && m.every((x, i) => near(x, v[(i >> 1) * 6 + (i & 1 ? 5 : 2)], i & 1 ? 1 / 8 : 2 / 8192));
    if (s.t === SLOT_HINGE) return Math.abs(angleDiff(v[2], lv.ha + m[0])) <= PROP_P && near(v[5], m[1], PROP_V);
    if (s.t === SLOT_SLIDE) return near((v[0] - lv.hx) * lv.ux! + (v[1] - lv.hy) * lv.uy!, m[0], PROP_P) && near(v[3] * lv.ux! + v[4] * lv.uy!, m[1], PROP_V);
    return near(v[0], m[0], PROP_P) && near(v[1], m[1], PROP_P) && Math.abs(angleDiff(v[2], lv.ha + m[2])) <= PROP_P && near(v[3], m[3], PROP_V) && near(v[4], m[4], PROP_V) && near(v[5], m[5], PROP_V) && (m[6] ?? 0) === (v[6] ?? 0);
  }
  if (s.t === SLOT_DOT) {
    const d = dots.get(j);
    const own = d === undefined ? null : ctDotOwn(cw, d, t);
    return !!own && own.length === v.length && own.every((x, i) => near(x, v[i], 1));
  }
  const m = states[j];
  if (!m) return false;
  switch (s.t) {
    case SLOT_HINGE: case SLOT_SLIDE: return near(m[0], v[0], PROP_P) && near(m[1], v[1], PROP_V);
    case SLOT_FREE: case SLOT_BODY:
      return near(m[0], v[0], PROP_P) && near(m[1], v[1], PROP_P) && near(m[2], v[2], PROP_P) && near(m[3], v[3], PROP_V) && near(m[4], v[4], PROP_V) && near(m[5], v[5], PROP_V) && (s.t === SLOT_BODY || (m[6] ?? 0) === (v[6] ?? 0));
    case SLOT_GLASS: return m[0] === (v[0] === 0 ? 0 : v[0] === -1 ? 65535 : v[0] - t);
    case SLOT_BRIDGE: return m.length === v.length && m.every((x, i) => near(x, v[i], i & 1 ? 1 / 8 : 2 / 8192));
    case SLOT_SHOT: return m[0] === v[0] && (!v[0] || (m[1] === v[1] && near(m[2], v[2], PROP_P) && near(m[3], v[3], PROP_P) && near(m[4], v[4], PROP_V) && near(m[5], v[5], PROP_V)));
    default: return m.length === v.length && m.every((x, i) => x === v[i]);
  }
}
/* slot -> which dot it is (ctResetToHeard counts them the same way) */
function dotIndex(cw: CtWorld) {
  const m = new Map<number, number>();
  let k = 0;
  cw.slots.forEach((s, j) => {
    if (s.t === SLOT_DOT) m.set(j, k++);
  });
  return m;
}

/* (replayFarLive.ts) a speed difference k ticks on, as plain motion carries it: [how far it has moved the ball (tiles per
   tile/s), what's left of it] (damped a tick at a time as a ball's speed is, PHYS.damping 0.5) */
const FAR_DAMP = 1 / (1 + DT * 0.5);
/* the most a far ball's place (tiles) and speed (tiles/s) may differ at the snapshot to be moved, not replayed */
const FAR_MOST = { p: 0.01, v: 0.1 };
const farC: [number, number] = [0, 1];
export function farCarry(k: number): [number, number] {
  let dp = 0, dv = 1;
  for (let i = 0; i < k; i++) { dv *= FAR_DAMP; dp += dv * DT; }
  farC[0] = dp;
  farC[1] = dv;
  return farC;
}
export class ReplaySkip {
  /* full: reconciles with a rewind and replay; skipped: without; stepsSaved: replay steps not run; why: full ones by
     reason (balls: a ball came or went; pos/vel/air/angle/spin/alive/flags/shield/field: that differed; props: a prop
     record differed or wasn't kept; keys: a replay would guess another ball's keys differently; nohist: no stepped
     state for a seq; first: no full reconcile yet;
     cadence: MAX_RUN; and client.ts's own: netcode, ahead, back, blocks, state, mode, guess, paused) */
  readonly stats = { full: 0, skipped: 0, stepsSaved: 0, why: {} as Record<string, number>, farKeys: 0, far: 0, farSteps: 0 };
  private hist = new Map<number, Rec>();
  /* (shared/clientPerfLive.ts HIST_POOL) records dropped past KEEP, kept for the next seqs' records */
  private free: Rec[] = [];
  /* the last fully reconciled snapshot's balls (their fields outside the motion) */
  private last: Map<number, BallSnap> | null = null;
  private run = 0;
  /* the props' numbers are being kept each step; ballMiss: full reconciles in a row for a ball that differed */
  private props = true;
  private ballMiss = 0;
  private dots: Map<number, number> | null = null;
  private dotsOf: CtWorld | null = null;

  reset() {
    this.hist.clear();
    this.last = null;
    this.run = 0;
    this.props = true;
    this.ballMiss = 0;
    this.dots = null;
  }

  /* the world's state after the step for input seq (tick: its label, for the props; guessed: the keys the other balls
     were stepped with where they were guessed, client.ts guessOthers) */
  record(seq: number, balls: Map<number, Ball>, world: World | null, tick: number, guessed: ReadonlyMap<number, number> | null) {
    const n = balls.size;
    let rec = this.hist.get(seq);
    if (!rec || rec.v.length < n * NF) {
      const f = HIST_POOL ? this.free.pop() : undefined;
      rec = f && f.v.length >= n * NF ? f : { v: new Float64Array(Math.max(n, 8) * NF), n: 0, props: null };
    }
    const v = rec.v;
    let i = 0;
    for (const [id, b] of balls) {
      const o = i++ * NF;
      const p = b.body.getPosition(), lv = b.body.getLinearVelocity();
      v[o] = id;
      v[o + 1] = p.x;
      v[o + 2] = p.y;
      v[o + 3] = lv.x;
      v[o + 4] = lv.y;
      v[o + 5] = b.air.z;
      v[o + 6] = b.air.vz;
      v[o + 7] = b.body.getAngle();
      v[o + 8] = b.body.getAngularVelocity();
      v[o + 9] = b.flags;
      v[o + 10] = b.shield ? 1 : 0;
      v[o + 11] = b.alive ? 1 : 0;
      v[o + 12] = b.body.isActive() ? 1 : 0;
      v[o + 13] = guessed?.get(id) ?? b.keys;
    }
    rec.n = n;
    rec.props = this.props && world ? ctSlotStates(world, tick) : null;
    this.hist.set(seq, rec);
    if (this.hist.size > KEEP) for (const k of this.hist.keys()) {
      if (this.hist.size <= KEEP) break;
      const old = HIST_POOL ? this.hist.get(k) : undefined;
      this.hist.delete(k);
      if (old && this.free.length < 16) {
        old.props = null;
        this.free.push(old);
      }
    }
  }

  /* '' when the snapshot is what prediction had at its tick (the skip counted), else why not (client.ts then
     reconciles in full and calls full) */
  /* you: your ball's id; keysFor: the keys a replay would step another ball with at a seq past the snapshot (near: within
     `near` tiles of your ball at the step before, where guesses don't apply) */
  /* reach (shared/skipReachLive.ts): another ball's fresh guess only matters when it could touch your ball before the
     drawn moment; given, a ball that can't (gain: the most speed a ball can pick up in a tick's window, tiles a second;
     radius: a ball's; margin: tiles to spare) is stepped on as it was, its own path put right by the next snapshot */
  check(snap: SkipSnap, balls: Map<number, Ball>, world: World, simSeq: number, you: number, keysFor: (id: number, seq: number, near: boolean) => number, near: number, reach: { gain: number; radius: number; margin: number } | null = null, far: Map<number, number[]> | null = null): string {
    /* (far, shared/replayFarLive.ts: a ball out of your ball's reach whose motion alone differs is noted in `far` with
       its difference, not a reason; the caller moves it by that instead of replaying, transported) */
    let farFn: ((id: number, o: number, sb: BallSnap) => boolean) | undefined;
    if (far && reach) {
      far.clear();
      const rec = this.hist.get(snap.ack);
      let mx = NaN, my = NaN, ms = 0;
      if (rec) for (let i = 0; i < rec.n; i++) if (rec.v[i * NF] === you) { const o = i * NF; mx = rec.v[o + 1]; my = rec.v[o + 2]; ms = Math.hypot(rec.v[o + 3], rec.v[o + 4]); }
      const t = (simSeq - snap.ack + 1) * DT;
      farFn = (id, o, sb) => {
        if (id === you || Number.isNaN(mx) || !rec) return false;
        const v = rec.v, os = Math.max(Math.hypot(sb.vx, sb.vy), Math.hypot(v[o + 3], v[o + 4]));
        const r = (ms + os + reach.gain) * t + 2 * reach.radius + reach.margin;
        if ((sb.x - mx) ** 2 + (sb.y - my) ** 2 <= r * r) return false;
        /* (only a small difference, a key guessed wrong for a tick or two: a bigger one, a bump or a wall the replay would
           meet differently, is replayed) */
        if (Math.hypot(sb.x - v[o + 1], sb.y - v[o + 2]) > FAR_MOST.p || Math.hypot(sb.vx - v[o + 3], sb.vy - v[o + 4]) > FAR_MOST.v) return false;
        far.set(id, [sb.x - v[o + 1], sb.y - v[o + 2], sb.vx - v[o + 3], sb.vy - v[o + 4], sb.w !== undefined ? sb.w - v[o + 8] : 0]);
        return true;
      };
    }
    const why = this.differs(snap, balls, world, farFn) || this.otherKeysDiffer(snap, simSeq, you, keysFor, near, reach);
    if (why) return why;
    if (far?.size) {
      this.stats.far++;
      this.stats.farSteps += Math.max(0, simSeq - snap.ack);
      /* the recorded path of each moved ball moves with it, so the next snapshot is checked against where it is now */
      for (const [seq, rec] of this.hist) {
        if (seq < snap.ack) continue;
        const k = seq - snap.ack;
        for (let i = 0; i < rec.n; i++) {
          const d = far.get(rec.v[i * NF]);
          if (!d) continue;
          const o = i * NF, [dp, dv] = farCarry(k);
          rec.v[o + 1] += d[0] + d[2] * dp;
          rec.v[o + 2] += d[1] + d[3] * dp;
          rec.v[o + 3] += d[2] * dv;
          rec.v[o + 4] += d[3] * dv;
          rec.v[o + 8] += d[4];
        }
      }
    }
    this.stats.skipped++;
    this.stats.stepsSaved += Math.max(0, simSeq - snap.ack);
    this.run++;
    this.ballMiss = 0;
    this.props = true;
    return '';
  }
  private differs(snap: SkipSnap, balls: Map<number, Ball>, world: World, far?: (id: number, o: number, sb: BallSnap) => boolean): string {
    if (this.run >= MAX_RUN) return 'cadence';
    const rec = this.hist.get(snap.ack);
    if (!rec) return 'nohist';
    if (!this.last) return 'first';
    if (snap.balls.size !== rec.n || balls.size !== rec.n) return 'balls';
    const v = rec.v;
    for (let i = 0; i < rec.n; i++) {
      const o = i * NF, id = v[o];
      const sb = snap.balls.get(id);
      if (!sb || !balls.has(id)) return 'balls';
      const alive = (sb.flags & BF_ALIVE) !== 0;
      if (alive !== (v[o + 11] === 1)) return 'alive';
      if (sb.flags !== v[o + 9]) return 'flags';
      if ((((sb.keys ?? 0) & BK_SHIELD) !== 0) !== (v[o + 10] === 1)) return 'shield';
      if (alive) {
        if (v[o + 12] !== 1) return 'active';
        const pos = !near(sb.x, v[o + 1], EPS_P) || !near(sb.y, v[o + 2], EPS_P);
        const vel = !near(sb.vx, v[o + 3], EPS_V) || !near(sb.vy, v[o + 4], EPS_V);
        const spin = sb.w !== undefined && !near(sb.w, v[o + 8], EPS_V);
        const air = !near(sb.z ?? 0, v[o + 5], EPS_P) || !near(sb.vz ?? 0, v[o + 6], EPS_V);
        const angle = sb.a !== undefined && Math.abs(angleDiff(sb.a, v[o + 7])) > 1e-3;
        /* (only its motion differs, and it's far: transported, replayFarLive.ts) */
        const moved = (pos || vel || spin) && !air && !angle && !!far && far(id, o, sb);
        if (!moved) {
          if (pos) return 'pos';
          if (vel) return 'vel';
          if (air) return 'air';
          if (angle) return 'angle';
          if (spin) return 'spin';
        }
      }
      const prev = this.last.get(id) as Record<string, unknown> | undefined;
      if (!prev) return 'new';
      const cur = sb as unknown as Record<string, unknown>;
      for (const k in cur) if (!MOTION.has(k) && cur[k] !== prev[k]) return 'field';
      for (const k in prev) if (!MOTION.has(k) && !(k in cur)) return 'field';
    }
    if (snap.props) {
      const cw = ctWorldOf(world);
      if (!cw || !rec.props) return 'props';
      if (this.dotsOf !== cw) {
        this.dotsOf = cw;
        this.dots = dotIndex(cw);
      }
      const recs = ctReadBlock(cw, snap.props, snap.tick);
      if (!recs) return 'props';
      for (const [j, val, abs] of recs) if (!propMatch(cw, j, val, abs, rec.props, this.dots!, snap.tick)) return 'props';
    }
    return '';
  }
  /* The other balls past the snapshot were stepped with guessed keys (client.ts guessOthers: the snapshot's keys for a
     few ticks, then an average push). A replay would guess again from this newer snapshot, so the skip holds only when
     every stepped tick's guess is what the replay's would be. (Measured without this: others drawn wrong for 115 ms a
     minute at 15 ms ping, a kink at a boost; the feel audit.) */
  private otherKeysDiffer(snap: SkipSnap, simSeq: number, you: number, keysFor: (id: number, seq: number, near: boolean) => number, nearD: number, reach: { gain: number; radius: number; margin: number } | null): string {
    let prev = this.hist.get(snap.ack);
    let far = 0;
    for (let seq = snap.ack + 1; seq <= simSeq; seq++) {
      const rec = this.hist.get(seq);
      if (!rec || !prev) return 'nohist';
      const v = rec.v, pv = prev.v;
      let mx = 0, my = 0, ms = 0, found = false;
      for (let i = 0; i < prev.n; i++) if (pv[i * NF] === you) { mx = pv[i * NF + 1]; my = pv[i * NF + 2]; ms = Math.hypot(pv[i * NF + 3], pv[i * NF + 4]); found = pv[i * NF + 12] === 1; break; }
      /* (the window left: this step to the newest, in seconds) */
      const t = (simSeq - seq + 1) * DT;
      for (let i = 0; i < rec.n; i++) {
        const o = i * NF, id = v[o];
        if (id === you || v[o + 12] !== 1) continue;
        let near = false, d2 = 0, os = 0, seen = false;
        if (found) for (let j = 0; j < prev.n; j++) if (pv[j * NF] === id) { d2 = (pv[j * NF + 1] - mx) ** 2 + (pv[j * NF + 2] - my) ** 2; os = Math.hypot(pv[j * NF + 3], pv[j * NF + 4]); near = d2 < nearD * nearD; seen = true; break; }
        if (keysFor(id, seq, near) !== v[o + 13]) {
          /* (out of reach: the two balls closing at their speeds plus what one can gain can't meet in the window) */
          if (reach && found && seen) { const r = (ms + os + reach.gain) * t + 2 * reach.radius + reach.margin; if (d2 > r * r) { far++; continue; } }
          return 'keys';
        }
      }
      prev = rec;
    }
    this.stats.farKeys += far;
    return '';
  }
  /* a full reconcile ran, for this reason */
  full(snap: SkipSnap, why: string) {
    this.stats.full++;
    this.stats.why[why] = (this.stats.why[why] ?? 0) + 1;
    this.run = 0;
    this.last = snap.balls;
    /* (balls that keep differing: the props' numbers aren't worth reading each step; a snapshot whose balls match
       again, or whose props were the question, brings them back) */
    if (why === 'props') {
      this.ballMiss = 0;
      this.props = true;
    } else if (why === 'pos' || why === 'vel' || why === 'air' || why === 'spin' || why === 'angle' || why === 'alive' || why === 'flags' || why === 'shield' || why === 'field' || why === 'balls') {
      if (++this.ballMiss >= PROPS_IDLE) this.props = false;
    }
  }
}
