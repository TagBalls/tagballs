
import { ROOM_PERF_SEND } from './roomPerfLive';

export const WIRE_VERSION = 4;
export const BIN_SNAP_D = 4;
const KEY = 1;
const FIELD = 2;
/* (shared/wireSizeLive.ts WIRE_AGE: a field-coded frame whose prediction runs the base forward by its age in ticks, not
   one tick: a page on acked deltas, whose base is a round trip old; only to a page that said it reads them) */
const AGE = 16;
/* (shared/wireSizeLive.ts WIRE5, a page that said `w5: 1`) SAME: every ball in the base's order, none new or gone, so no
   ball's index is sent; PRED2: the prediction as the physics runs a plain floor (the damping as constants.ts sameDamping
   makes it, the keys' push only under top speed: physics.ts applyInput), so a ball rolling free costs its mask byte */
const SAME = 4;
const PRED2 = 8;
const W6 = 32;
const HEAD = 64;
const REST = 128;
const W7 = PRED2;
const R_ROLL = 0.475;
/* (wire 6, `sh: 1`: a page on a WebSocket, which never loses or reorders a frame) BIN_SNAP_S, a delta with the short
   head: type u8 (5), flags u8, the ack as its change from the last frame's on this socket (zigzag varint), input buffer
   u8, the base's tick's low byte, the check u16, then the coded body as in BIN_SNAP_D. Key frames and frames on acked
   deltas keep BIN_SNAP_D's head. */
const BIN_SNAP_S = 5;
/* (`s2: 1` with `sh: 1`; bw-03; shared/wireSizeLive.ts HEAD2) BIN_SNAP_S2, a delta with the shorter head: type u8 (6),
   flags u8, one varint (the ack's change from the last frame's on this socket, zigzag, times two, plus 1 when the input
   buffer follows), the input buffer u8 only when it changed from the last frame's, the check u16, then the coded body.
   No base tick: on a WebSocket the base is always the body the page read last (none: the frame is dropped and a key
   frame asked, as a short head whose base is missing). A room that doesn't know `s2` sends BIN_SNAP_S. */
const BIN_SNAP_S2 = 6;
/* the ticks from the base to the body (both bodies' tick at bytes 1 and 2), at least 1 and at most AGE_MOST */
const AGE_MOST = 30;
const ageOf = (prev: Uint8Array, cur: Uint8Array) => Math.max(1, Math.min(AGE_MOST, ((cur[1] | (cur[2] << 8)) - (prev[1] | (prev[2] << 8))) & 0xffff));
/* the per-player header bytes of a classic snapshot (protocol.ts SNAP_HEADER: ack u32 at 5, input buffer u8 at 10) */
const ACK_AT = 5;
const Q_AT = 10;
export const SNAP_D_HEAD = 11;
/* how long a page waits for the key frame it asked for before it asks again */
export const KEY_ASK_MS = 250;
/* Fletcher-16 of a body: a body built on the wrong base fails it */
function check16(b: Uint8Array) {
  let a = 0, c = 0;
  if (ROOM_PERF_SEND) {
    /* (roomPerfLive.ts SEND: the same sums with the remainder taken every 2048 bytes, not every byte; within a block
       c stays under 2^31, so the arithmetic stays in small integers) */
    for (let i = 0; i < b.length; ) {
      const end = Math.min(b.length, i + 2048);
      for (; i < end; i++) {
        a += b[i];
        c += a;
      }
      a %= 255;
      c %= 255;
    }
    return (c << 8) | a;
  }
  for (let i = 0; i < b.length; i++) {
    a = (a + b[i]) % 255;
    c = (c + a) % 255;
  }
  return (c << 8) | a;
}
/* the tick a body is for (protocol.ts: u32 at 1), its low 16 bits */
export const tick16 = (b: Uint8Array) => b[1] | (b[2] << 8);

/* ---------- room side (the body: encodeSnapshot's bytes, which leave the per-player bytes zero) ---------- */

/* ---------- wire 4: field coding ---------- */

/* the prediction's numbers: fixed here, not the room's physics (both ends only have to make the same prediction) */
const P_DT = 1 / 60, P_ACC = 3.75 * P_DT, P_DAMP = 1 / (1 + P_DT * 0.5);
/* (PRED2: v *= 1 / (1 + dt * sameDamping(0.5)) is v * (1 - dt * 0.5); the top speed, constants.ts PHYS.maxSpeed) */
const P2_DAMP = 1 - P_DT * 0.5, P2_MAX = 6.25;
/* (4 bytes seen as a float32 and an int32: the page and the room read and write the floats byte by byte, no DataView a
   frame; little-endian like the wire, as every engine that runs the game is) */
const b4 = new Uint8Array(4), f4 = new Float32Array(b4.buffer), i4 = new Int32Array(b4.buffer);
const bitsOf = (x: number) => ((f4[0] = x), i4[0]);
const f32At = (b: Uint8Array, o: number) => ((b4[0] = b[o]), (b4[1] = b[o + 1]), (b4[2] = b[o + 2]), (b4[3] = b[o + 3]), f4[0]);
const i32At = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
const putI32 = (b: Uint8Array, o: number, v: number) => { b[o] = v & 0xff; b[o + 1] = (v >>> 8) & 0xff; b[o + 2] = (v >>> 16) & 0xff; b[o + 3] = (v >>> 24) & 0xff; };
/* a ball record's length in a classic body (protocol.ts encodeSnapshot: core, air, ext, piece and its 2 extra bytes) */
function recLen(b: Uint8Array, o: number) {
  let n = 23;
  if (b[o + 1] & 128) n += 8;
  if (b[o + 18] & 0x40) n += 7;
  if (b[o + 18] & 0x20) n += 7 + (b[o + n] & 0x80 ? 2 : 0);
  return n;
}
const BALL_AT = 11;
/* where each ball's record starts, and where the balls end; null when the body doesn't walk (a malformed one) */
let walkedOf: Uint8Array | null = null, walkedEnd = -1;
let walkedAt = new Int32Array(256), nextAt = new Int32Array(256);
/* (the base's walk, kept: the body a frame builds on is the one the last frame made, walked then) */
function walkPrev(b: Uint8Array): number {
  if (walkedOf !== b) {
    walkedEnd = walk(b, walkedAt);
    walkedOf = b;
  }
  return walkedEnd;
}
function walk(b: Uint8Array, at: Int32Array): number {
  const n = b[9];
  let o = BALL_AT;
  for (let i = 0; i < n; i++) {
    if (o + 23 > b.length) return -1;
    at[i] = o;
    o += recLen(b, o);
    if (o > b.length) return -1;
  }
  return o;
}
/* the predicted bit patterns of x, y, vx, vy, spin for the ball at `po` in `prev` */
const pred = new Int32Array(5);
function predict(prev: Uint8Array, po: number, steps = 1, p2 = false) {
  const k = prev[po + 18];
  const dx = (k & 8 ? 1 : 0) - (k & 4 ? 1 : 0), dy = (k & 2 ? 1 : 0) - (k & 1 ? 1 : 0);
  const ax = dx * P_ACC, ay = dy * P_ACC;
  if (p2) {
    let vx = f32At(prev, po + 10), vy = f32At(prev, po + 14), x = f32At(prev, po + 2), y = f32At(prev, po + 6), w = f32At(prev, po + 19);
    for (let i = 0; i < steps; i++) {
      if (dx !== 0 && vx * dx < P2_MAX) vx += ax;
      if (dy !== 0 && vy * dy < P2_MAX) vy += ay;
      vx *= P2_DAMP;
      vy *= P2_DAMP;
      x += vx * P_DT;
      y += vy * P_DT;
      w *= P2_DAMP;
    }
    pred[0] = bitsOf(x);
    pred[1] = bitsOf(y);
    pred[2] = bitsOf(vx);
    pred[3] = bitsOf(vy);
    pred[4] = bitsOf(w);
    return;
  }
  let vx = (f32At(prev, po + 10) + ax) * P_DAMP;
  let vy = (f32At(prev, po + 14) + ay) * P_DAMP;
  let x = f32At(prev, po + 2) + vx * P_DT, y = f32At(prev, po + 6) + vy * P_DT, w = f32At(prev, po + 19) * P_DAMP;
  /* (WIRE_AGE: the same step again for each tick of the base's age; one step is wire 4's prediction exactly) */
  for (let i = 1; i < steps; i++) {
    vx = (vx + ax) * P_DAMP;
    vy = (vy + ay) * P_DAMP;
    x += vx * P_DT;
    y += vy * P_DT;
    w *= P_DAMP;
  }
  pred[0] = bitsOf(x);
  pred[1] = bitsOf(y);
  pred[2] = bitsOf(vx);
  pred[3] = bitsOf(vy);
  pred[4] = bitsOf(w);
}
/* PRED3's numbers (W6): the room's step as tb_world_step_read runs it (opt.dt as float32, 4 substeps) on the default
   floor (PHYS accel 3.75, maxSpeed 6.25, damping and angularDamping 0.5042016806722689), every operation rounded to
   float32 as the C does (no fused multiply-add: -ffp-contract=off) */
const fr = Math.fround;
const P3_DT = fr(1 / 60), P3_H = fr(P3_DT / 4), P3_LIN = fr(0.5042016806722689), P3_STEP = 3.75 * (1 / 60);
const P3_KA = fr(1 + fr(P3_DT * P3_LIN)), P3_KD = fr(1 / P3_KA);
/* (Box2D's angular speed cap: B2_MAX_ROTATION times the step's inverse) */
const P3_MAXW = fr(fr(fr(0.25) * fr(3.14159265359)) * fr(1 / P3_DT)), P3_MAXW2 = fr(P3_MAXW * P3_MAXW);
function predict3(prev: Uint8Array, po: number, steps: number) {
  const k = prev[po + 18];
  const dx = (k & 8 ? 1 : 0) - (k & 4 ? 1 : 0), dy = (k & 2 ? 1 : 0) - (k & 1 ? 1 : 0);
  let vx = f32At(prev, po + 10), vy = f32At(prev, po + 14), x = f32At(prev, po + 2), y = f32At(prev, po + 6), w = f32At(prev, po + 19);
  for (let i = 0; i < steps; i++) {
    /* (sim.rs apply_input in doubles, set as float32) */
    if (dx !== 0 && vx * dx < 6.25) vx = fr(vx + dx * P3_STEP);
    if (dy !== 0 && vy * dy < 6.25) vy = fr(vy + dy * P3_STEP);
    /* (b2_tbIntegrate: (v + dt g) / (1 + dt c), no gravity; spin / (1 + dt c)) */
    vx = fr(fr(vx + 0) * P3_KD);
    vy = fr(fr(vy + 0) * P3_KD);
    w = fr(w / P3_KA);
    /* (the substeps: v = 0 + 1 v, the spin cap, the move) */
    let px = 0, py = 0;
    for (let j = 0; j < 4; j++) {
      vx = fr(0 + vx);
      vy = fr(0 + vy);
      w = fr(0 + w);
      if (fr(w * w) > P3_MAXW2) w = fr(w * fr(P3_MAXW / Math.abs(w)));
      px = fr(px + fr(P3_H * vx));
      py = fr(py + fr(P3_H * vy));
    }
    x = fr(x + px);
    y = fr(y + py);
  }
  pred[0] = bitsOf(x);
  pred[1] = bitsOf(y);
  pred[2] = bitsOf(vx);
  pred[3] = bitsOf(vy);
  pred[4] = bitsOf(w);
  /* (a field whose inputs or prediction are not finite is sent raw, predicted as 0: a NaN the step makes has a sign and
     payload that differ by CPU and engine, so a prediction through one would not decode the same on another machine;
     a finite prediction is the same everywhere, and an infinity or NaN in the frame itself is then exact bits) */
  const ivx = i32At(prev, po + 10), ivy = i32At(prev, po + 14);
  if (!finBits(i32At(prev, po + 2)) || !finBits(ivx) || !finBits(pred[0])) pred[0] = 0;
  if (!finBits(i32At(prev, po + 6)) || !finBits(ivy) || !finBits(pred[1])) pred[1] = 0;
  if (!finBits(ivx) || !finBits(pred[2])) pred[2] = 0;
  if (!finBits(ivy) || !finBits(pred[3])) pred[3] = 0;
  if (!finBits(i32At(prev, po + 19)) || !finBits(pred[4])) pred[4] = 0;
}
const finBits = (b: number) => (b & 0x7f800000) !== 0x7f800000;
const tick32 = (b: Uint8Array) => i32At(b, 1);
/* (W7 SIDE) the body before the base is usable: there is one and its tick is the base's less one */
const sideOk = (prev: Uint8Array, prev2: Uint8Array | null) => !!prev2 && prev2.length > BALL_AT && ((tick32(prev2) + 1) | 0) === tick32(prev);
/* (W7) the predicted bit patterns, x, y, vx, vy, spin: velocity first (p7[2..3], and PRED3's spin in p7[4]); `b0`/`o0`:
   the same ball in the body before the base (SIDE), else null */
const p7 = new Int32Array(5);
const fl = (b: number) => ((i4[0] = b), f4[0]);
function predV7(prev: Uint8Array, po: number, steps: number, b0: Uint8Array | null, o0: number) {
  predict3(prev, po, steps);
  p7[2] = pred[2];
  p7[3] = pred[3];
  p7[4] = pred[4];
  if (!b0) return;
  for (let f = 2; f < 4; f++) {
    const a = i32At(prev, po + F_AT[f]), b = i32At(b0, o0 + F_AT[f]);
    const v = fr(fr(2 * fl(a)) - fl(b));
    p7[f] = finBits(a) && finBits(b) && Number.isFinite(v) ? bitsOf(v) : 0;
  }
}
/* (W7) a position from its base `xb` and the velocity `vb` just read, as the substeps move it */
function after7(xb: number, vb: number) {
  if (!finBits(xb) || !finBits(vb)) return 0;
  const v = fl(vb);
  let p = 0;
  for (let j = 0; j < 4; j++) p = fr(p + fr(P3_H * v));
  const r = fr(fl(xb) + p);
  return Number.isFinite(r) ? bitsOf(r) : 0;
}
/* (W7 SIDE) a rolling spin, s (-vx) / r, from vx's bits */
function roll7(vb: number, s: number) {
  if (!finBits(vb)) return 0;
  const r = fr((s * fl(vb)) / R_ROLL);
  return Number.isFinite(r) ? bitsOf(r) : 0;
}
/* (W7) the position (and, SIDE, the spin) once the velocity `vxb`, `vyb` is known */
function predX7(prev: Uint8Array, po: number, steps: number, b0: Uint8Array | null, o0: number, vxb: number, vyb: number) {
  let xb = i32At(prev, po + 2), yb = i32At(prev, po + 6);
  if (steps > 1) {
    predict3(prev, po, steps - 1);
    xb = pred[0];
    yb = pred[1];
  }
  p7[0] = after7(xb, vxb);
  p7[1] = after7(yb, vyb);
  if (!b0) return;
  /* (which predicted the base's spin best: rolling either way from its vx, or PRED3 from the body before) */
  const w1 = i32At(prev, po + 19), vx1 = i32At(prev, po + 10);
  predict3(b0, o0, 1);
  const e0 = Math.abs(roll7(vx1, -1) - w1), e1 = Math.abs(roll7(vx1, 1) - w1), e2 = Math.abs(pred[4] - w1);
  if (e0 <= e1 && e0 <= e2) p7[4] = roll7(vxb, -1);
  else if (e1 <= e2) p7[4] = roll7(vxb, 1);
}
/* (W7) the fields' order: velocity, then position and spin */
const F7 = [2, 3, 0, 1, 4];
/* (W7 SIDE) the body before the base, walked, and its balls by id */
const atP2 = new Int32Array(256), byId2 = new Int16Array(256);
function walk2(b0: Uint8Array | null) {
  byId2.fill(-1);
  if (!b0) return true;
  if (walk(b0, atP2) < 0) return false;
  for (let i = 0; i < b0[9]; i++) byId2[b0[atP2[i]]] = i;
  return true;
}
/* (W6 HEAD) the base's header with its tick one on */
const headP = new Uint8Array(11);
function headPred(prev: Uint8Array) {
  headP.set(prev.subarray(0, 11));
  const t = ((prev[1] | (prev[2] << 8) | (prev[3] << 16) | (prev[4] << 24)) + 1) | 0;
  putI32(headP, 1, t);
  return headP;
}
const F_AT = [2, 6, 10, 14, 19];
function xorUnmask(out: Uint8Array, cs: number, ce: number, prev: Uint8Array, ps: number, pe: number, u: Uint8Array, o: number) {
  for (let i = cs; i < ce; i++) { const j = ps + i - cs; out[i] = j < pe ? prev[j] : 0; }
  for (let g = cs; g < ce; g += 8) {
    const mask = u[o++];
    if (!mask) continue;
    for (let i = 0; i < 8 && g + i < ce; i++) if (mask & (1 << i)) out[g + i] ^= u[o++];
  }
  return o;
}
/* the inverse: the body of length L from prev and the stream at u[o..]; null when it doesn't walk */
function readFields(prev: Uint8Array, u: Uint8Array, o: number, L: number, age = false, flags = 0, b2: Uint8Array | null = null): Uint8Array | null {
  const pe = walkPrev(prev), atPrev = walkedAt;
  if (pe < 0 || L < BALL_AT || !walk2(b2)) return null;
  const out = new Uint8Array(L);
  const w6 = (flags & W6) !== 0, w7 = w6 && (flags & W7) !== 0;
  if (!w6) o = xorUnmask(out, 0, BALL_AT, prev, 0, BALL_AT, u, o);
  else if (flags & HEAD) out.set(headPred(prev));
  else o = xorUnmask(out, 0, BALL_AT, headPred(prev), 0, BALL_AT, u, o);
  /* (the body's tick is known now: the age the room predicted over) */
  const steps = age ? ageOf(prev, out) : 1;
  let co = BALL_AT;
  const same = (flags & SAME) !== 0, p2 = (flags & PRED2) !== 0;
  if (same && out[9] !== prev[9]) return null;
  /* (W6 with SAME: the bitmap of the balls whose mask follows) */
  const bits = w6 && same, bm = o;
  if (bits) o += (out[9] + 7) >> 3;
  for (let i = 0; i < out[9]; i++) {
    const pi = same ? i : u[o++];
    if (pi === 255) {
      if (co + 23 > L) return null;
      nextAt[i] = co;
      /* (the length from the stream's own record: a piece's 2 extra bytes are flagged past its first 23) */
      const cl = recLen(u, o);
      if (co + cl > L || o + cl > u.length) return null;
      out.set(u.subarray(o, o + cl), co);
      o += cl;
      co += cl;
      continue;
    }
    if (pi >= prev[9]) return null;
    const po = atPrev[pi], pl = recLen(prev, po), mask = bits && !(u[bm + (i >> 3)] & (1 << (i & 7))) ? 0 : u[o++];
    if (co + 23 > L) return null;
    nextAt[i] = co;
    for (let j = 0; j < 23; j++) out[co + j] = prev[po + j];
    if (mask & 1) out[co + 1] = u[o++];
    if (mask & 2) out[co + 18] = u[o++];
    if (w7) {
      const q = b2 ? byId2[out[co]] : -1, b0 = q >= 0 ? b2 : null, o0 = q >= 0 ? atP2[q] : 0;
      predV7(prev, po, steps, b0, o0);
      for (let k = 0; k < 5; k++) {
        const f = F7[k];
        if (k === 2) predX7(prev, po, steps, b0, o0, i32At(out, co + 10), i32At(out, co + 14));
        let d = 0;
        if (mask & (4 << f)) {
          let z = 0, sh = 0, b = 0;
          do { b = u[o++]; z += (b & 0x7f) * 2 ** sh; sh += 7; } while (b & 0x80 && sh < 35);
          d = (z >>> 1) ^ -(z & 1);
          /* (as W6 below: a field read as all ones from a prediction is a reader that predicts otherwise) */
          if (p7[f] && ((p7[f] + d) | 0) === -1) return null;
        }
        putI32(out, co + F_AT[f], (p7[f] + d) | 0);
      }
    } else {
    if (w6) predict3(prev, po, steps);
    else predict(prev, po, steps, p2);
    for (let f = 0; f < 5; f++) {
      let d = 0;
      if (mask & (4 << f)) {
        let z = 0, sh = 0, b = 0;
        do { b = u[o++]; z += (b & 0x7f) * 2 ** sh; sh += 7; } while (b & 0x80 && sh < 35);
        d = (z >>> 1) ^ -(z & 1);
        /* (wire 6: the body's check takes a byte of 255 for one of 0, so a prediction one bit over a field that is
           exactly +0 would read as all ones and pass it. No step of the physics makes that NaN, so a field that comes
           to it from a prediction is a reader that predicts differently from the room: not read. wire-test 1g) */
        if (w6 && pred[f] && ((pred[f] + d) | 0) === -1) return null;
      }
      putI32(out, co + F_AT[f], (pred[f] + d) | 0);
    }
    }
    /* the rest of the record: the base's as it is, its change XOR-masked, or new bytes */
    let cl = pl;
    if (mask & 128) {
      const mode = u[o++];
      if (mode === 0 && co + pl > L) return null;
      if (mode === 0) o = xorUnmask(out, co + 23, co + pl, prev, po + 23, po + pl, u, o);
      else {
        cl = 23 + mode - 1;
        if (co + cl > L) return null;
        out.set(u.subarray(o, o + cl - 23), co + 23);
        o += cl - 23;
      }
    } else {
      if (co + pl > L) return null;
      for (let j = 23; j < pl; j++) out[co + j] = prev[po + j];
    }
    if (co + cl > L) return null;
    co += cl;
  }
  if (w6 && flags & REST) {
    if (L - co !== prev.length - pe) return null;
    out.set(prev.subarray(pe), co);
  } else xorUnmask(out, co, L, prev, pe, prev.length, u, o);
  /* (this body is the next frame's base: its walk is known) */
  const t = walkedAt;
  walkedAt = nextAt;
  nextAt = t;
  walkedOf = out;
  walkedEnd = co;
  return out;
}

/* ---------- page side ---------- */

/* One per socket: turns each binary frame back into a classic snapshot ArrayBuffer (a new one each time: what reads
   it may keep views into it). Classic frames pass through untouched. Every binary frame must go through it, in the
   order it arrived; after each, next() hands out frames that were waiting for it, oldest first. */
export class SnapExpander {
  protected prev: Uint8Array | null = null;
  /* (W7 SIDE) the body read just before `prev`, on this socket's chain; none after a key frame or a failure */
  protected prev2: Uint8Array | null = null;
  /* deltas that came before their base (a reordering link), oldest first */
  private held: Uint8Array[] = [];
  private ready: ArrayBuffer[] = [];
  /* a key frame was asked for (a base missing or a body failing its check) and hasn't come yet */
  needKey = false;
  /* counts, for the ops stability report: frames that had to wait for their base, frames dropped (a lost base, a
     failed check), and the times a key frame was needed */
  waited = 0;
  bad = 0;
  asks = 0;
  /* (wire 6) frames read in wire 6, and wire-6 frames that could not be read (a head or body that does not parse, a
     form this page does not know, a failed check, a short head whose base is missing with no key asked): the page
     stops asking for wire 6 at the first (client.ts wire6Fallback). A short frame that comes while a key frame is
     awaited is only dropped. */
  w6 = 0;
  bad6 = 0;
  /* (wire 6) the ack in the last frame, which a short head carries the change from; (`s2`) and its input buffer, which
     a shorter head carries only on change */
  private lastAck = 0;
  private lastQ = 0;
  /* (the last short head did not parse, as against its base missing) */
  private shortBad = false;
  private shortBuf: (Uint8Array | undefined)[] = [];
  expand(buf: ArrayBuffer): ArrayBuffer | null {
    let u: Uint8Array = new Uint8Array(buf);
    let via = false;
    if (u[0] === BIN_SNAP_S || u[0] === BIN_SNAP_S2) {
      const awaited = this.needKey;
      const f = u[0] === BIN_SNAP_S ? this.unshort(u) : this.unshort2(u);
      if (!f) {
        this.bad++;
        if (!awaited || this.shortBad) this.bad6++;
        this.need();
        return null;
      }
      u = f;
      via = true;
    }
    if (u.length < SNAP_D_HEAD || u[0] !== BIN_SNAP_D) return buf;
    this.lastAck = (u[2] | (u[3] << 8) | (u[4] << 16) | (u[5] << 24)) >>> 0;
    this.lastQ = u[6];
    if (u[1] & KEY) {
      this.held = this.held.filter((h) => this.newer(h, u));
      const out = this.apply(u);
      if (out) this.needKey = false;
      this.drain();
      return out;
    }
    if (this.prev && (u[7] | (u[8] << 8)) === tick16(this.prev)) {
      const out = this.apply(u, via);
      this.drain();
      return out;
    }
    /* its base hasn't come: ask for a key frame at once, and keep it a moment in case the base is only late (a link
       that reorders) */
    this.waited++;
    this.need();
    this.held.push(u);
    if (this.held.length > 6) this.bad += this.held.splice(0, this.held.length - 6).length;
    return null;
  }
  /* (wire 6) a short head's frame as the BIN_SNAP_D frame it stands for: its ack from the last, its base the body this
     page has when that body's tick ends in the low byte it names; null when that base is missing (a short head is only
     sent on a WebSocket, which never reorders, so the base never comes: dropped, not held, and a key asked; the ack
     still moves on, as the next frame's is its change from this one's) */
  private unshort(s: Uint8Array): Uint8Array | null {
    let o = 2, z = 0, sh = 0, b = 0;
    this.shortBad = true;
    /* (a short head is a W6 delta by fields, never a key frame: anything else is no form this page knows) */
    if (s.length < 3 || (s[1] & (W6 | FIELD | KEY)) !== (W6 | FIELD)) return null;
    do { b = s[o++]; z += (b & 0x7f) * 2 ** sh; sh += 7; } while (b & 0x80 && sh < 35 && o < s.length);
    if (b & 0x80 || o + 4 > s.length) return null;
    this.shortBad = false;
    const ack = (this.lastAck + ((z >>> 1) ^ -(z & 1))) >>> 0;
    this.lastAck = ack;
    this.lastQ = s[o];
    const t = this.prev ? tick16(this.prev) : -1;
    if (t < 0 || (t & 0xff) !== s[o + 1]) return null;
    return this.longOf(s, ack, s[o], t, o + 2);
  }
  /* (`s2`) a shorter head's frame as the BIN_SNAP_D frame it stands for: its ack from the last, its input buffer the
     last frame's unless it follows, its base the body this page has (null when there is none: dropped, a key asked) */
  private unshort2(s: Uint8Array): Uint8Array | null {
    let o = 2, z = 0, sh = 0, b = 0;
    this.shortBad = true;
    if (s.length < 3 || (s[1] & (W6 | FIELD | KEY)) !== (W6 | FIELD)) return null;
    do { b = s[o++]; z += (b & 0x7f) * 2 ** sh; sh += 7; } while (b & 0x80 && sh < 42 && o < s.length);
    const qc = z % 2 === 1;
    if (b & 0x80 || z >= 2 ** 33 || o + (qc ? 3 : 2) > s.length) return null;
    this.shortBad = false;
    z = Math.floor(z / 2);
    const ack = (this.lastAck + ((z >>> 1) ^ -(z & 1))) >>> 0;
    this.lastAck = ack;
    if (qc) this.lastQ = s[o++];
    if (!this.prev) return null;
    return this.longOf(s, ack, this.lastQ, tick16(this.prev), o);
  }
  /* the BIN_SNAP_D frame for a short or shorter head: its check at `at`, the coded body after it */
  private longOf(s: Uint8Array, ack: number, q: number, t: number, at: number): Uint8Array {
    /* (no new array a frame: one kept for each length. A short frame is read at once and never held, its base being
       the body this page has, so the next frame of that length may write over it) */
    const n = SNAP_D_HEAD + s.length - at - 2;
    const u = n < 512 ? (this.shortBuf[n] ??= new Uint8Array(n)) : new Uint8Array(n);
    u[0] = BIN_SNAP_D;
    u[1] = s[1];
    u[2] = ack & 0xff;
    u[3] = (ack >>> 8) & 0xff;
    u[4] = (ack >>> 16) & 0xff;
    u[5] = (ack >>> 24) & 0xff;
    u[6] = q;
    u[7] = t & 0xff;
    u[8] = t >> 8;
    u[9] = s[at];
    u[10] = s[at + 1];
    u.set(s.subarray(at + 2), SNAP_D_HEAD);
    return u;
  }
  /* a frame that was waiting and can be read now */
  next(): ArrayBuffer | null {
    return this.ready.shift() ?? null;
  }
  protected need() {
    if (!this.needKey) this.asks++;
    this.needKey = true;
  }
  private newer(h: Uint8Array, key: Uint8Array) {
    /* (held deltas built on ticks before the key frame's are of no use any more) */
    const d = (((h[7] | (h[8] << 8)) - tick16(key.subarray(SNAP_D_HEAD))) << 16) >> 16;
    if (d < 0) this.bad++;
    return d >= 0;
  }
  private drain() {
    for (let found = true; found && this.held.length && this.prev; ) {
      found = false;
      const want = tick16(this.prev);
      const i = this.held.findIndex((h) => (h[7] | (h[8] << 8)) === want);
      if (i >= 0) {
        const [h] = this.held.splice(i, 1);
        const out = this.apply(h);
        if (out) this.ready.push(out);
        found = !!out;
      }
    }
  }
  /* the frame's body, checked; a body that fails its check is never handed on (and the next needs a key frame) */
  protected apply(u: Uint8Array, via = false): ArrayBuffer | null {
    let body: Uint8Array;
    if (u[1] & KEY) {
      body = u.slice(SNAP_D_HEAD);
    } else {
      const prev = this.prev!;
      let o = SNAP_D_HEAD, L = 0, s = 0, b = 0;
      /* (W7: the length word, SIDE its low bit; SIDE only on a short head, on the body before the base kept here) */
      const w7 = (u[1] & (W6 | W7 | FIELD)) === (W6 | W7 | FIELD);
      let side = false;
      if (w7) {
        let z = 0;
        do { b = u[o++]; z += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80 && s < 35);
        side = z % 2 === 1;
        L = Math.floor(z / 2) >>> 0;
      } else
      do {
        b = u[o++];
        L |= (b & 0x7f) << s;
        s += 7;
      } while (b & 0x80 && s < 28);
      /* (wire 6: the length's change from the base's) */
      if (u[1] & W6) L = prev.length + ((L >>> 1) ^ -(L & 1));
      const b2 = side ? (via && sideOk(prev, this.prev2) ? this.prev2 : undefined) : null;
      /* (wire 4: by fields; wire 6 is only ever by fields, and its length no more than the base's and what the frame
         could add: a mask byte stands for 8 bytes at most) */
      const fr = u[1] & FIELD && b2 !== undefined && !(u[1] & W6 && L > prev.length + 8 * u.length) ? readFields(prev, u, o, L, (u[1] & AGE) !== 0, u[1], b2) : null;
      if (u[1] & (FIELD | W6) && !fr) {
        this.bad++;
        if (u[1] & W6) this.bad6++;
        this.prev = null;
        this.prev2 = null;
        this.need();
        return null;
      }
      body = fr ?? new Uint8Array(L);
      if (!fr) body.set(prev.length <= L ? prev : prev.subarray(0, L));
      if (!fr) for (let g = 0; g < L && o < u.length; g += 8) {
        const mask = u[o++];
        if (!mask) continue;
        for (let i = 0; i < 8; i++) if (mask & (1 << i)) body[g + i] ^= u[o++];
      }
    }
    if (check16(body) !== (u[9] | (u[10] << 8))) {
      this.bad++;
      if (!(u[1] & KEY) && u[1] & W6) this.bad6++;
      this.prev = null;
      this.prev2 = null;
      this.need();
      return null;
    }
    this.prev2 = u[1] & KEY ? null : this.prev;
    this.prev = body;
    if (!(u[1] & KEY) && u[1] & W6) this.w6++;
    /* the classic snapshot: the body with this player's ack and input buffer */
    const out = body.slice();
    out[ACK_AT] = u[2];
    out[ACK_AT + 1] = u[3];
    out[ACK_AT + 2] = u[4];
    out[ACK_AT + 3] = u[5];
    out[Q_AT] = u[6];
    return out.buffer;
  }
}

/* ---------- short inputs ---------- */

/* A wire-2 input: type 0x10 | 1 (a byte of keys from KEY_BOOST up follows) | 2 (an aim u16 follows), seq's low 16 bits
   (u16), keys' low byte: 4 bytes for a plain input instead of 6. The room widens seq from the newest one it heard
   (decodeInput's `ref`), so a page sends a classic input (encodeInput) when its last one was 16384 or more ticks ago. */
const BIN_INPUT_S = 0x10;
export const SHORT_SPAN = 16384;
export function encodeInputShort(seq: number, keys: number, aim = 0) {
  const hi = (keys >>> 8) & 0xff;
  const b = new Uint8Array(4 + (hi ? 1 : 0) + (aim ? 2 : 0));
  b[0] = BIN_INPUT_S | (hi ? 1 : 0) | (aim ? 2 : 0);
  b[1] = seq & 0xff;
  b[2] = (seq >>> 8) & 0xff;
  b[3] = keys & 0xff;
  let o = 4;
  if (hi) b[o++] = hi;
  if (aim) {
    b[o] = aim & 0xff;
    b[o + 1] = (aim >>> 8) & 0xff;
  }
  return b.buffer;
}
