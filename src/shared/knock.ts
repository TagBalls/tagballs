import { TICK_RATE } from './constants';
import { isVoidChar, type MapDef } from './map';
import { ruleValue, type Rules } from './rules';
import { knockOffEdge } from './knockEdge';
import { KNOCK_SMOOTH_LIVE } from './knockSmoothLive';

export const KNOCK_MINI = 'knockout';

export const KNOCK = {
  /* holding still before a round's go, and the pause after one */
  hold: Math.round(1.5 * TICK_RATE),
  gap: Math.round(2.5 * TICK_RATE),
  /* ticks a ball's centre may stay over the void before it drops: at top speed (6.25 tiles/s) a two-tile gap takes 19,
     a three-tile one 29, so two rolls over and three needs a rope */
  fall: 24,
  /* crumbling edges: the first ring goes this long into a round, then one more ring every shrinkEvery */
  shrinkAt: 20 * TICK_RATE,
  shrinkEvery: 3 * TICK_RATE,
  /* the void creeps in on every map: from creepAt into a round, one more ring of the platform's edge counts as void
     every creepEvery (a warning glow creepWarn before), so a round always ends */
  creepAt: 35 * TICK_RATE,
  creepEvery: 3 * TICK_RATE,
  creepWarn: TICK_RATE,
  /* after the clock, the final round gets at most this long */
  finalCap: 90 * TICK_RATE,
  /* the camera's box: the arena plus this much void round it (tiles) */
  margin: 2.5,
  /* Sumo (MapDef.sumo): a longer still moment on the marks before each round (the 3-2-1), the void creeping in sooner
     and faster, and best of 5 */
  sumo: { hold: 3 * TICK_RATE, creepAt: 8 * TICK_RATE, creepEvery: Math.round(1.2 * TICK_RATE), wins: 3 },
} as const;

export const isSumoDef = (def: Pick<MapDef, 'mode' | 'sumo'> | null | undefined) => !!def && def.mode === 'knock' && !!def.sumo;
/* the creep's step for this map */
export const creepEveryOf = (def: Pick<MapDef, 'mode' | 'sumo'> | null | undefined) => (isSumoDef(def) ? KNOCK.sumo.creepEvery : KNOCK.creepEvery);

/* phase 'go': a round is on (balls hold still until start); 'gap': it's over, a short pause before the next. out: balls
   out this round, in order. wins: rounds won by player. won: the last round's winner (a player id; teams: wonTeam).
   edge: the tick the crumbling edge starts to go (0: no crumbling floor); creep: the tick the void starts creeping in */
export interface KnockState {
  k: 'knock';
  round: number;
  phase: 'go' | 'gap';
  start: number;
  until: number;
  out: number[];
  wins: Record<number, number>;
  won?: number;
  wonTeam?: number;
  teams?: boolean;
  last?: boolean;
  edge?: number;
  creep?: number;
  /* Sumo (MapDef.sumo) */
  sumo?: boolean;
}

/* a map of this game: the main mode, or the mini-game */
export const isKnockDef = (def: Pick<MapDef, 'mode' | 'mini'> | null | undefined) => !!def && (def.mode === 'knock' || (def.mode === 'mini' && def.mini === KNOCK_MINI));

type Grid = { grid: string[][]; w: number; h: number };
/* over the void here: empty space, or off the map */
export function knockVoid(m: Grid, x: number, y: number): boolean {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= m.w || cy >= m.h) return true;
  return isVoidChar(m.grid[cy][cx]);
}

/* How deep each tile is in the arena, in the rings the creeping void takes: 1 goes first, then 2, ... (0: void). Rings
   are ovals round the middle of the arena's box, its shape kept, so outlying islands go before the middle one and the
   last ball standing is in the middle. Per map. */
const depths = new WeakMap<object, Uint16Array>();
/* the rings' oval: its middle, half sizes and how many rings (per map) */
interface KnockOval { cx: number; cy: number; ax: number; ay: number; rings: number }
const ovals = new WeakMap<object, KnockOval | null>();
export function knockOval(m: Grid): KnockOval | null {
  const had = ovals.get(m);
  if (had !== undefined) return had;
  const box = knockArena(m);
  let o: KnockOval | null = null;
  if (box) {
    const k = KNOCK.margin;
    const x0 = box.x0 + k, x1 = box.x1 - k, y0 = box.y0 + k, y1 = box.y1 - k;
    const ax = Math.max(1, (x1 - x0) / 2), ay = Math.max(1, (y1 - y0) / 2);
    o = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, ax, ay, rings: Math.ceil(Math.min(ax, ay)) };
  }
  ovals.set(m, o);
  return o;
}
/* (smooth rings, KNOCK_SMOOTH_LIVE: the void has crept in to here once (1 - r) · rings < level, r the oval radius at the
   point itself, so each ring's inner edge is a true oval) */
function knockCrept(m: Grid, x: number, y: number, level: number): boolean {
  const o = knockOval(m);
  if (!o || !level) return false;
  const dx = (x - o.cx) / o.ax, dy = (y - o.cy) / o.ay;
  return (1 - Math.sqrt(dx * dx + dy * dy)) * o.rings < level;
}
export function knockDepth(m: Grid): Uint16Array {
  const had = depths.get(m);
  if (had) return had;
  const W = m.w, H = m.h, d = new Uint16Array(W * H);
  const o = knockOval(m);
  if (o) {
    const { cx, cy, ax, ay, rings } = o;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (isVoidChar(m.grid[y][x])) continue;
      const r = Math.hypot((x + 0.5 - cx) / ax, (y + 0.5 - cy) / ay);
      d[y * W + x] = Math.max(1, 1 + Math.floor((1 - r) * rings));
    }
  }
  depths.set(m, d);
  return d;
}
/* how many rings the void has crept in at tick t (creep: KnockState.creep, 0 none) */
export const creepLevel = (creep: number | undefined, t: number, every: number = KNOCK.creepEvery) => (!creep || t < creep ? 0 : 1 + Math.floor((t - creep) / every));
/* over the void here, counting the rings it has crept in (KNOCK_SMOOTH_LIVE: by the smooth edge and smooth rings) */
export function knockVoidAt(m: Grid, x: number, y: number, level: number): boolean {
  if (KNOCK_SMOOTH_LIVE) return knockOffEdge(m, x, y) || knockCrept(m, x, y, level);
  if (knockVoid(m, x, y)) return true;
  if (!level) return false;
  const v = knockDepth(m)[Math.floor(y) * m.w + Math.floor(x)];
  return v > 0 && v <= level;
}

/* the arena's box (every tile that isn't void) with KNOCK.margin round it, for the camera */
export function knockArena(m: Grid): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    if (isVoidChar(m.grid[y][x])) continue;
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x + 1 > x1) x1 = x + 1;
    if (y + 1 > y1) y1 = y + 1;
  }
  if (!Number.isFinite(x0)) return null;
  const k = KNOCK.margin;
  return { x0: x0 - k, y0: y0 - k, x1: x1 + k, y1: y1 + k };
}

/* the custom rules (rules.ts 'Mode' group) */
/* (Sumo: best of 5 unless the host picked) */
export const knockWins = (r: Rules | undefined, sumo = false) => (sumo && r?.knockWins === undefined ? KNOCK.sumo.wins : ruleValue(r, 'knockWins'));

/* what a map for this mode still needs (the editor's Check tab, map.ts validation): void round the floor */
export function knockNeeds(def: Pick<MapDef, 'tiles'>): string[] {
  const rows = def.tiles;
  let voidNext = 0, floor = 0;
  for (let y = 0; y < rows.length; y++) for (let x = 0; x < rows[y].length; x++) {
    const c = rows[y][x];
    if (c === ' ' || c === '#') continue;
    floor++;
    const n = [rows[y - 1]?.[x], rows[y + 1]?.[x], rows[y][x - 1], rows[y][x + 1]];
    if (n.some((v) => v === ' ')) voidNext++;
  }
  const out: string[] = [];
  if (floor < 60) out.push('Knockout needs a platform: 60 floor tiles or more.');
  if (voidNext < 12) out.push('Knockout needs void (empty space) round the platform to fall into.');
  return out;
}
