
interface AdventureNode {
  n: number;
  map: string;
  v: number | string;
  row: number;
}
export interface AdventureDef {
  hearts: number;
  start: number;
  goal: number;
  nodes: AdventureNode[];
  links: [number, number][];
}

export const ADV_LIMITS = {
  minCourses: 2,
  maxCourses: 12,
  /* exits a course */
  maxExits: 3,
  /* courses on the longest Start to Goal path (columns) */
  maxDepth: 8,
  /* courses a column */
  maxRows: 3,
  minHearts: 1,
  maxHearts: 30,
  hearts: 10,
  nameMin: 3,
  nameMax: 40,
  aboutMax: 200,
  /* node numbers 0..maxNode */
  maxNode: 99,
} as const;
/* a whole graph has at most this many links: every course's exits */
const ADV_MAX_LINKS = ADV_LIMITS.maxCourses * ADV_LIMITS.maxExits;

const ADV_MAP_RE = /^[\w.-]{1,80}$/;
const ADV_BUILTIN_V = /^h:[0-9a-z]{1,16}$/;
/* a community course's map id (built-in courses have no u- prefix) */
export const isCommunityMap = (id: string) => id.startsWith('u-');

/* ---------- reading a def ---------- */

const int = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/* The def as sent, kept to its known keys and types; null when it can't be read at all (not an object, a field of the
   wrong type, a list over its cap). Bounded before any graph work: a hostile body costs at most these caps. */
export function readDef(raw: unknown): AdventureDef | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (!int(o.hearts, -1e6, 1e6) || !int(o.start, -1e6, 1e6) || !int(o.goal, -1e6, 1e6)) return null;
  if (!Array.isArray(o.nodes) || !Array.isArray(o.links)) return null;
  /* (one over each cap still reads, so the problem says "too many" rather than "can't be read") */
  if (o.nodes.length > ADV_LIMITS.maxCourses + 1 || o.links.length > ADV_MAX_LINKS + 1) return null;
  const nodes: AdventureNode[] = [];
  for (const x of o.nodes) {
    if (!x || typeof x !== 'object') return null;
    const nd = x as Record<string, unknown>;
    if (!int(nd.n, 0, ADV_LIMITS.maxNode) || typeof nd.map !== 'string' || !ADV_MAP_RE.test(nd.map)) return null;
    const v = nd.v;
    const vOk = isCommunityMap(nd.map) ? int(v, 1, Number.MAX_SAFE_INTEGER) : typeof v === 'string' && ADV_BUILTIN_V.test(v);
    if (!vOk) return null;
    const row = nd.row === undefined ? 0 : nd.row;
    if (!int(row, 0, ADV_LIMITS.maxRows - 1)) return null;
    nodes.push({ n: nd.n, map: nd.map, v: v as number | string, row });
  }
  const links: [number, number][] = [];
  for (const l of o.links) {
    if (!Array.isArray(l) || l.length !== 2 || !int(l[0], 0, ADV_LIMITS.maxNode) || !int(l[1], 0, ADV_LIMITS.maxNode)) return null;
    links.push([l[0], l[1]]);
  }
  return { hearts: o.hearts, start: o.start, goal: o.goal, nodes, links };
}

/* ---------- the checks ---------- */

type AdvProblemCode =
  | 'shape' | 'few' | 'many' | 'hearts' | 'dupNode' | 'dupMap' | 'noStart' | 'noGoal' | 'sameEnds' | 'badLink' | 'dupLink'
  | 'links' | 'loop' | 'exits' | 'unreached' | 'deadEnd' | 'deep' | 'column';
interface AdvProblem {
  code: AdvProblemCode;
  /* the node it is about, when one */
  n?: number;
  p?: Record<string, string | number>;
  text: string;
}

const EN: Record<AdvProblemCode, string> = {
  shape: 'This map can’t be read.',
  few: 'Add at least {min} courses.',
  many: 'Up to {max} courses.',
  hearts: 'Hearts: {min} to {max}.',
  dupNode: 'Two courses share one place.',
  dupMap: '{name} is in twice.',
  noStart: 'Pick a Start course.',
  noGoal: 'Pick a Goal course.',
  sameEnds: 'Start and Goal must be different courses.',
  badLink: 'A path goes to a course that isn’t on the map.',
  dupLink: 'Two paths join the same courses.',
  links: 'Too many paths.',
  loop: 'The paths go round in a loop at {name}.',
  exits: 'Too many exits from {name} ({max} most).',
  unreached: '{name} can’t be reached from Start.',
  deadEnd: 'Goal can’t be reached from {name}.',
  deep: 'Up to {max} courses on the longest path.',
  column: 'Up to {max} courses a column.',
};
const fill = (s: string, p?: Record<string, string | number>) => (p ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in p ? String(p[k]) : m)) : s);
const prob = (code: AdvProblemCode, p?: Record<string, string | number>, n?: number): AdvProblem => ({ code, ...(n !== undefined ? { n } : {}), ...(p ? { p } : {}), text: fill(EN[code], p) });

/* Every problem with a def, as short lines for the editor (empty: it can be saved). `nameOf` names a course for the
   line (a map's name); without it the map id is used. Accepts anything: what readDef refuses is one 'shape' line. */
export function adventureProblems(raw: unknown, nameOf?: (map: string) => string | null | undefined): AdvProblem[] {
  const def = readDef(raw);
  if (!def) return [prob('shape')];
  const L = ADV_LIMITS;
  const out: AdvProblem[] = [];
  const byN = new Map<number, AdventureNode>();
  const name = (n: number) => {
    const m = byN.get(n)?.map ?? String(n);
    return (nameOf?.(m) ?? m) || m;
  };
  if (!int(def.hearts, L.minHearts, L.maxHearts)) out.push(prob('hearts', { min: L.minHearts, max: L.maxHearts }));
  if (def.nodes.length < L.minCourses) out.push(prob('few', { min: L.minCourses }));
  if (def.nodes.length > L.maxCourses) return [...out, prob('many', { max: L.maxCourses })];
  if (def.links.length > ADV_MAX_LINKS) return [...out, prob('links')];
  let dupNode = false;
  const maps = new Set<string>();
  for (const nd of def.nodes) {
    if (byN.has(nd.n)) dupNode = true;
    byN.set(nd.n, nd);
  }
  if (dupNode) return [...out, prob('dupNode')];
  for (const nd of def.nodes) {
    if (maps.has(nd.map)) out.push(prob('dupMap', { name: name(nd.n) }, nd.n));
    maps.add(nd.map);
  }
  const hasStart = byN.has(def.start), hasGoal = byN.has(def.goal);
  if (!hasStart) out.push(prob('noStart'));
  if (!hasGoal) out.push(prob('noGoal'));
  if (hasStart && hasGoal && def.start === def.goal) out.push(prob('sameEnds'));
  /* links: both ends on the map, no self link, each pair once */
  const outs = new Map<number, number[]>(), ins = new Map<number, number[]>();
  for (const n of byN.keys()) (outs.set(n, []), ins.set(n, []));
  const pairs = new Set<string>();
  let bad = false, dup = false;
  for (const [a, b] of def.links) {
    if (!byN.has(a) || !byN.has(b) || a === b) {
      bad = true;
      continue;
    }
    const k = `${a}>${b}`;
    if (pairs.has(k)) {
      dup = true;
      continue;
    }
    pairs.add(k);
    outs.get(a)!.push(b);
    ins.get(b)!.push(a);
  }
  if (bad) out.push(prob('badLink'));
  if (dup) out.push(prob('dupLink'));
  for (const [n, o] of outs) if (o.length > L.maxExits) out.push(prob('exits', { name: name(n), max: L.maxExits }, n));
  /* loops: a node left over by a topological sort sits on or behind a cycle; the line names one on a cycle */
  const order = topo(byN, outs, ins);
  if (order.length < byN.size) {
    const left = new Set([...byN.keys()].filter((n) => !order.includes(n)));
    const at = onCycle(left, ins);
    out.push(prob('loop', { name: name(at) }, at));
    return out;
  }
  /* on a Start to Goal path: reached from Start, and reaching Goal */
  if (hasStart && hasGoal && def.start !== def.goal) {
    const fromStart = reach(def.start, outs), toGoal = reach(def.goal, ins);
    for (const n of byN.keys()) {
      if (!fromStart.has(n)) out.push(prob('unreached', { name: name(n) }, n));
      else if (!toGoal.has(n)) out.push(prob('deadEnd', { name: name(n) }, n));
    }
  }
  const cols = columnsOf(def);
  if (cols.length > L.maxDepth) out.push(prob('deep', { max: L.maxDepth }));
  const full = cols.findIndex((c) => c.length > L.maxRows);
  if (full >= 0) out.push(prob('column', { max: L.maxRows, col: full + 1 }));
  return out;
}

function topo(byN: Map<number, AdventureNode>, outs: Map<number, number[]>, ins: Map<number, number[]>): number[] {
  const deg = new Map([...byN.keys()].map((n) => [n, ins.get(n)?.length ?? 0]));
  const q = [...byN.keys()].filter((n) => deg.get(n) === 0).sort((a, b) => a - b);
  const order: number[] = [];
  while (q.length) {
    const n = q.shift()!;
    order.push(n);
    for (const m of outs.get(n) ?? []) {
      deg.set(m, deg.get(m)! - 1);
      if (deg.get(m) === 0) q.push(m);
    }
  }
  return order;
}
/* a node on a cycle among `left`: every node the sort left has a way in from another left node (its count of ways in
   never reached 0), so walking back along those must repeat a node, and the first one repeated is on a cycle (walking
   forward could end on a node behind the loop) */
function onCycle(left: Set<number>, ins: Map<number, number[]>): number {
  let n = Math.min(...left);
  const seen = new Set<number>();
  while (!seen.has(n)) {
    seen.add(n);
    const prev = (ins.get(n) ?? []).find((m) => left.has(m));
    if (prev === undefined) break;
    n = prev;
  }
  return n;
}
function reach(from: number, edges: Map<number, number[]>): Set<number> {
  const seen = new Set<number>([from]);
  const stack = [from];
  while (stack.length) for (const m of edges.get(stack.pop()!) ?? []) if (!seen.has(m)) (seen.add(m), stack.push(m));
  return seen;
}

/* ---------- layout and play ---------- */

/* The map's columns, left to right: a course's column is the longest path to it from a course with no way in (Start,
   on a finished map), so every link goes right. Inside a column, by the maker's row, then node number. Nodes on a
   loop (an unfinished map) go in the first column. */
export function columnsOf(def: AdventureDef): number[][] {
  const ns = [...new Set(def.nodes.map((x) => x.n))];
  const has = new Set(ns);
  const outs = new Map<number, number[]>(ns.map((n) => [n, []]));
  const deg = new Map<number, number>(ns.map((n) => [n, 0]));
  const seenPair = new Set<string>();
  for (const [a, b] of def.links) {
    if (!has.has(a) || !has.has(b) || a === b || seenPair.has(`${a}>${b}`)) continue;
    seenPair.add(`${a}>${b}`);
    outs.get(a)!.push(b);
    deg.set(b, deg.get(b)! + 1);
  }
  const depth = new Map<number, number>(ns.map((n) => [n, 0]));
  const q = ns.filter((n) => deg.get(n) === 0);
  while (q.length) {
    const n = q.shift()!;
    for (const m of outs.get(n)!) {
      depth.set(m, Math.max(depth.get(m)!, depth.get(n)! + 1));
      deg.set(m, deg.get(m)! - 1);
      if (deg.get(m) === 0) q.push(m);
    }
  }
  /* (left on a loop: their depth stays where the sort left it; the first column) */
  for (const n of ns) if (deg.get(n)! > 0) depth.set(n, 0);
  const rowOf = new Map(def.nodes.map((x) => [x.n, x.row]));
  const cols: number[][] = [];
  for (const n of ns) (cols[depth.get(n)!] ??= []).push(n);
  return cols.map((c) => (c ?? []).sort((a, b) => (rowOf.get(a)! - rowOf.get(b)!) || a - b)).filter((c) => c.length);
}

/* The courses a player may play next: the Start before any clear, else the exits of the last course cleared that are
   not cleared yet; none once the Goal is cleared. `route` is the nodes cleared, in order. */
export function openNodes(def: AdventureDef, route: readonly number[]): number[] {
  if (!route.length) return [def.start];
  const last = route[route.length - 1];
  if (last === def.goal) return [];
  const done = new Set(route);
  const out: number[] = [];
  for (const [a, b] of def.links) if (a === last && !done.has(b) && !out.includes(b)) out.push(b);
  return out.sort((a, b) => a - b);
}

/* What a version's hash is taken over (the server hashes it with SHA-256): hearts, ends, each node's course and pinned
   version, the links; sorted, so the same graph sent in any order is one hash. Rows are layout, never in it. */
export function defHashInput(def: AdventureDef): string {
  const nodes = [...def.nodes].sort((a, b) => a.n - b.n).map((x) => `${x.n}=${x.map}@${x.v}`);
  const links = [...new Set(def.links.map(([a, b]) => `${a}>${b}`))].sort();
  return `adv1|h${def.hearts}|s${def.start}|g${def.goal}|${nodes.join(',')}|${links.join(',')}`;
}

/* ---------- a run ---------- */

export const ADV_RUN = {
  /* a try left with no log, a log the replay refuses, or a try still open when the next try, the end or the sweep
     comes: this many hearts, never a clear */
  flat: 3,
  coverSlackMs: 10_000,
  coverPauseMs: 0,
  /* the time a try with no covering log adds: its wall clock, at most this */
  wallMaxMs: 30 * 60_000,
  /* a run is kept this long from its start, then ended (the sweep, or the next request) */
  keepMs: 7 * 86_400_000,
} as const;
export const TICK_HZ = 60;

export type RunState = 'on' | 'won' | 'lost' | 'ended';
export interface RunNow {
  state: RunState;
  hearts: number;
  /* nodes cleared, in order */
  route: number[];
  /* the run's time so far (ticks): every try's, cleared or left */
  ticks: number;
  /* nodes tried since the last clear (a clean clear is a course's first try) */
  tried: number[];
}
/* How a try ended, from the replay (World) or the tab (a guest):
   - done: finished; its pops, its restarts (presses that threw an attempt away), its time (ticks, from its first set
     off, restarts included) and whether its log covered the wall clock since the token (only a covered finish is clean);
   - left: left before its goal with a log: its pops, restarts and ticks (World: the log's length or the wall clock
     less the slack, whichever is more);
   - flat: left with no log, one the replay refused, or still open when the next try, end or sweep came: its wall clock
     in ticks (capped by the caller at wallMaxMs). */
export type TryEnd =
  | { kind: 'done'; pops: number; restarts: number; ticks: number; covered: boolean }
  | { kind: 'left'; pops: number; restarts: number; ticks: number }
  | { kind: 'flat'; ticks: number };
interface TryStep {
  run: RunNow;
  /* hearts taken and given back by this try */
  lost: number;
  back: number;
  clean: boolean;
  cleared: boolean;
}

const nat = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
/* The run after a try on `node` (an open node, checked by the caller). Pure, and safe on any numbers: counts below 0
   read as 0, so nothing a page sends can give a heart. A pop or a restart costs one; leaving costs one more on top;
   flat costs ADV_RUN.flat; a clean clear (finished on the course's first try this run, no pop, no restart, its log
   covering its time) gives one back, never above the start; a finish whose log doesn't cover its time costs only its
   pops and restarts and is never clean; at 0 the run is lost, a finished course that took the last heart too. The Goal
   cleared wins it. */
export function stepRun(def: Pick<AdventureDef, 'hearts' | 'goal'>, run: RunNow, node: number, end: TryEnd): TryStep {
  const cur: RunNow = { ...run, route: [...run.route], tried: [...run.tried] };
  if (cur.state !== 'on') return { run: cur, lost: 0, back: 0, clean: false, cleared: false };
  const first = !cur.tried.includes(node);
  let lost: number, clean = false, cleared = false;
  if (end.kind === 'done') {
    lost = nat(end.pops) + nat(end.restarts);
    clean = lost === 0 && end.covered && first;
    cleared = true;
  } else if (end.kind === 'left') lost = nat(end.pops) + nat(end.restarts) + 1;
  else lost = ADV_RUN.flat;
  cur.ticks += nat(end.ticks);
  if (first) cur.tried.push(node);
  cur.hearts -= lost;
  if (cur.hearts <= 0) {
    cur.hearts = 0;
    cur.state = 'lost';
    return { run: cur, lost, back: 0, clean: false, cleared: false };
  }
  let back = 0;
  if (clean && cur.hearts < def.hearts) {
    back = 1;
    cur.hearts += 1;
  }
  if (cleared) {
    cur.route.push(node);
    cur.tried = [];
    if (node === def.goal) cur.state = 'won';
  }
  return { run: cur, lost, back, clean, cleared };
}

export function logCovers(logTicks: number, wallMs: number, _pauseMs?: number): boolean {
  return (nat(logTicks) * 1000) / TICK_HZ >= wallMs - ADV_RUN.coverSlackMs;
}
/* a try's wall clock in ticks, as a flat try adds it */
export const wallTicks = (wallMs: number) => Math.ceil((Math.min(Math.max(0, wallMs), ADV_RUN.wallMaxMs) * TICK_HZ) / 1000);
