import { INPUT_KEYS } from './protocol';
import { decodeGhost, RUN_MAX_TICKS } from './runs';

const SOLO_LOG_V = 1;
/* the longest log checked: a run's own cap (RUN_MAX_TICKS, 10 min) plus as long again of tries before it */
export const SOLO_MAX_TICKS = 2 * RUN_MAX_TICKS;
/* the most events, and the most encoded bytes (before any work) */
const SOLO_MAX_EVENTS = 20_000;
const SOLO_MAX_BYTES = 64 * 1024;
/* the most a request body may be (the log in base64 and the fields) */
export const SOLO_MAX_BODY = 96 * 1024;
export const KIND_KEYS = 0, KIND_RESTART = 1, KIND_POP = 2;
export type SoloEvent = { t: number; k: typeof KIND_KEYS; keys: number } | { t: number; k: typeof KIND_RESTART | typeof KIND_POP };

/* the room the page plays Play alone in (pages/CoursePlay.tsx) and the verifier rebuilds (server/soloVerify.ts):
   both from this, so they are the same room */
/* The room's line when it drops an attempt at its 10 minute cap (server-rs runs.rs runs_tick: { t: 'run', s: -1, off }).
   Every other s: -1 comes with the ball put back at its start (a spawn); this one leaves the ball where it is, so a
   Restart after it still moves the ball and is counted like any other (server/soloVerify.ts, client/game/courseCore.ts). */
export const tooLong = (off: unknown) => typeof off === 'string' && off.startsWith('Too long');
export const soloRoomOpts = (def: { name: string }) => ({ isPrivate: true, name: def.name, settings: { bots: false, listed: false, teamSize: 1 } });

/* What the page sends (POST /api/solo/run) */
export interface SoloSubmit {
  /* the run token (POST /api/solo/token before the room is made: it names the room's seed and clock start) */
  token: string;
  /* the room module's build (its stamp's module hash, server/roomRsBuild.ts) */
  build: string;
  map: string;
  /* the map's content hash (shared/runs.ts mapHash) and the gravity feel the room said it plays (RoomInfo.gf) */
  hash: string;
  gf: number;
  /* the room's seed and its clock's start (ms), the token's (World replays with the token's, whatever is sent here):
     the local room's clock is t0 + its tick x 1000/60 */
  seed: number;
  t0: number;
  /* the room's tick at the finish (the log's length), the run's time the room told (ticks) */
  ticks: number;
  done: number;
  /* pauses in the room's session (lib/coursePause.ts): how many, and their time in ms (they widen the slow window) */
  pauses: number;
  pauseMs: number;
  runPauses?: number;
  log: string;
}

export class SoloLogError extends Error {
  constructor(readonly code: 'bytes' | 'events' | 'ticks' | 'kind' | 'keys' | 'order' | 'same' | 'end' | 'b64') {
    super(`bad input log: ${code}`);
  }
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export function toB64u(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '') + (i + 2 < b.length ? B64[n & 63] : '');
  }
  return s;
}
export function fromB64u(s: string, max = SOLO_MAX_BYTES): Uint8Array {
  if (typeof s !== 'string' || s.length > Math.ceil((max * 4) / 3) + 4) throw new SoloLogError('bytes');
  if (s.length % 4 === 1) throw new SoloLogError('b64');
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let o = 0, acc = 0, bits = 0;
  for (let i = 0; i < s.length; i++) {
    const v = B64.indexOf(s[i]);
    if (v < 0) throw new SoloLogError('b64');
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 255;
    }
  }
  return out.subarray(0, o);
}

function putVar(out: number[], n: number) {
  while (n >= 128) {
    out.push((n & 127) | 128);
    n = Math.floor(n / 128);
  }
  out.push(n);
}

/* events in order (each tick once per kind, key changes real changes) to the log's bytes */
export function encodeSoloLog(ev: readonly SoloEvent[]): Uint8Array {
  const out: number[] = [SOLO_LOG_V];
  let prev = 0;
  for (const e of ev) {
    putVar(out, (e.t - prev) * 4 + e.k);
    if (e.k === KIND_KEYS) putVar(out, e.keys);
    prev = e.t;
  }
  return Uint8Array.from(out);
}

/* The log's bytes to events, refusing anything a real page could not have recorded: more bytes or events than the caps,
   a tick past `maxTicks` or 0, ticks going back, the same kind twice on one tick, a key change to the keys already
   held, key bits outside INPUT_KEYS, an unknown kind, a varint over 4 bytes or cut short. Bounded: each byte read once. */
export function decodeSoloLog(b: Uint8Array, maxTicks: number): SoloEvent[] {
  if (b.length > SOLO_MAX_BYTES) throw new SoloLogError('bytes');
  if (b[0] !== SOLO_LOG_V) throw new SoloLogError('kind');
  const ev: SoloEvent[] = [];
  let i = 1, t = 0, keys = 0;
  const seen = new Set<number>();
  const getVar = () => {
    let n = 0, mul = 1;
    for (let k = 0; k < 4; k++) {
      if (i >= b.length) throw new SoloLogError('end');
      const c = b[i++];
      n += (c & 127) * mul;
      if (c < 128) return n;
      mul *= 128;
    }
    throw new SoloLogError('end');
  };
  while (i < b.length) {
    if (ev.length >= SOLO_MAX_EVENTS) throw new SoloLogError('events');
    const h = getVar();
    const k = h % 4, dt = Math.floor(h / 4);
    if (dt > 0) seen.clear();
    t += dt;
    if (t < 1 || t > maxTicks) throw new SoloLogError('ticks');
    if (k > KIND_POP) throw new SoloLogError('kind');
    if (seen.has(k)) throw new SoloLogError('order');
    seen.add(k);
    if (k === KIND_KEYS) {
      const v = getVar();
      if (v & ~INPUT_KEYS) throw new SoloLogError('keys');
      if (v === keys) throw new SoloLogError('same');
      keys = v;
      ev.push({ t, k, keys: v });
    } else ev.push({ t, k: k as typeof KIND_RESTART | typeof KIND_POP });
  }
  return ev;
}

/* The page's recorder: the keys the room played each tick (only changes kept) and the restart and pop presses */
export class SoloRecorder {
  ev: SoloEvent[] = [];
  private keys = 0;
  private last = 0;
  /* past the caps: nothing more is kept, and the run can't be checked */
  over = false;
  /* the room's tick `t` played `keys` (called after each step; a tick seen again is skipped) */
  tick(t: number, keys: number) {
    if (t <= this.last || this.over) return;
    this.last = t;
    keys &= INPUT_KEYS;
    if (keys !== this.keys) this.push({ t, k: KIND_KEYS, keys });
    this.keys = keys;
  }
  /* a restart or pop sent after tick `now` (the room has it before the next step) */
  press(now: number, k: typeof KIND_RESTART | typeof KIND_POP) {
    if (this.over) return;
    const t = now + 1;
    if (this.ev.some((e) => e.t === t && e.k === k)) return;
    this.push({ t, k });
  }
  private push(e: SoloEvent) {
    if (this.ev.length >= SOLO_MAX_EVENTS || e.t > SOLO_MAX_TICKS) {
      this.over = true;
      return;
    }
    /* (a press lands before the next tick's keys: kept in tick order) */
    let i = this.ev.length;
    while (i > 0 && this.ev[i - 1].t > e.t) i--;
    this.ev.splice(i, 0, e);
  }
  get ticks() {
    return this.last;
  }
}

/* the next room's token, asked when a run is sent, is used at the restart only while it is this fresh (ms since it
   came); older (the result card read for a while), the page asks for a new one, so the wall clock from the token is
   the room's own (server/soloRuns.ts slow) */
const TOKEN_FRESH_MS = 5000;
export const tokenFresh = (cameAt: number, now: number) => cameAt === 0 || now - cameAt < TOKEN_FRESH_MS;

/* How alike two runs' keys are: the share of the longer run's timed ticks on which both held the same keys (1 = the
   same keys every tick). Linear in the two logs' events. For reading only: a key that does nothing on a course hides
   a copy from it, so World compares paths (ghostSame) */
export const SAME_MIN = 0.98;
export const SAME_TICKS = 3;
/* How alike two runs' paths are: the share of the longer ghost's samples (every GHOST_STEP ticks of the timed run,
   shared/runs.ts) at which the balls are within SAME_PX of each other, in both directions. World holds a run SAME_MIN
   alike to another account's, times within SAME_TICKS or 2%, for staff, never refused (server/soloRuns.ts). Measured
   on the 3.3 s fixture course (scripts/solo-verify-attack2-test.ts): a copy with a key held all run that does not
   change the finish moves the ball up to 2.9 px; one key change 1 or 2 ticks off moves it under 0.5 px. Nothing in a
   run tells an honest run on the same line from a copy, so on a short course one line is everyone's: runs under
   COPY_FLOOR ticks (3 s) are not compared, and longer ones that close are held for a look. */
const SAME_PX = 4;
export const COPY_FLOOR = 180;
export function ghostSame(a: string, b: string): number {
  const ga = decodeGhost(a), gb = decodeGhost(b);
  if (!ga || !gb || ga.step !== gb.step) return 0;
  const n = Math.max(ga.xs.length, gb.xs.length), m = Math.min(ga.xs.length, gb.xs.length);
  let same = 0;
  for (let i = 0; i < m; i++) if (Math.abs(ga.xs[i] - gb.xs[i]) <= SAME_PX && Math.abs(ga.ys[i] - gb.ys[i]) <= SAME_PX) same++;
  return n ? same / n : 0;
}

const RATE_MAX = 24;
const REGULAR_MIN = 30;
export function soloFlags(ev: readonly SoloEvent[], s: number, done: number, pauses: number, pauseMs: number): string[] {
  const out: string[] = [];
  if (pauses > 0 || pauseMs > 0) out.push('paused');
  const ts = ev.filter((e) => e.k === KIND_KEYS && e.t > s && e.t <= s + done).map((e) => e.t);
  for (let a = 0, b = 0; b < ts.length; b++) {
    while (ts[b] - ts[a] >= 60) a++;
    if (b - a + 1 > RATE_MAX) {
      out.push('rate');
      break;
    }
  }
  if (ts.length >= REGULAR_MIN) {
    const gaps = ts.slice(1).map((t, i) => t - ts[i]);
    const gcd = (x: number, y: number): number => (y ? gcd(y, x % y) : x);
    if (new Set(gaps).size <= 3 || gaps.reduce(gcd) >= 2) out.push('regular');
  }
  return out;
}
