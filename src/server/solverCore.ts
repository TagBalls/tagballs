/* The course solver's parts that need no room (runSolver.ts on the TypeScript room, runSolverRs.ts on the Rust room's
   module): its settings and moves, the distance to go, what the ball goes for, a found node back to its keys, the
   slices a long solve runs in, and Math.random seeded around a call. Moved out of runSolver.ts unchanged, so the
   solver on the Rust room imports no TypeScript room. */
import { KEY_LEFT, KEY_RIGHT, KEY_UP, TEAM_BLUE, TEAM_RED } from '../shared/constants';
import { isDiagChar, isSolidChar, type MapDef, type ParsedMap } from '../shared/map';
import { goalCellsOf, goalOn } from '../shared/goal';

const MACRO = 6;
/* the search's settings: wt, how much a second spent weighs against a tile still to go (higher: slower to search,
   closer to the best time); macro, the ticks each move is held; key, the size of a spot for "already reached" (tiles) */
export const SOLVER = { wt: 5, macro: MACRO, key: 0.5 };
const TAP = 2;
/* each move, as the keys for tick i of the macro (tapped up: pressed for the first TAP ticks, then let go, so the
   next macro can press again for the air jump) */
export const MOVES: ((i: number) => number)[] = [
  () => KEY_RIGHT,
  () => KEY_LEFT,
  () => 0,
  () => KEY_RIGHT | KEY_UP,
  () => KEY_LEFT | KEY_UP,
  () => KEY_UP,
  (i) => KEY_RIGHT | (i < TAP ? KEY_UP : 0),
  (i) => KEY_LEFT | (i < TAP ? KEY_UP : 0),
];

export interface SolveOpts {
  /* states the search may make per plan */
  nodes?: number;
  /* give up past this run time (ticks) */
  maxTicks?: number;
  seed?: number;
  /* stop searching after this long (ms); the best exact finish so far is kept */
  timeMs?: number;
  /* fresh starts (seeds seed, seed + 1, ...) when a run goes wrong */
  tries?: number;
  /* game ticks the solve may simulate, searches and the run together, every try: a cap on the work, not the clock.
     Workers' clock stands still while code runs, so timeMs never stops a solve there (dailyGen.ts uses this) */
  maxSteps?: number;
  /* an instance's linear memory at most (MB; default wasm32's 4,096): a search stops before its states would pass it
     (runSolverRs.ts MEM_LIMIT_MB) */
  memMb?: number;
  log?: (s: string) => void;
}
export interface SolveResult {
  ok: boolean;
  /* the run time (runTrack.ts) */
  ticks: number;
  /* the keys fed to the ball each tick from its spawn */
  keys: number[];
  ghost: string;
  replans: number;
  /* the Math.random seed the run was made with (replayKeys needs the same) */
  seed: number;
  ms: number;
  /* game ticks simulated */
  steps?: number;
  /* (the Rust room's solve, runSolverRs.ts) the room it ran on */
  room?: 'rs';
  /* the rule set that room played (RoomInfo's gf, room_sv_gf: 0 none; absent from a module without the call) */
  gf?: number;
  /* searches stopped at the memory budget (SolveOpts.memMb), absent when none */
  memCut?: number;
}

/* ---------- the distance to go ---------- */

/* Dijkstra from the goal cells over open cells, eight ways, where going up costs more than going down */
export function distField(m: ParsedMap, goals: [number, number][]) {
  const { w, h } = m;
  const open = (x: number, y: number) => {
    const c = m.grid[y]?.[x];
    return c !== undefined && !isSolidChar(c) && !isDiagChar(c) && c !== '*';
  };
  /* (doubles: a float32 store rounds below the queued distance and the cell would never be expanded) */
  const d = new Float64Array(w * h).fill(Infinity);
  /* a simple binary heap of [dist, cell] */
  const heap: [number, number][] = [];
  const push = (v: [number, number]) => {
    heap.push(v);
    let i = heap.length - 1;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (heap[j][0] <= heap[i][0]) break;
      [heap[i], heap[j]] = [heap[j], heap[i]];
      i = j;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let k = i;
        if (l < heap.length && heap[l][0] < heap[k][0]) k = l;
        if (r < heap.length && heap[r][0] < heap[k][0]) k = r;
        if (k === i) break;
        [heap[i], heap[k]] = [heap[k], heap[i]];
        i = k;
      }
    }
    return top;
  };
  for (const [x, y] of goals) if (open(x, y) || true) { d[y * w + x] = 0; push([0, y * w + x]); }
  while (heap.length) {
    const [dist, c] = pop();
    if (dist > d[c]) continue;
    const bx = c % w, by = (c - bx) / w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const ax = bx + dx, ay = by + dy;
      if (!open(ax, ay)) continue;
      if (dx && dy && (!open(ax, by) || !open(bx, ay))) continue;
      /* the move a → b: b is at -dy from a, so a ball at a going to b rises when dy > 0 */
      const step = dy > 0 ? 1.6 : dy < 0 ? 0.7 : 1;
      const cost = dx && dy ? Math.hypot(1, step) : dx ? 1 : step;
      const nd = dist + cost;
      if (nd < d[ay * w + ax]) {
        d[ay * w + ax] = nd;
        push([nd, ay * w + ax]);
      }
    }
  }
  /* the distance at a point: between the four nearest cell centres, closed cells left out */
  return (x: number, y: number) => {
    const fx = x - 0.5, fy = y - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    let sum = 0, wsum = 0, best = Infinity;
    for (const [cx, cy] of [[x0, y0], [x0 + 1, y0], [x0, y0 + 1], [x0 + 1, y0 + 1]]) {
      const v = d[cy * w + cx];
      if (cx < 0 || cy < 0 || cx >= w || cy >= h || !Number.isFinite(v)) continue;
      const k = (1 - Math.abs(fx - cx)) * (1 - Math.abs(fy - cy));
      sum += v * k;
      wsum += k;
      best = Math.min(best, v);
    }
    return wsum > 0 ? sum / wsum : best;
  };
}

/* what the ball goes for: the flag to grab, then home (capture the flag), or the neutral flag, then the goal (`m` the
   map parsed as the room has it, `def` the room's map) */
export function goalsOf(m: ParsedMap, def: MapDef, team: number) {
  const cells = (pred: (f: ParsedMap['features'][number]) => boolean) => m.features.filter(pred).map((f) => [Math.floor(f.cx), Math.floor(f.cy)] as [number, number]);
  /* Reach the goal (shared/goal.ts): the goal's cells are the way and the end (a touch is the run's finish) */
  if (goalOn(def)) {
    const g = goalCellsOf(def, m.w, m.h).map((k) => [k % m.w, Math.floor(k / m.w)] as [number, number]);
    return [g, g];
  }
  if (def.mode === 'nf') {
    const goal = def.scoreIn === 'own' ? team : team === TEAM_RED ? TEAM_BLUE : TEAM_RED;
    return [cells((f) => f.type === 'flag' && f.team === 0), cells((f) => f.type === 'endzone' && f.team === goal)];
  }
  return [cells((f) => f.type === 'flag' && f.team !== team && f.team !== 0), cells((f) => f.type === 'flag' && f.team === team)];
}

/* ---------- a found plan ---------- */

export interface SolveNode<S> {
  s: S;
  parent: SolveNode<S> | null;
  move: number;
  h: number;
  x: number;
  y: number;
}

/* a found node back to its keys per tick and where the ball should be after each macro */
export function planOf<S>(r: { node: SolveNode<S>; last: number }) {
  const moves: SolveNode<S>[] = [];
  for (let n: SolveNode<S> | null = r.node; n && n.move >= 0; n = n.parent) moves.unshift(n);
  const keys: number[] = [], at: ({ x: number; y: number } | null)[] = [];
  moves.forEach((n, j) => {
    const len = j === moves.length - 1 ? r.last : SOLVER.macro;
    for (let i = 0; i < len; i++) keys.push(MOVES[n.move](i));
    at.push(j === moves.length - 1 ? null : { x: n.x, y: n.y });
  });
  return { keys, at };
}

/* ---------- Math.random seeded ---------- */

/* Slices (snapstop): the solver's work can run in slices of SLICE_STEPS simulated ticks, so a long check (dailyGen.ts
   checkStepSliced) gives way to everything else in its isolate between slices. On Cloudflare, objects of this script
   can share an isolate: a check of 60,000 ticks (4 to 5 s of CPU) run in one go froze every room beside it (under
   wrangler dev, all of them, World too). The sync calls run the same generator to the end, with the same result.
   A slice must be shorter than a room's tick: a room runs once between slices and sends one snapshot a wake, so at
   200 ticks (18 to 50 ms under workerd) its players got 16 to 42 snapshots a second while a check ran; 50 ticks is
   4 to 5 ms there. */
export const SLICE_STEPS = 50;
export type Pause = () => Generator<void, void>;
export function* noPause(): Generator<void, void> {}
/* a pause every SLICE_STEPS of `spent()` */
export function pauseEvery(spent: () => number): Pause {
  let mark = 0;
  return function* () {
    if (spent() - mark < SLICE_STEPS) return;
    mark = spent();
    yield;
  };
}
/* a generator to the end, at once */
export function runSync<T>(g: Generator<void, T>): T {
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}
/* a generator in slices, waiting (a macrotask) between them */
export async function runSliced<T>(g: Generator<void, T>, wait: () => Promise<void> = () => new Promise((r) => setTimeout(r, 0))): Promise<T> {
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
    await wait();
  }
}
