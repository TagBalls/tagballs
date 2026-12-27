
import type { GameTick, InputNum } from '../../shared/protocol';

/* the room's message after a sub-step (tickrate.rs BIN_SUB_SNAP): 7 bytes head (0x27, tick u32, k << 4 | n, count),
   17 a ball (id, x, y, vx, vy as f32) */
export const BIN_SUB_SNAP = 0x27;
const SUB_HEAD = 7;
const SUB_BALL = 17;
/* keys the room keeps from a later sub-step for the next tick's head: all but the arrows (session.rs TT_LATCH) */
const TT_LATCH = 0xfff0;

/* what a room's info says of it (custom.rs: tickRate, tickSubs, tickSnaps; tickSolver "full" when asked) */
interface TrialInfo {
  tickRate?: number;
  tickSubs?: number;
  tickSnaps?: number;
  tickSolver?: 'same' | 'full';
  keysAhead?: boolean;
}

/* sub-steps a tick: 2, 3 or 4 in a test room, else 1 */
export function subsOf(room: TrialInfo | null | undefined): number {
  const n = room?.tickSubs ?? 1;
  return Number.isInteger(n) && n >= 2 && n <= 4 ? n : 1;
}

/* the least input spare in a test room, in 60 Hz ticks: two half-ticks, 16.7 ms at every rate */
const TRIAL_SPARE_FLOOR = 1;
/* the input spare the lead trims toward, in ticks: in a test room `spare` but never under TRIAL_SPARE_FLOOR, else `spare` */
export function trialSpare(room: TrialInfo | null | undefined, spare: number): number {
  const n = subsOf(room);
  return n > 1 ? Math.max(spare, TRIAL_SPARE_FLOOR) : spare;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/* the two units (protocol.ts GameTick, InputNum): the page's own tick and a number read off the wire are typed where
   they enter; from then on only the conversions below cross between them */
export type { GameTick, InputNum };
export const asTick = (t: number) => t as GameTick;
export const asNum = (q: number) => q as InputNum;

/* the wire number of sub-step k of the page's tick seq */
export function wireSeq(seq: GameTick, k: number, n: number, shift: number): InputNum {
  return asNum(seq * n + k + shift);
}

/* the page's tick whose last sub-step the room played as wire number `ack` (a full snapshot's ack) */
export function ackTick(ack: InputNum, n: number, shift: number): GameTick {
  return asTick(Math.floor((ack - shift - (n - 1)) / n));
}

/* the shift after a full snapshot's `ack`: the next wire number is a tick's first. Only ever forward (a gap of under a
   tick the room reads as inputs a little early; never a number sent twice) */
export function align(shift: number, ack: InputNum, n: number): number {
  return shift + mod(ack + 1 - shift, n);
}

/* the tick's head keys as the room reads them: the first sub-step's, plus a key other than the arrows the last tick
   pressed at a later sub-step and let go by now (shown once) */
export function headKeys(last: readonly number[] | null, first: number): number {
  if (!last || last.length < 2) return first;
  let pressed = 0;
  for (let k = 1; k < last.length; k++) pressed |= last[k] & ~last[k - 1] & TT_LATCH;
  return first | (pressed & ~first & TT_LATCH);
}

export interface SubSnap {
  tick: number;
  k: number;
  n: number;
  balls: { id: number; x: number; y: number; vx: number; vy: number }[];
}

/* a between-ticks message read (tickrate.rs decode), or null for a short or bad one */
function decodeSubSnap(buf: ArrayBuffer | Uint8Array): SubSnap | null {
  const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u.length < SUB_HEAD || u[0] !== BIN_SUB_SNAP) return null;
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const tick = dv.getUint32(1, true), k = u[5] >> 4, n = u[5] & 15, c = u[6];
  if (u.length !== SUB_HEAD + c * SUB_BALL || k === 0 || k >= n) return null;
  const balls: SubSnap['balls'] = [];
  for (let j = 0; j < c; j++) {
    const o = SUB_HEAD + j * SUB_BALL;
    balls.push({ id: u[o], x: dv.getFloat32(o + 1, true), y: dv.getFloat32(o + 5, true), vx: dv.getFloat32(o + 9, true), vy: dv.getFloat32(o + 13, true) });
  }
  return { tick, k, n, balls };
}

/* the newest room word, in sub-steps: a full snapshot of tick T is T's last sub-step, a between-ticks one its k-th */
export class SubSnaps {
  newest = -Infinity;
  taken = 0;
  dropped = 0;
  /* the newest between-ticks message no full snapshot covers yet (a full snapshot always wins: full drops it) */
  last: SubSnap | null = null;
  constructor(readonly n: number) {}
  /* a full snapshot of `tick` came */
  full(tick: number) {
    this.newest = Math.max(this.newest, tick * this.n + this.n - 1);
    if (this.last && this.last.tick <= tick) this.last = null;
  }
  /* a between-ticks message: read and newer than any word yet, else null (a copy, out of order, another rate) */
  take(buf: ArrayBuffer | Uint8Array): SubSnap | null {
    const s = decodeSubSnap(buf);
    if (!s || s.n !== this.n || s.tick * this.n + s.k - 1 <= this.newest) {
      this.dropped++;
      return null;
    }
    this.newest = s.tick * this.n + s.k - 1;
    this.taken++;
    this.last = s;
    return s;
  }
  /* the message the replay from the full snapshot of `snapTick` sets, and at which of its steps (0: the first after the
     snapshot), or null: none newer than that snapshot */
  forReplay(snapTick: number): { sub: SubSnap; step: number } | null {
    const s = this.last;
    if (!s || s.tick <= snapTick) return null;
    return { sub: s, step: s.tick - snapTick - 1 };
  }
}

/* the sets a replay step gives the predictor for a between-ticks message: every ball in it but your own (your ball is
   the page's own prediction), at its sub-step k (RsPred.subSet, predict.rs sub_sets) */
export function subSets(s: SubSnap, you: number): { id: number; k: number; x: number; y: number; vx: number; vy: number }[] {
  return s.balls.filter((b) => b.id !== you).map((b) => ({ id: b.id, k: s.k, x: b.x, y: b.y, vx: b.vx, vy: b.vy }));
}
