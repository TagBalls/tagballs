import { BF_AIR, type BallSnap } from './protocol';

export const REPLAY_FORMAT = 2;
/* the first format with all the flags and the extras */
const RV_FULL = 2;
export const R_FRAME = 1;
export const R_MSG = 2;
export const QP = 256; /* position steps per tile */
export const QV = 64; /* velocity steps per tile/s */
/* format 2: the keys byte's bit saying the extras follow */
const RK_MORE = 0x40;

export interface RecAbExtras {
  abg?: number;
  abx?: number;
  aby?: number;
  abt?: number;
  aba?: number;
}
/* a ball in a replay frame: a snapshot's ball and the abilities' extras */
export type RecBall = BallSnap & RecAbExtras;
export const BALL_EXTRAS_BEFORE_AB = 22;

/* The extras, in mask order (append only), each clamped on read to what a snapshot can carry. The common ones first,
   so their mask stays one byte. The mask is built with `1 << i`: at most 31 entries (bit 30); bits 21 to 27 keep it 4
   bytes, from 28 it is 5 (the most a reader takes, SHORT). The ability extras keep [0, 2^31) whole, so a change always
   fits the reader's varint and the writer's and reader's last values (Int32Array) agree. */
export const BALL_EXTRAS: readonly (readonly [keyof RecBall, number, number])[] = [
  ['dcd', 0, 31], ['stun', 0, 255], ['oily', 0, 15], ['frozen', 0, 255], ['oilc', 0, 3], ['lock', 0, 31], ['slow', 0, 255],
  ['slh', 0, 1], ['hvy', 0, 255], ['hvo', 0, 1], ['sr', 0, 0xffffff], ['gp', 0, 0xffff], ['layer', 0, 127], ['xk', 0, 255],
  ['can', 0, 255], ['aim', 0, 255], ['chg', 0, 255], ['cin', 0, 0xffff], ['crest', 0, 255], ['cfrom', 0, 255], ['cturn', -128, 127], ['ck0', 0, 255],
  ['abg', 0, 0x7fffffff], ['abx', 0, 0x7fffffff], ['aby', 0, 0x7fffffff], ['abt', 0, 0x7fffffff], ['aba', 0, 0x7fffffff],
];
/* longest varint a reader takes: 8 bytes (56 bits, past any length or tick a real file has); flags and a mask 5 */
const VARINT_MAX = 8;
const SHORT = 5;

const FRAME_WORK = 2;
const WORK_MAX = 1_500_000;
export const EXTRAS_MAX = 1_500_000;
/* the unzipped body (a real 10 minute 12 v 12 game is about 4 MB) */
export const RAW_MAX = 24_000_000;
const CLIP_MSG_PER_TICK = 4, CLIP_MSG_BASE = 12_000, CLIP_RAW_BASE = 3_000_000, CLIP_RAW_PER_WORK = 24;
export const clipWork = (ticks: number): DecodeCap => {
  const frames = Math.ceil(ticks / 1.5 + 60) * (FRAME_WORK + 64);
  const work = frames + Math.ceil(ticks) * CLIP_MSG_PER_TICK + CLIP_MSG_BASE;
  return { work, extras: frames, raw: Math.min(RAW_MAX, CLIP_RAW_BASE + CLIP_RAW_PER_WORK * (work + frames)) };
};
export interface DecodeCap {
  work: number;
  extras: number;
  raw: number;
}
export const DECODE_MAX: DecodeCap = { work: WORK_MAX, extras: EXTRAS_MAX, raw: RAW_MAX };
/* the player's own recordings in this browser (their Replays list): an hour of 12 v 12 at 30 frames a second is 2.7
   million; a file from anywhere else (an import, a link, a clip) is held to DECODE_MAX, imports when they come in */
export const DECODE_OWN: DecodeCap = { work: 4 * WORK_MAX, extras: 4 * EXTRAS_MAX, raw: 4 * RAW_MAX };
/* thrown past a cap; never taken for a cut-off tail (readers that play up to a damaged spot rethrow it) */
export class TooBig extends Error {
  constructor() {
    super('too big');
  }
}
/* what a reader has left of its cap, counted down as it reads */
export class DecodeBudget {
  work: number;
  extras: number;
  constructor(cap: DecodeCap = DECODE_MAX) {
    this.work = cap.work;
    this.extras = cap.extras;
  }
  take(work: number, extras = 0) {
    if ((this.work -= work) < 0 || (this.extras -= extras) < 0) throw new TooBig();
  }
}

interface RecSink {
  u8(v: number): void;
  varint(v: number): void;
  zz(v: number): void;
  /* (a count of the extras written, kept by RecordWriter) */
  extras?: number;
}

/* ---------- writing a file ---------- */

export class ByteWriter implements RecSink {
  buf = new Uint8Array(1 << 16);
  n = 0;
  private ensure(k: number) {
    if (this.n + k <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.n + k) size *= 2;
    const b = new Uint8Array(size);
    b.set(this.buf.subarray(0, this.n));
    this.buf = b;
  }
  u8(v: number) {
    this.ensure(1);
    this.buf[this.n++] = v;
  }
  /* unsigned, up to 2^53 */
  varint(v: number) {
    this.ensure(8);
    while (v >= 0x80) {
      this.buf[this.n++] = (v % 0x80) | 0x80;
      v = Math.floor(v / 0x80);
    }
    this.buf[this.n++] = v;
  }
  zz(v: number) {
    this.varint(v >= 0 ? v * 2 : -v * 2 - 1);
  }
  bytes(b: Uint8Array) {
    this.ensure(b.length);
    this.buf.set(b, this.n);
    this.n += b.length;
  }
  /* what's written so far, as its own copy; the writer starts over */
  take() {
    const out = this.buf.slice(0, this.n);
    this.n = 0;
    return out;
  }
}

const enc = new TextEncoder();
export const MAGIC = [0x54, 0x42, 0x52, 0x50]; /* TBRP */
/* a ball shape's angle in a replay: 1/4096 turns */
export const QA = 4096 / (2 * Math.PI);

export function writeMsgRec(w: ByteWriter, tick: number, json: string) {
  const b = enc.encode(json);
  w.u8(R_MSG);
  w.varint(Math.max(0, tick));
  w.varint(b.length);
  w.bytes(b);
}

/* One frame record in format `v`, then (a game with a ball shape, shared/shapes.ts) a message record { t: 'shp', s:
   shape, a: [id, angle in 1/4096 turns, ...] } for its balls, which a viewer that doesn't know it skips. Tests use it
   to make files in a chosen format; the app's writers use RecordWriter, which can't mix formats. */
function writeFrameShapes(w: ByteWriter, dtick: number, balls: readonly RecBall[], prev: Map<number, Int32Array>, v: number) {
  writeFrameRec(w, dtick, balls, prev, v);
  let sh = 0;
  const a: number[] = [];
  for (const b of balls) if (b.sh && b.a !== undefined) {
    sh = b.sh;
    a.push(b.id, ((Math.round(b.a * QA) % 4096) + 4096) % 4096);
  }
  if (sh) writeMsgRec(w, 0, JSON.stringify({ t: 'shp', s: sh, a }));
}

/* the bytes of a file: "TBRP", u16 format, u32 header length, the header JSON, the gzip body. Only RecordWriter.pack
   and packFile (tests) call it. */
function packBytes(format: number, header: object, gz: Uint8Array) {
  const h = enc.encode(JSON.stringify(header));
  const out = new Uint8Array(10 + h.length + gz.length);
  out.set(MAGIC, 0);
  const v = new DataView(out.buffer);
  v.setUint16(4, format, true);
  v.setUint32(6, h.length, true);
  out.set(h, 10);
  out.set(gz, 10 + h.length);
  return out;
}

/* A file whose version bytes say `header.v`, whatever its frames are in: for tests that make files by hand (old
   formats, damaged files). Nothing in src/ calls it (scripts/replay-format-test.ts checks): the app writes files
   with RecordWriter. */
export const packFile = <H extends { v: number }>(header: H, gz: Uint8Array) => packBytes(header.v, header, gz);

export class RecordWriter extends ByteWriter {
  readonly prev = new Map<number, Int32Array>();
  /* extras written in this stream (writeFrameRec counts them) */
  extras = 0;
  constructor(readonly format: number = REPLAY_FORMAT) {
    super();
    if (!(format >= 1 && format <= REPLAY_FORMAT)) throw new Error(`replay format ${format}`);
  }
  frame(dtick: number, balls: readonly RecBall[]) {
    writeFrameShapes(this, dtick, balls, this.prev, this.format);
  }
  msg(tick: number, json: string) {
    writeMsgRec(this, tick, json);
  }
  /* a new stream (the same format) */
  restart() {
    this.n = 0;
    this.prev.clear();
    this.extras = 0;
  }
  /* the file from this stream's gzip (`gz`): the header with v = this writer's format */
  pack<H extends object>(header: H, gz: Uint8Array): { file: Uint8Array; header: Omit<H, 'v'> & { v: number } } {
    const h = { ...header, v: this.format };
    return { file: packBytes(this.format, h, gz), header: h };
  }
  /* the stream so far, gzipped and packed (the writer starts over) */
  async file<H extends object>(header: H) {
    const raw = this.take();
    this.prev.clear();
    this.extras = 0;
    return this.pack(header, await gzipBytes(raw));
  }
}

export async function gzipBytes(raw: Uint8Array) {
  return new Uint8Array(await new Response(new Blob([raw as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
}

/* Reads records; any read past the end, or a varint longer than its cap, throws (the callers stop there). */
export class RecReader {
  o = 0;
  constructor(readonly b: Uint8Array) {}
  get done() {
    return this.o >= this.b.length;
  }
  u8() {
    if (this.o >= this.b.length) throw new Error('truncated');
    return this.b[this.o++];
  }
  varint(max = VARINT_MAX) {
    let v = 0, mul = 1, byte = 0, k = 0;
    do {
      if (++k > max) throw new Error('varint');
      byte = this.u8();
      v += (byte & 0x7f) * mul;
      mul *= 0x80;
    } while (byte & 0x80);
    return v;
  }
  zz() {
    const v = this.varint();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  }
  bytes(n: number) {
    if (n < 0 || this.o + n > this.b.length) throw new Error('truncated');
    const s = this.b.subarray(this.o, this.o + n);
    this.o += n;
    return s;
  }
}

/* a ball's last values in a stream: x, y, vx, vy, flags (format 2), then the ability extras (BALL_EXTRAS_BEFORE_AB on) */
const PREV = 5 + BALL_EXTRAS.length - BALL_EXTRAS_BEFORE_AB;
const AB0 = BALL_EXTRAS_BEFORE_AB;
const field = (b: RecBall, k: keyof RecBall) => (b as unknown as Record<string, number | undefined>)[k as string];

/* One frame record, in format `v`. `prev` holds each ball's last quantized x, y, vx, vy and (format 2) flags; the
   reader keeps the same. */
const ab = new Float64Array(BALL_EXTRAS.length - BALL_EXTRAS_BEFORE_AB);
function writeFrameRec(w: RecSink, dtick: number, balls: readonly RecBall[], prev: Map<number, Int32Array>, v: number) {
  const full = v >= RV_FULL;
  w.u8(R_FRAME);
  w.varint(dtick);
  w.u8(balls.length);
  for (const b of balls) {
    w.u8(b.id);
    let p = prev.get(b.id);
    if (!p) prev.set(b.id, (p = new Int32Array(PREV)));
    let mask = 0;
    if (full) {
      w.varint(((b.flags | 0) ^ p[4]) >>> 0);
      p[4] = b.flags | 0;
      for (let i = 0; i < AB0; i++) if (Math.round(field(b, BALL_EXTRAS[i][0]) ?? 0)) mask |= 1 << i;
      /* (the ability extras: their change, clamped as a reader clamps, so both keep the same last value) */
      for (let i = AB0; i < BALL_EXTRAS.length; i++) {
        const [k, lo, hi] = BALL_EXTRAS[i], v = Math.round(field(b, k) ?? 0);
        const n = v >= lo ? Math.min(hi, v) : lo;
        ab[i - AB0] = n - p[5 + i - AB0];
        p[5 + i - AB0] = n;
        if (ab[i - AB0]) mask |= 1 << i;
      }
      w.u8((((b.keys ?? 0) & 0xff) & ~RK_MORE) | (mask ? RK_MORE : 0));
    } else {
      w.u8(b.flags);
      w.u8(b.keys ?? 0);
    }
    const x = Math.round(b.x * QP), y = Math.round(b.y * QP), vx = Math.round(b.vx * QV), vy = Math.round(b.vy * QV);
    w.zz(x - p[0]);
    w.zz(y - p[1]);
    w.zz(vx - p[2]);
    w.zz(vy - p[3]);
    p[0] = x; p[1] = y; p[2] = vx; p[3] = vy;
    if (b.flags & BF_AIR) {
      w.zz(Math.round((b.z ?? 0) * QP));
      w.zz(Math.round((b.vz ?? 0) * QV));
    }
    if (mask) {
      /* (the writer's count of extras, as a reader's DecodeBudget counts them: the recorder's ability cap reads it) */
      if (w.extras !== undefined) for (let m = mask; m; m &= m - 1) w.extras++;
      w.varint(mask);
      for (let i = 0; i < BALL_EXTRAS.length; i++) if (mask & (1 << i)) w.zz(i < AB0 ? Math.round(field(b, BALL_EXTRAS[i][0])!) : ab[i - AB0]);
    }
  }
}

/* A frame record's balls (after its kind byte and tick), in format `v`. `budget`: counted down by the frame and its
   balls and extras (TooBig past it). */
export function readFrameBalls(r: RecReader, prev: Map<number, Int32Array>, v: number, budget?: DecodeBudget, onAb?: (id: number, vals: Int32Array) => void): Map<number, RecBall> {
  const full = v >= RV_FULL;
  const n = r.u8();
  budget?.take(FRAME_WORK + n);
  const balls = new Map<number, RecBall>();
  for (let i = 0; i < n; i++) {
    const id = r.u8();
    let p = prev.get(id);
    if (!p) prev.set(id, (p = new Int32Array(PREV)));
    const flags = full ? (p[4] = (r.varint(SHORT) | 0) ^ p[4]) : r.u8();
    let keys = r.u8();
    const more = full && keys & RK_MORE;
    if (full) keys &= ~RK_MORE;
    p[0] += r.zz(); p[1] += r.zz(); p[2] += r.zz(); p[3] += r.zz();
    const b: RecBall = { id, flags, keys, x: p[0] / QP, y: p[1] / QP, vx: p[2] / QV, vy: p[3] / QV, z: 0, vz: 0 };
    if (flags & BF_AIR) {
      b.z = r.zz() / QP;
      b.vz = r.zz() / QV;
    }
    const abChanged = more ? readExtras(r, b, p, budget) : false;
    if (onAb) {
      if (abChanged) onAb(id, p.subarray(5));
    } else {
      /* the ability extras: each ball's last values, changed or not */
      for (let i = AB0; i < BALL_EXTRAS.length; i++) if (p[5 + i - AB0]) (b as unknown as Record<string, number>)[BALL_EXTRAS[i][0] as string] = p[5 + i - AB0];
    }
    balls.set(id, b);
  }
  return balls;
}

function readExtras(r: RecReader, b: RecBall, p: Int32Array, budget?: DecodeBudget) {
  let mask = r.varint(SHORT), ab = false;
  for (let i = 0; mask > 0; i++) {
    const bit = mask % 2;
    mask = (mask - bit) / 2;
    if (!bit) continue;
    budget?.take(0, 1);
    const val = r.zz();
    const f = BALL_EXTRAS[i];
    if (!f) continue;
    /* (an ability extra: a change to the ball's last value, kept in p; readFrameBalls puts it on the ball) */
    if (i >= AB0) {
      p[5 + i - AB0] = Math.max(f[1], Math.min(f[2], p[5 + i - AB0] + val));
      ab = true;
    }
    else {
      const n = Math.max(f[1], Math.min(f[2], Math.round(val)));
      if (n) (b as unknown as Record<string, number>)[f[0] as string] = n;
    }
  }
  return ab;
}

/* Steps over a frame record's balls without keeping them (the server's checks). `flags`: each ball's last flags, kept
   across the record's frames (format 2's flags are told against them). `budget`: counted as readFrameBalls counts. */
export function skipFrameBalls(r: RecReader, v: number, flags: Map<number, number>, maxBalls = 255, budget?: DecodeBudget) {
  const full = v >= RV_FULL;
  const n = r.u8();
  if (n > maxBalls) throw new Error('balls');
  budget?.take(FRAME_WORK + n);
  for (let i = 0; i < n; i++) {
    const id = r.u8();
    let f = full ? r.varint(SHORT) : r.u8();
    if (full) flags.set(id, (f = (f | 0) ^ (flags.get(id) ?? 0)));
    const keys = r.u8();
    for (let k = f & BF_AIR ? 6 : 4; k > 0; k--) r.varint();
    if (full && keys & RK_MORE) {
      let mask = r.varint(SHORT);
      while (mask > 0) {
        const bit = mask % 2;
        mask = (mask - bit) / 2;
        if (bit) {
          budget?.take(0, 1);
          r.varint();
        }
      }
    }
  }
}
