import { TICK_RATE } from './constants';
import type { FeatS } from './movers';

export const SPIKE_Y = '£', SPIKE_B = '¢', SPIKE_G = '¥';
export const SW_FLOOR = '¡', SW_PRESS = '¿', SW_TIMER = '©';
const SPIKE_BLOCK_CHARS = SPIKE_Y + SPIKE_B + SPIKE_G;
const SWITCH_CHARS = SW_FLOOR + SW_PRESS + SW_TIMER;
export const SPIKE_TILE_CHARS = SPIKE_BLOCK_CHARS + SWITCH_CHARS;
/* 0 yellow (always out), 1 blue, 2 green */
const SPIKE_COL: Record<string, 0 | 1 | 2> = { [SPIKE_Y]: 0, [SPIKE_B]: 1, [SPIKE_G]: 2 };
/* the defaults, in seconds: a block's flicker before its spikes come out; a timer's blue and green time and phase */
export const SPIKE_DEFAULTS = { warn: 0.5, blue: 3, green: 3, phase: 0 } as const;
/* how far the spikes stand out of the block (drawn), and how near its face a ball's edge pops */
export const SPIKE_OUT = 0.16, SPIKE_HIT = 0.06;
/* ticks the spikes take to go in (safe from the first) and to come out after the flicker (drawn) */
const SPIKE_RETRACT = 8, SPIKE_EXTEND = 4;
/* ticks after a swap before a switch can swap again (two balls can't strobe it) */
export const SW_REST = 30;
/* a press switch: how near its face a ball's edge counts as a hit; a floor switch: how far in from its edge the ball's
   centre must be */
const SW_PRESS_TOUCH = 0.07, SW_FLOOR_INSET = 0.12;
/* a hard-hit switch: the least speed (tiles/s) along the contact normal that presses it; a timed yellow block's
   defaults (seconds out, in) */
const SW_HIT_SPEED = 4;
export const YELLOW_DEFAULTS = { on: 2, off: 2, phase: 0 } as const;

type Ticks = number;
const T = (s: number) => Math.round(s * TICK_RATE);
const mod = (a: number, b: number) => ((a % b) + b) % b;

type BMode = { k: 'out' } | { k: 'timed'; on: Ticks; off: Ticks; phase: Ticks } | { k: 'wired'; inv: boolean };
export interface RSpikeBlock { n: number; l: number; x: number; y: number; col: 0 | 1 | 2; warn: Ticks; mode: BMode; feat?: number }
export interface RSwitch { n: number; l: number; x: number; y: number; kind: 'floor' | 'press' | 'timer'; hit: boolean }
export interface SpikeSys {
  /* the on/off feature (its index in the map's features) */
  feat: number;
  blocks: RSpikeBlock[];
  switches: RSwitch[];
  /* the timer switch's clock (the first one on the map), ticks */
  timer: { blue: Ticks; green: Ticks; phase: Ticks } | null;
  /* any switch a ball can flip: the room decides the state, so prediction waits for its word before showing a pop */
  pressable: boolean;
  /* any yellow block with a mode (timed or wired): drawing and sound look for them only then */
  moving: boolean;
  /* blocks by l * w * h + y * w + x */
  blockAt: Map<number, number>;
  w: number;
  h: number;
}
/* the settings this reads (a TrapOpt's) */
interface Opt { on?: number; off?: number; phase?: number; warn?: number; mode?: string; inv?: boolean }

/* The map's spike blocks and switches from each layer's grid (traps.ts buildTraps). The feature is made by `addFeat`
   (on the first piece's cell), only when there is a switch or a blue or green block. Null when there are none. */
/* need: a laser or spike trap follows the state, so there is one even with no block or switch (blue stays out) */
export function buildSpikes(views: { grid: string[][] }[], w: number, h: number, optsOf: (l: number, x: number, y: number) => Opt, need: boolean,
  addFeat: (x: number, y: number, l: number) => number): SpikeSys | null {
  const blocks: RSpikeBlock[] = [], switches: RSwitch[] = [];
  let timer: SpikeSys['timer'] = null;
  views.forEach((v, l) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const c = v.grid[y]?.[x];
      if (!c || !SPIKE_TILE_CHARS.includes(c)) continue;
      const o = optsOf(l, x, y);
      if (c in SPIKE_COL) {
        const col = SPIKE_COL[c];
        let warn = Math.max(0, T(o.warn ?? SPIKE_DEFAULTS.warn)), mode: BMode = { k: 'out' };
        if (!col && o.mode === 'timed') {
          const on = Math.max(1, T(o.on ?? YELLOW_DEFAULTS.on)), off = Math.max(1, T(o.off ?? YELLOW_DEFAULTS.off));
          warn = Math.min(warn, off);
          mode = { k: 'timed', on, off, phase: T(o.phase ?? 0) };
        } else if (!col && o.mode === 'wired') mode = { k: 'wired', inv: !!o.inv };
        blocks.push({ n: blocks.length, l, x, y, col, warn, mode });
      } else {
        const kind = c === SW_FLOOR ? 'floor' : c === SW_PRESS ? 'press' : 'timer';
        switches.push({ n: switches.length, l, x, y, kind, hit: kind === 'press' && o.mode === 'hit' });
        if (kind === 'timer' && !timer) timer = { blue: Math.max(1, T(o.on ?? SPIKE_DEFAULTS.blue)), green: Math.max(1, T(o.off ?? SPIKE_DEFAULTS.green)), phase: T(o.phase ?? SPIKE_DEFAULTS.phase) };
      }
    }
  });
  if (!blocks.length && !switches.length && !need) return null;
  const blockAt = new Map<number, number>();
  for (const B of blocks) blockAt.set(B.l * w * h + B.y * w + B.x, B.n);
  const first = switches[0] ?? blocks[0] ?? { x: 0, y: 0, l: 0 };
  const feat = switches.length || need || blocks.some((B) => B.col) ? addFeat(first.x, first.y, first.l) : -1;
  return { feat, blocks, switches, timer, pressable: switches.some((S) => S.kind !== 'timer'), moving: blocks.some((B) => B.mode.k !== 'out'), blockAt, w, h };
}

/* Which color is out at tick t (1 blue, 2 green) and the tick it last changed (-Infinity: not since the start). A
   replay of a tick before the latest swap the state says sees the color before it. */
export function spikeColor(sys: SpikeSys, t: number, st?: (i: number) => FeatS | undefined): [1 | 2, number] {
  const s = sys.feat >= 0 ? st?.(sys.feat) : undefined;
  let green = (s?.s ?? 0) & 1, since = s?.u ?? 0;
  if (s && s.u > 0 && t < s.u) {
    green ^= 1;
    since = -Infinity;
  }
  const C = sys.timer;
  if (C) {
    const k = mod(t + C.phase, C.blue + C.green), inGreen = k >= C.blue;
    if (inGreen) green ^= 1;
    const b = t - (inGreen ? k - C.blue : k);
    if (b > since) since = b;
  }
  return [green ? 2 : 1, since];
}
/* A color's stage at tick t: 0 in (safe), 1 flickering before it comes out (safe), 2 out (pops), 3 going in (safe). */
export function colorStage(col: number, warn: number, out: number, since: number, t: number): 0 | 1 | 2 | 3 {
  const d = t - since;
  if (col === out) return d < warn ? 1 : 2;
  return d < SPIKE_RETRACT ? 3 : 0;
}
/* A yellow block's stage and how long it has been in it (ticks; Infinity: always): timed, out for `on`, flickering the
   last `warn` of its in time, going in SPIKE_RETRACT; wired, out (inv: in) until a linked button is held, flickering
   `warn` after the change that brings it out. */
function yellowStage(B: RSpikeBlock, t: number, st?: (i: number) => FeatS | undefined): [0 | 1 | 2 | 3, number] {
  const M = B.mode;
  if (M.k === 'timed') {
    const cyc = M.on + M.off, k = mod(Math.floor(t) + M.phase, cyc);
    if (k < M.on) return [2, k];
    if (k >= cyc - B.warn) return [1, k - (cyc - B.warn)];
    return k - M.on < SPIKE_RETRACT ? [3, k - M.on] : [0, k - M.on];
  }
  if (M.k === 'wired') {
    const s = B.feat !== undefined ? st?.(B.feat) : undefined, held = s?.s === 1, since = s?.u ?? 0;
    const d = t - since;
    if (held === M.inv) return since > 0 && d < B.warn ? [1, d] : [2, since > 0 ? d - B.warn : Infinity];
    return since > 0 && d < SPIKE_RETRACT ? [3, d] : [0, d];
  }
  return [2, Infinity];
}
export function blockStage(sys: SpikeSys, B: RSpikeBlock, t: number, st?: (i: number) => FeatS | undefined): 0 | 1 | 2 | 3 {
  if (!B.col) return yellowStage(B, t, st)[0];
  const [out, since] = spikeColor(sys, t, st);
  return colorStage(B.col, B.warn, out, since, t);
}
/* (drawing) how far a block's spikes stand out, 0 to 1, and whether they flicker */
export function blockLift(sys: SpikeSys, B: RSpikeBlock, t: number, st?: (i: number) => FeatS | undefined): number {
  if (!B.col) {
    const [s, d] = yellowStage(B, t, st);
    return s === 0 ? 0 : s === 1 ? 0.22 : s === 2 ? Math.min(1, 0.22 + (0.78 * (d + 1)) / SPIKE_EXTEND) : Math.max(0, 1 - d / SPIKE_RETRACT);
  }
  const [out, since] = spikeColor(sys, t, st);
  const d = t - since, s = colorStage(B.col, B.warn, out, since, t);
  if (s === 0) return 0;
  if (s === 1) return 0.22;
  if (s === 2) return Math.min(1, 0.22 + (0.78 * (d - B.warn + 1)) / SPIKE_EXTEND);
  return Math.max(0, 1 - d / SPIKE_RETRACT);
}
/* the squared gap from a point to a tile's square (0 inside it) */
function boxGap2(x: number, y: number, bx: number, by: number): number {
  const dx = Math.max(x - bx, 0, bx - x - 1), dy = Math.max(y - by, 0, by - y - 1);
  return dx * dx + dy * dy;
}
/* Does a block's spikes reach a ball at (bx, by) of radius r? (ignores the stage) */
const blockTouch = (B: RSpikeBlock, bx: number, by: number, r: number) => boxGap2(B.x, B.y, bx, by) < (r + SPIKE_HIT) ** 2;
/* The block whose spikes pop this ball at tick t, if any. sure: nothing a ball may have changed since the state was
   sent decides it (yellow, or a map whose only switch is a timer), so prediction may show it at once. */
export function spikeBlockHit(sys: SpikeSys, t: number, st: ((i: number) => FeatS | undefined) | undefined, bx: number, by: number, r: number, l: number): { B: RSpikeBlock; sure: boolean } | null {
  const W = sys.w, base = l * W * sys.h;
  for (let y = Math.floor(by - r - 1); y <= Math.floor(by + r + 1); y++) for (let x = Math.floor(bx - r - 1); x <= Math.floor(bx + r + 1); x++) {
    if (x < 0 || y < 0 || x >= W || y >= sys.h) continue;
    const n = sys.blockAt.get(base + y * W + x);
    if (n === undefined) continue;
    const B = sys.blocks[n];
    if (!blockTouch(B, bx, by, r) || blockStage(sys, B, t, st) !== 2) continue;
    return { B, sure: B.mode.k !== 'wired' && (!B.col || !sys.pressable) };
  }
  return null;
}
/* Is a ball pressing a switch? Floor: its centre on the tile, rolling (not in the air). Press: touching the block while
   in the air (top-down: a jump into it) or, on a gravity map, under it and moving up (dy: how far it moved this tick,
   negative is up). A hard-hit one: touching it from any side while its velocity before the step (vx, vy) meets the
   block at SW_HIT_SPEED or more along the normal from the block's nearest point. */
export function switchTouch(S: RSwitch, gravity: boolean, bx: number, by: number, r: number, inAir: boolean, dy: number, vx = 0, vy = 0): boolean {
  if (S.kind === 'floor') {
    if (inAir) return false;
    const e = SW_FLOOR_INSET;
    return bx > S.x + e && bx < S.x + 1 - e && by > S.y + e && by < S.y + 1 - e;
  }
  if (S.kind !== 'press' || boxGap2(S.x, S.y, bx, by) > (r + SW_PRESS_TOUCH) ** 2) return false;
  if (S.hit) return hitSpeed(S.x, S.y, bx, by, vx, vy) >= SW_HIT_SPEED;
  if (!gravity) return inAir;
  return by > S.y + 1 && bx > S.x - 0.2 && bx < S.x + 1.2 && dy < -0.002;
}
/* how fast a ball at (bx, by) moving (vx, vy) closes on the tile at (sx, sy), along the normal from the tile's nearest
   point to the ball's centre (0 for a centre on or in it) */
function hitSpeed(sx: number, sy: number, bx: number, by: number, vx: number, vy: number): number {
  const nx = bx - Math.min(Math.max(bx, sx), sx + 1), ny = by - Math.min(Math.max(by, sy), sy + 1);
  const d = Math.sqrt(nx * nx + ny * ny);
  return d < 1e-9 ? 0 : -(vx * nx + vy * ny) / d;
}
/* The state after a swap by switch n: the other color, and who did it. */
export const swappedBy = (s: number, n: number) => ((s & 1) ^ 1) | ((n + 1) << 1);
/* (drawing) the switch that made the latest swap, and when; -1 if none */
export function lastSwap(sys: SpikeSys, st?: (i: number) => FeatS | undefined): { n: number; u: number } {
  const s = sys.feat >= 0 ? st?.(sys.feat) : undefined;
  return s && s.s >> 1 ? { n: (s.s >> 1) - 1, u: s.u } : { n: -1, u: 0 };
}
