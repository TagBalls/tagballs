import type { MapDef } from '../shared/map';
import { encodeGhost, GHOST_STEP, mapHash, RUN_MAX_TICKS, type GhostPoint } from '../shared/runs';
import { decodeSoloLog, fromB64u, KIND_KEYS, KIND_POP, KIND_RESTART, SoloLogError, SOLO_MAX_TICKS, soloRoomOpts, tooLong, type SoloEvent, type SoloSubmit } from '../shared/soloLog';
import { RS_MAP_ENGINE, RsRoom, TICK_MS, localGameSpec, rsBaseFor, rsBaseRefused } from './rsRoom';

export type SoloVerdict =
  | { ok: true; done: number; start: number; ticks: number; ghost: string; state: string; ms: number; first: number; pops: number; restarts: number }
  | { ok: false; code: string; why: string; ms: number };

const no = (code: string, why: string, t0: number): SoloVerdict => ({ ok: false, code, why, ms: Date.now() - t0 });
const enc = new TextEncoder();
const RESTART = JSON.stringify({ t: 'runRestart' });
const POP = JSON.stringify({ t: 'selfPop' });
/* (the page's echo of a counted ping, every 5 s from any open page: a sign of a player there, msgs.rs on_message, so a
   wait of 12 min or more before a run never moves the runner to watching in one and not the other, idle.rs LONG. Its
   `at` matches no probe, so it changes nothing else, floods.rs pq_echo) */
const PQ = JSON.stringify({ t: 'pq', at: 0 });
const PQ_TICKS = 300;

/* FNV-1a 32 over the bytes, hex: the room's last snapshot, for the cross-machine check */
function fnv(b: Uint8Array, h = 0x811c9dc5) {
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193) >>> 0;
  return h;
}

/* Replays `s` on `mod` (the build `build` names) over `def` (the server's copy). Checks before any work: the build,
   the map and its hash, the numbers' ranges, the log's caps and alphabet. */
export type SoloVerifyOpts = { partial?: boolean };
export function verifySolo(mod: WebAssembly.Module | null, build: string, def: MapDef | null, s: SoloSubmit, opts?: SoloVerifyOpts): SoloVerdict {
  const t0 = Date.now();
  if (!mod || !build) return no('engine', 'The checker is not ready.', t0);
  if (s.build !== build) return no('build', 'Update and try again.', t0);
  if (!def) return no('map', 'Unknown map.', t0);
  if (mapHash(def) !== s.hash) return no('hash', 'The map changed.', t0);
  const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  const partial = opts?.partial === true;
  if (!int(s.ticks, 1, SOLO_MAX_TICKS) || (!partial && (!int(s.done, 1, RUN_MAX_TICKS) || s.done > s.ticks)) || !int(s.seed, 1, 0xffffffff) || !int(s.t0, 0, 2 ** 46) || !int(s.gf, 0, 99)) return no('fields', 'Bad run.', t0);
  let ev: SoloEvent[];
  try {
    ev = decodeSoloLog(fromB64u(s.log), s.ticks);
  } catch (e) {
    return no('log', e instanceof SoloLogError ? e.message : 'bad input log', t0);
  }
  const spec = localGameSpec({ map: def, ...soloRoomOpts(def) });
  const base = rsBaseFor(mod, { ...spec, seed: s.seed, t0: s.t0 });
  if (!base) return no('room', 'The room would not open this map.', t0);
  if (rsBaseRefused(base)) return no('room', RS_MAP_ENGINE, t0);
  let room: RsRoom;
  try {
    room = new RsRoom(mod, { map: def, base, name: spec.id, title: spec.name }, { seed: s.seed });
  } catch {
    return no('room', 'The room would not open this map.', t0);
  }
  try {
    const clock = (tick: number) => s.t0 + tick * TICK_MS;
    room.now(clock(0));
    const c = room.connect({ name: 'You' });
    if (!('id' in c)) return no('room', 'The room would not seat the runner.', t0);
    const conn = c.id;
    let gf = -1, start = -1, done = 0, doneAt = 0, ei = 0, keys = 0, me = -1, fresh = false;
    /* (adventures: the first set off, later set offs, and the runner's pops: alive one tick, not the next) */
    let first = -1, restarts = 0, pops = 0, wasAlive = false, going = false;
    const pts: GhostPoint[] = [];
    let last: GhostPoint = { x: 0, y: 0, hide: false };
    const frame = new Uint8Array(5);
    const read = (tick: number) => {
      for (const f of room.take(conn)) {
        if (typeof f !== 'string') continue;
        if (gf < 0 && f.startsWith('{"t":"init"')) gf = Number((JSON.parse(f) as { room?: { gf?: number } }).room?.gf ?? 0);
        if (!f.includes('"t":"run"')) continue;
        const m = JSON.parse(f) as { t: string; s?: number; done?: number; off?: string };
        if (typeof m.s === 'number' && m.s >= 0) {
          if (first < 0) first = m.s;
          going = true;
          start = m.s;
          pts.length = 0;
          fresh = true;
        } else if (m.s === -1 && !tooLong(m.off)) going = false;
        if (typeof m.done === 'number' && !done) {
          going = false;
          done = m.done;
          doneAt = tick;
        }
      }
    };
    read(0);
    for (let tick = 1; tick <= s.ticks; tick++) {
      const at = clock(tick - 1);
      room.now(at);
      for (; ei < ev.length && ev[ei].t === tick; ei++) {
        const e = ev[ei];
        if (e.k === KIND_KEYS) keys = e.keys;
        else {
          if (e.k === KIND_RESTART && going && wasAlive) restarts++;
          room.input(conn, e.k === KIND_POP ? POP : RESTART);
        }
      }
      if (tick % PQ_TICKS === 0) room.input(conn, PQ);
      /* (a page that never lags: one key frame a tick, its sequence the tick: lossy.rs plays it on this step) */
      frame[0] = 0x11;
      frame[1] = tick & 255;
      frame[2] = (tick >> 8) & 255;
      frame[3] = keys & 255;
      frame[4] = (keys >> 8) & 255;
      room.input(conn, frame);
      room.step(at);
      read(tick);
      const balls = room.balls().balls;
      const b = me < 0 ? balls.find((x) => !x.bot) : balls.find((x) => x.id === me);
      if (!b) return no('room', 'The runner left the room.', t0);
      me = b.id;
      if ((b.keys & 0xfff) !== keys) return no('keys', 'The room did not play the logged keys.', t0);
      if (wasAlive && !b.alive) pops++;
      wasAlive = b.alive;
      /* the ghost, as the room samples it (runs.rs run_sample: where the ball is, or hidden where it last was) */
      if (fresh) {
        /* (the run's first point: where it set off, runs.rs run_go) */
        fresh = false;
        last = { x: b.x, y: b.y, hide: false };
        pts.push(last);
      }
      if (start >= 0 && !done) {
        const p: GhostPoint = b.alive && b.placed ? { x: b.x, y: b.y, hide: false } : { ...last, hide: true };
        if ((tick - start) % GHOST_STEP === 0) pts.push(p);
        last = p;
      } else if (done && doneAt === tick && (tick - start) % GHOST_STEP === 0) pts.push(b.alive && b.placed ? { x: b.x, y: b.y, hide: false } : { ...last, hide: true });
      if (done) break;
    }
    if (!partial) {
      if (!done) return no('finish', 'The replay did not reach the finish.', t0);
      if (doneAt !== s.ticks) return no('tick', 'The replay finished on another tick.', t0);
      if (done !== s.done) return no('time', 'The replay timed it differently.', t0);
    }
    if (gf !== s.gf) return no('feel', 'Another gravity feel.', t0);
    const end = done ? doneAt : s.ticks;
    const state = (fnv(room.body(), fnv(enc.encode(`${end}:${done}:${start}`))) >>> 0).toString(16).padStart(8, '0');
    return { ok: true, done, start, ticks: end, ghost: encodeGhost(pts), state, ms: Date.now() - t0, first, pops, restarts };
  } catch (e) {
    return no('trap', `The room stopped: ${room.panic || (e as Error)?.message || e}`.slice(0, 200), t0);
  } finally {
    room.close();
  }
}
