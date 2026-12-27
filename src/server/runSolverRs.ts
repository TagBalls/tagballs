import { limit } from './limits';
import { parseMap, type MapDef } from '../shared/map';
import { TEAM_RED } from '../shared/constants';
import { MOVES, SOLVER, distField, goalsOf, noPause, pauseEvery, planOf, type Pause, type SolveNode, type SolveOpts, type SolveResult } from './solverCore';
import { rustCustomNeeds } from './rustCustom';

let roomRs: WebAssembly.Module | null = null;
/* the module solves play on (null: Node's file, runSolver.ts) */
export function setSolverRoomRs(mod: WebAssembly.Module | null) {
  roomRs = mod;
}
export const solverRoomRs = () => roomRs;
/* solves begun on the module, and those that failed for want of it (no module, a map it won't open, a trap: tests) */
export const solverRsCount = { rs: 0, ts: 0 };

interface SvExports {
  memory: WebAssembly.Memory;
  room_buf(n: number): number;
  room_out(): number;
  room_out_len(): number;
  room_feats(): number;
  room_base?(): number;
  room_open(seed: number, bots: number): number;
  room_act(): number;
  room_sv_bot?(team: number): number;
  room_sv_step(keys: number): number;
  room_sv_ball(): number;
  room_sv_ghost(): number;
  room_sv_save(): number;
  room_sv_load(ix: number): number;
  room_sv_clear(): void;
  room_sv_count(): number;
  room_sv_gf?(): number;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const EBADF = 8, ENOSYS = 52;
function importsOf(mod: WebAssembly.Module, panic: (p: number, n: number) => void): WebAssembly.Imports {
  const out: Record<string, Record<string, unknown>> = {};
  for (const i of WebAssembly.Module.imports(mod)) {
    if (i.kind !== 'function') continue;
    const m = (out[i.module] ??= {});
    m[i.name] =
      i.module === 'env' && (i.name === 'room_panic' || i.name === 'brain_panic')
        ? panic
          : i.module === 'wasi_snapshot_preview1' && i.name.startsWith('fd_')
            ? () => EBADF
            : i.module === 'wasi_snapshot_preview1' && i.name === 'random_get'
              ? () => ENOSYS
              : () => {
                  throw new Error(`room_rs: ${i.module}.${i.name} is not here`);
                };
  }
  return out as WebAssembly.Imports;
}

/* a search room past the exact room's size by more than this is made afresh before a copy (its pages past the exact
   room's are lost to the copied allocator) */
const COPY_SLACK = 64 * 1048576;
/* one instance's linear memory at most: wasm32's 65,536 pages of 64 KiB (an allocation past it traps) */
const MEM_LIMIT_MB = limit('runSolverRs.MEM_LIMIT_MB');
/* room kept below the budget for what a state's expansion allocates between two checks */
const MEM_MARGIN = 64 * 1048576;

/* the solver's private room (the TypeScript solver's makeRoom settings; setRules({}): no rules) */
const SETTINGS = { timeLimitMin: 60, capLimit: 0, mercy: 0, bots: false, botLevel: 'regular', rules: {} };

/* the ball as room_sv_ball reads it */
interface SvBall {
  alive: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  carrying: number;
  air: boolean;
  caps: number;
  tick: number;
  /* the run's time when it finished this tick, else 0 */
  done: number;
}

/* One room on one instance of the module, with the solver's calls. A trap leaves it stopped: every call throws. */
class SolveRoom {
  x: SvExports;
  panic = '';
  /* (the ball, read into one record) */
  private b: SvBall = { alive: false, x: 0, y: 0, vx: 0, vy: 0, carrying: -1, air: false, caps: 0, tick: 0, done: 0 };
  private constructor(private readonly mod: WebAssembly.Module) {
    this.x = this.instance();
  }
  private instance() {
    return new WebAssembly.Instance(this.mod, importsOf(this.mod, (p, n) => void (this.panic = dec.decode(new Uint8Array(this.x.memory.buffer, p, n))))).exports as unknown as SvExports;
  }
  /* bytes of linear memory now */
  memBytes() {
    return this.x.memory.buffer.byteLength;
  }
  /* an instance with no room yet (a search room: its memory comes from the exact room's, copyFrom) */
  static blank(mod: WebAssembly.Module) {
    return new SolveRoom(mod);
  }
  /* whether the module has the solver's calls and the base */
  static fits(mod: WebAssembly.Module) {
    const names = new Set(WebAssembly.Module.exports(mod).map((e) => e.name));
    return ['room_base', 'room_sv_bot', 'room_sv_step', 'room_sv_ball', 'room_sv_save', 'room_sv_load', 'room_sv_clear', 'room_sv_ghost'].every((n) => names.has(n));
  }
  /* why the module won't solve this map (null: it will), from the base's settings: the site's gate (rustCustom.ts)
     against the module's features */
  static why(mod: WebAssembly.Module, def: MapDef, settings: Record<string, unknown>): string | null {
    const n = rustCustomNeeds({ kind: 'custom', map: def as never, settings: settings as never });
    if ('why' in n) return n.why;
    const r = new SolveRoom(mod);
    const k = r.x.room_feats();
    const feats = JSON.parse(dec.decode(new Uint8Array(r.x.memory.buffer, r.x.room_out(), k))) as string[];
    const miss = n.feats.find((f) => !feats.includes(f));
    return miss ? `the module doesn't play ${miss}` : null;
  }
  /* the TypeScript solver's makeRoom on the module: the base, the room, the scripted ball, the countdown cut, one tick. Null
     when the module has no solver calls, makes no base, or the gate refuses the map. */
  static open(mod: WebAssembly.Module, def: MapDef, seed: number): SolveRoom | null {
    if (!SolveRoom.fits(mod)) return null;
    const r = new SolveRoom(mod);
    const base = r.call(() => {
      r.put(enc.encode(JSON.stringify({ map: def, isPrivate: true, settings: SETTINGS, name: 'solve', id: 'solve', code: 'solve', region: '', seed: seed >>> 0 })));
      const n = r.x.room_base!();
      return n ? (JSON.parse(dec.decode(new Uint8Array(r.x.memory.buffer, r.x.room_out(), n))) as Record<string, unknown>) : null;
    });
    if (!base) return null;
    if (SolveRoom.why(mod, def, base.settings as Record<string, unknown>)) return null;
    r.call(() => {
      r.put(enc.encode(JSON.stringify({ map: def, base, teams: [], headless: true, name: 'solve', title: 'solve', region: '' })));
      if (r.x.room_open(seed >>> 0, 0) !== 0) throw new Error('room_rs: room_open refused the solver room');
      if (r.x.room_sv_bot!(TEAM_RED) <= 0) throw new Error('room_rs: no scripted ball');
      r.put(enc.encode(JSON.stringify({ a: 'go' })));
      r.x.room_act();
      r.x.room_sv_step(0);
    });
    return r;
  }
  /* the rule set the room plays (room_sv_gf: RoomInfo's gf, 0 none); undefined from a module without the call */
  gf(): number | undefined {
    return this.x.room_sv_gf ? this.call(() => this.x.room_sv_gf!()) : undefined;
  }
  private call<T>(f: () => T): T {
    try {
      return f();
    } catch (e) {
      if (this.panic) throw new Error(`room_rs stopped: ${this.panic}`);
      throw e;
    }
  }
  private put(d: Uint8Array) {
    const p = this.x.room_buf(d.byteLength);
    new Uint8Array(this.x.memory.buffer, p, d.byteLength).set(d);
  }
  /* this instance becomes the other's exact copy (its whole memory: every room, world and allocator in it). The copied
     allocator knows only the other's pages: grown well past them, this instance is made afresh first, so its pages
     past the other's are not lost to every later search (#solver-memory-leak) */
  copyFrom(o: SolveRoom) {
    const src = o.x.memory.buffer;
    if (this.x.memory.buffer.byteLength > src.byteLength + COPY_SLACK) {
      this.x = this.instance();
      this.panic = '';
    }
    const mem = this.x.memory;
    if (mem.buffer.byteLength < src.byteLength) mem.grow((src.byteLength - mem.buffer.byteLength) / 65536);
    new Uint8Array(mem.buffer).set(new Uint8Array(src));
  }
  /* one tick with these keys on the scripted ball: the tick */
  step(keys: number): number {
    return this.call(() => this.x.room_sv_step(keys));
  }
  /* (one record, read again by the next call) */
  ball(): SvBall {
    const dv = this.call(() => {
      this.x.room_sv_ball();
      return new DataView(this.x.memory.buffer, this.x.room_out(), 80);
    });
    const b = this.b;
    b.alive = dv.getFloat64(0, true) !== 0;
    b.x = dv.getFloat64(8, true);
    b.y = dv.getFloat64(16, true);
    b.vx = dv.getFloat64(24, true);
    b.vy = dv.getFloat64(32, true);
    b.carrying = dv.getFloat64(40, true);
    b.air = dv.getFloat64(48, true) !== 0;
    b.caps = dv.getFloat64(56, true);
    b.tick = dv.getFloat64(64, true);
    b.done = dv.getFloat64(72, true);
    return b;
  }
  /* the finished run's ghosts (runTrack.ts's, '~' between) */
  ghost(): string {
    return this.call(() => {
      const n = this.x.room_sv_ghost();
      return dec.decode(new Uint8Array(this.x.memory.buffer, this.x.room_out(), n));
    });
  }
  save(): number {
    return this.call(() => this.x.room_sv_save());
  }
  load(ix: number) {
    if (this.call(() => this.x.room_sv_load(ix)) !== 1) throw new Error('room_rs: no such solver state');
  }
  clear() {
    this.call(() => this.x.room_sv_clear());
  }
}

/* a state in the search room (its index there) */
type Node = SolveNode<number>;

/* the TypeScript solver's search, on the search room: the root is the room as it is (the exact room's copy, saved as `from`) */
function* search(r: SolveRoom, from: number, fields: ((x: number, y: number) => number)[], maxNodes: number, maxTick: number, deadline: number, spentOut = () => false, pause: Pause = noPause, memBytes = MEM_LIMIT_MB * 1048576): Generator<void, { node: Node; last: number; done: boolean; made: number; memCut: boolean } | null> {
  /* the memory budget: the instance's memory now, plus at a power of two the states' list doubling (a new block up to
     twice the old, which was made in this search), plus a margin, stays under memBytes; else the search ends as at its
     node budget (never an allocation past it: a trap) */
  const mem0 = r.memBytes();
  let memCut = false;
  const memLeft = (len: number) => {
    const m = r.memBytes();
    return m + ((len & (len - 1)) === 0 ? 2 * (m - mem0) : 0) + MEM_MARGIN <= memBytes;
  };
  const dist = (b: SvBall) => (b.carrying >= 0 ? 0 : 1000) + fields[b.carrying >= 0 ? 1 : 0](b.x, b.y);
  r.load(from);
  const b0 = r.ball();
  const t0 = b0.tick;
  const root: Node = { s: from, parent: null, move: -1, h: dist(b0), x: b0.x, y: b0.y };
  const f = (n: Node) => n.h + (SOLVER.wt * (tickOf.get(n.s)! - t0)) / 60;
  const tickOf = new Map<number, number>([[from, t0]]);
  const open: Node[] = [root];
  const up = (i: number) => {
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (f(open[j]) <= f(open[i])) break;
      [open[i], open[j]] = [open[j], open[i]];
      i = j;
    }
  };
  const take = () => {
    const top = open[0], last = open.pop()!;
    if (open.length) {
      open[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, rr = l + 1;
        let k = i;
        if (l < open.length && f(open[l]) < f(open[k])) k = l;
        if (rr < open.length && f(open[rr]) < f(open[k])) k = rr;
        if (k === i) break;
        [open[i], open[k]] = [open[k], open[i]];
        i = k;
      }
    }
    return top;
  };
  const seen = new Map<string, number>();
  let nearest = root, made = 0;
  while (open.length && made < maxNodes && Date.now() < deadline && !spentOut()) {
    yield* pause();
    const n = take();
    if (tickOf.get(n.s)! >= maxTick) continue;
    let win: { n: Node; last: number; at: number } | null = null;
    for (let mv = 0; mv < MOVES.length; mv++) {
      r.load(n.s);
      const c0 = r.ball().caps;
      let done = -1;
      let b!: SvBall;
      for (let i = 0; i < SOLVER.macro; i++) {
        r.step(MOVES[mv](i));
        b = r.ball();
        if (b.caps > c0) {
          done = i;
          break;
        }
        if (!b.alive) break;
      }
      if (done >= 0) {
        if (!win || b.tick < win.at) win = { n: { s: n.s, parent: n, move: mv, h: 0, x: 0, y: 0 }, last: done + 1, at: b.tick };
        continue;
      }
      if (!b.alive) continue;
      const key = `${Math.floor(b.x / SOLVER.key)},${Math.floor(b.y / SOLVER.key)},${b.carrying >= 0 ? 1 : 0},${Math.round(b.vx / 2)},${b.vy < -1 ? 1 : b.vy > 1 ? 2 : 0},${b.air ? 1 : 0}`;
      const was = seen.get(key);
      if (was !== undefined && was <= b.tick) continue;
      /* (the list holds the root and every state made) */
      if (!memLeft(made + 1)) {
        memCut = true;
        break;
      }
      seen.set(key, b.tick);
      const s = r.save();
      tickOf.set(s, b.tick);
      const kid: Node = { s, parent: n, move: mv, h: dist(b), x: b.x, y: b.y };
      made++;
      if (kid.h < nearest.h) nearest = kid;
      open.push(kid);
      up(open.length - 1);
    }
    if (win) return { node: win.n, last: win.last, done: true, made, memCut };
    if (memCut) break;
  }
  return nearest === root ? null : { node: nearest, last: SOLVER.macro, done: false, made, memCut };
}

/* the TypeScript solver's rollout: keys played from the exact room's state (its copy) in the search room: where the ball is after
   each macro, and whether it finishes (the keys cut there); null if it pops or doesn't finish */
function* rollout(r: SolveRoom, exact: SolveRoom, keys: number[], pause: Pause = noPause): Generator<void, { keys: number[]; at: ({ x: number; y: number } | null)[]; done: boolean } | null> {
  r.copyFrom(exact);
  const caps = r.ball().caps;
  const at: ({ x: number; y: number } | null)[] = [];
  for (let i = 0; i < keys.length; i++) {
    yield* pause();
    r.step(keys[i]);
    const b = r.ball();
    if (b.caps > caps) return { keys: keys.slice(0, i + 1), at, done: true };
    if (!b.alive) return null;
    if ((i + 1) % SOLVER.macro === 0) at.push({ x: b.x, y: b.y });
  }
  return null;
}

/* runSolver.ts solveCourseG on the module (the same tries, seeds, caps and result); null when the module won't solve
   this map (the caller's solve fails). Throws on a trap. */
export function* solveCourseRsG(mod: WebAssembly.Module, def: MapDef, opts: SolveOpts = {}): Generator<void, SolveResult | null> {
  const t0 = Date.now(), tries = opts.tries ?? 3, first = opts.seed ?? 1;
  let last: SolveResult | null = null;
  const cap = opts.maxSteps ?? Infinity;
  let steps = 0, memCut = 0;
  for (let k = 0; k < tries; k++) {
    const left = (opts.timeMs ?? 120_000) - (Date.now() - t0);
    if (left <= 0 || steps >= cap) break;
    const r = yield* solveOnceRs(mod, def, { ...opts, seed: first + k, timeMs: left, maxSteps: cap - steps });
    if (!r) {
      solverRsCount.ts++;
      return null;
    }
    if (k === 0) solverRsCount.rs++;
    last = r;
    steps += last.steps ?? 0;
    memCut += last.memCut ?? 0;
    if (last.ok) break;
    opts.log?.(`  try ${k + 1} didn't finish`);
  }
  return { ...(last ?? { ok: false, ticks: 0, keys: [], ghost: '', replans: 0, seed: first }), ms: Date.now() - t0, steps, room: 'rs', ...(memCut ? { memCut } : {}) };
}

function* solveOnceRs(mod: WebAssembly.Module, def: MapDef, opts: SolveOpts): Generator<void, SolveResult | null> {
  const t0 = Date.now();
  const width = opts.nodes ?? 200_000, maxTicks = opts.maxTicks ?? 60 * 90, seed = opts.seed ?? 1;
  const deadline = t0 + (opts.timeMs ?? 120_000);
  const cap = opts.maxSteps ?? Infinity;
  const exact = SolveRoom.open(mod, def, seed);
  if (!exact) return null;
  const searcher = SolveRoom.blank(mod);
  /* every simulated tick counts toward the cap (and a search stops when it's spent) */
  let spent = 0;
  for (const r of [exact, searcher]) {
    const step = r.step.bind(r);
    r.step = (k: number) => {
      spent++;
      return step(k);
    };
  }
  const pause = pauseEvery(() => spent);
  const log = opts.log ?? (() => {});
  const m = parseMap(def);
  const [g1, g2] = goalsOf(m, def, TEAM_RED);
  /* (the rule set the room plays, RoomInfo's gf: 0 none; a module from before room_sv_gf says nothing) */
  const gf = exact.gf();
  if (!g1.length || !g2.length) return { ok: false, ticks: 0, keys: [], ghost: '', replans: 0, seed, ms: Date.now() - t0, room: 'rs', ...(gf !== undefined ? { gf } : {}) };
  const fields = [distField(m, g1), distField(m, g2)];
  let finish: { ticks: number; ghost: string } | null = null;
  const exactStep = (k: number) => {
    exact.step(k);
    const b = exact.ball();
    if (b.done) finish = { ticks: b.done, ghost: exact.ghost() };
    return b;
  };
  const fed: number[] = [];
  let replans = 0;
  const startTick = exact.ball().tick;
  let rest: number[] = [];
  let searches = 0, memCut = 0;
  const memBytes = (opts.memMb ?? MEM_LIMIT_MB) * 1048576;
  for (;;) {
    const b = exact.ball();
    const tick = b.tick;
    if (finish || tick - startTick >= maxTicks || Date.now() >= deadline || replans >= 20000 || spent >= cap) break;
    yield* pause();
    /* popped (the plan was off): wait for the respawn, then plan from there */
    if (!exact.ball().alive) {
      fed.push(0);
      exactStep(0);
      rest = [];
      continue;
    }
    replans++;
    let plan = rest.length ? yield* rollout(searcher, exact, rest, pause) : null;
    if (!plan) {
      const ts = Date.now();
      /* (the search room as the exact room is now; its states from here) */
      searcher.copyFrom(exact);
      searcher.clear();
      const from = searcher.save();
      const r = yield* search(searcher, from, fields, width, tick + maxTicks, deadline, () => spent >= cap, pause, memBytes);
      searches++;
      if (!r) break;
      if (r.memCut) memCut++;
      const p = planOf(r);
      plan = (yield* rollout(searcher, exact, p.keys, pause)) ?? { ...p, done: false };
      log(`  search ${searches}: from tick ${tick - startTick}, ${plan.keys.length} ticks${plan.done ? ' to the finish' : ''} (${r.made} states, ${Date.now() - ts} ms${r.done ? '' : ', unfinished'}${r.memCut ? ', at the memory budget' : ''})`);
    }
    let i = 0;
    for (; i < plan.keys.length && !finish; i++) {
      yield* pause();
      fed.push(plan.keys[i]);
      const e = exactStep(plan.keys[i]);
      if (!e.alive) break;
      if ((i + 1) % SOLVER.macro === 0) {
        const want = plan.at[(i + 1) / SOLVER.macro - 1];
        if (want && Math.hypot(e.x - want.x, e.y - want.y) > 0.15) {
          i++;
          break;
        }
      }
    }
    rest = plan.keys.slice(i);
  }
  log(`  ${searches} searches, ${replans} plans`);
  searcher.clear();
  const done = finish as { ticks: number; ghost: string } | null;
  return { ok: !!done, ticks: done?.ticks ?? 0, keys: fed, ghost: done?.ghost ?? '', replans: searches, seed, ms: Date.now() - t0, steps: spent, room: 'rs', ...(gf !== undefined ? { gf } : {}), ...(memCut ? { memCut } : {}) };
}

