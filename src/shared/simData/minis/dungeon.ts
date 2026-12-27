/* The data in dungeon.ts that the page draws with, the editor checks with and map publish cleans with
, moved here unchanged. It imports no sim code (no Box2D, no physics step, no room);
   dungeon.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import type { MapDef } from '../../map';
import type { MapObject } from '../../objects';
import type { Track } from '../../movers';
import type { MiniDef } from '../../minis/types';
import { DT, POWER, TICK_RATE } from '../../constants';
import type { ParsedMap } from '../../map';
import { spikeTouch } from '../../hazards';
import { layerView } from '../../mapLayers';
import { SAW_GRACE, sawAt, type StateFn, type TrapIx } from '../../traps';
import { lazyList } from '../../maps/lazy';

export type FoeKind = 'grub' | 'spitter' | 'brute' | 'nest' | 'warden' | 'stoneback';

/* ---------- the layouts ---------- */

/* a room: its floor (inclusive tiles), where a fallen player comes back, the door cells that open when it's cleared,
   and what's waiting in it */
interface DgRoom { x0: number; y0: number; x1: number; y1: number; start: [number, number]; exit: [number, number][]; foes: { k: FoeKind; x: number; y: number }[] }

function grid(w: number, h: number) {
  const g = Array.from({ length: h }, () => Array<string>(w).fill('#'));
  const fill = (x0: number, y0: number, x1: number, y1: number, c: string) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[y][x] = c;
  };
  return { g, fill, set: (x: number, y: number, c: string) => (g[y][x] = c), rows: () => g.map((r) => r.join('')) };
}

/* The top-down dungeon, 64 × 44: seven rooms, a door out of each that opens when it's cleared. */
const TD_ROOMS: DgRoom[] = [
  { x0: 1, y0: 29, x1: 13, y1: 42, start: [4.5, 35.5], exit: [[14, 35], [14, 36]], foes: [{ k: 'grub', x: 9.5, y: 32.5 }, { k: 'grub', x: 10.5, y: 39.5 }, { k: 'grub', x: 11.5, y: 36 }] },
  { x0: 15, y0: 29, x1: 29, y1: 42, start: [16.5, 35.5], exit: [[22, 28], [23, 28]], foes: [{ k: 'grub', x: 23.5, y: 31.5 }, { k: 'grub', x: 27.5, y: 34.5 }, { k: 'grub', x: 26.5, y: 40.5 }, { k: 'grub', x: 21.5, y: 36.5 }, { k: 'spitter', x: 27.5, y: 30.5 }] },
  { x0: 15, y0: 12, x1: 29, y1: 27, start: [22.5, 26.5], exit: [[30, 19], [30, 20]], foes: [{ k: 'brute', x: 22.5, y: 14.5 }, { k: 'grub', x: 17.5, y: 20.5 }, { k: 'grub', x: 27.5, y: 20.5 }, { k: 'spitter', x: 16.5, y: 13.5 }, { k: 'spitter', x: 28.5, y: 13.5 }] },
  { x0: 31, y0: 12, x1: 45, y1: 27, start: [32.5, 19.5], exit: [[38, 28], [39, 28]], foes: [{ k: 'nest', x: 33.8, y: 13.8 }, { k: 'nest', x: 43.2, y: 25.8 }, { k: 'spitter', x: 43.5, y: 13.5 }, { k: 'spitter', x: 38.5, y: 20 }, { k: 'grub', x: 33.5, y: 25.5 }] },
  { x0: 31, y0: 29, x1: 45, y1: 42, start: [38.5, 30.5], exit: [[46, 35], [46, 36]], foes: [{ k: 'brute', x: 34.5, y: 36.5 }, { k: 'brute', x: 43.5, y: 39.5 }, { k: 'spitter', x: 44, y: 30.5 }, { k: 'spitter', x: 32.5, y: 41.5 }, { k: 'grub', x: 38.5, y: 35.5 }, { k: 'grub', x: 40.5, y: 40.5 }] },
  { x0: 47, y0: 29, x1: 62, y1: 42, start: [48.5, 35.5], exit: [[54, 28], [55, 28]], foes: [{ k: 'nest', x: 60.8, y: 40.8 }, { k: 'brute', x: 55.5, y: 35.5 }, { k: 'spitter', x: 61.5, y: 30.5 }, { k: 'spitter', x: 49.5, y: 41.5 }, { k: 'grub', x: 52.5, y: 31.5 }, { k: 'grub', x: 58.5, y: 37.5 }, { k: 'grub', x: 54.5, y: 40.5 }] },
  { x0: 47, y0: 1, x1: 62, y1: 27, start: [54.5, 26.5], exit: [], foes: [{ k: 'warden', x: 54.5, y: 9.5 }] },
];

function buildDungeon(): MapDef {
  const W = 64, H = 44;
  const { fill, set, rows } = grid(W, H);
  for (const r of TD_ROOMS) fill(r.x0, r.y0, r.x1, r.y1, '.');
  for (const r of TD_ROOMS) for (const [x, y] of r.exit) set(x, y, 'd');
  /* start: two of each color's spawns */
  set(3, 33, 'r'); set(3, 38, 'r'); set(5, 34, 'b'); set(5, 37, 'b');
  /* the den: spike patches */
  for (const [x, y] of [[20, 33], [21, 33], [24, 38], [25, 38], [19, 40], [27, 37]]) set(x, y, '*');
  /* the nest room: four pillars to hide behind */
  for (const [x, y] of [[35, 16], [41, 16], [35, 23], [41, 23]]) fill(x, y, x + 1, y + 1, '#');
  /* the spike maze */
  for (const [x, y] of [[35, 32], [36, 32], [40, 35], [41, 35], [40, 36], [35, 40], [36, 40], [43, 33], [33, 37]]) set(x, y, '*');
  /* the antechamber: a wall stub */
  fill(54, 33, 55, 34, '#');
  /* the boss hall: pillars and spiked corners */
  for (const [x, y] of [[50, 7], [58, 7], [50, 19], [58, 19]]) fill(x, y, x + 1, y + 1, '#');
  for (const [x, y] of [[47, 1], [48, 1], [47, 2], [62, 1], [61, 1], [62, 2]]) set(x, y, '*');
  /* a heal-free run: no powerup orbs; saws ride tracks in the saw hall and the antechamber */
  const tracks: Track[] = [
    { id: 'sa', pts: [[16.5, 17.5], [28.5, 17.5]], speed: 3 },
    { id: 'sb', pts: [[28.5, 23.5], [16.5, 23.5]], speed: 3 },
    { id: 'sc', pts: [[50.5, 31.5], [59.5, 31.5], [59.5, 40.5], [50.5, 40.5]], loop: true, speed: 2.5 },
  ];
  const objects: MapObject[] = [
    { id: 'saw1', kind: 'saw', x: 16.5, y: 17.5, angle: 0, params: { track: 'sa' } },
    { id: 'saw2', kind: 'saw', x: 28.5, y: 23.5, angle: 0, params: { track: 'sb' } },
    { id: 'saw3', kind: 'saw', x: 50.5, y: 31.5, angle: 0, params: { track: 'sc' } },
  ];
  return {
    id: 'mini-dungeon',
    name: 'Dungeon',
    author: 'TagBalls',
    mode: 'mini',
    mini: 'dungeon',
    description: 'Seven rooms, a door out of each once it is clear, and the Warden at the end.',
    tiles: rows(),
    tracks,
    objects,
    game: { teamSize: 2 },
  } as MapDef;
}

function buildArena(): MapDef {
  const W = 46, H = 24;
  const { fill, set, rows } = grid(W, H);
  fill(1, 1, 44, 21, '.');
  /* side ledges */
  fill(2, 17, 6, 17, '#');
  fill(39, 17, 43, 17, '#');
  /* phase platforms (button walls the fight switches): d starts solid, D starts open */
  fill(13, 14, 17, 14, 'd');
  fill(28, 14, 32, 14, 'd');
  fill(7, 11, 11, 11, 'D');
  fill(34, 11, 38, 11, 'D');
  fill(16, 18, 20, 18, 'D');
  fill(25, 18, 29, 18, 'D');
  /* a crumbling bridge up top */
  fill(18, 8, 27, 8, '÷');
  set(3, 21, 'r'); set(5, 21, 'r'); set(4, 21, 'b'); set(6, 21, 'b');
  const tracks: Track[] = [{ id: 'lift', pts: [[14, 11.2], [31, 11.2]], speed: 2.5 }];
  const objects: MapObject[] = [{ id: 'mp', kind: 'platform', x: 14, y: 11.2, angle: 0, w: 3, h: 0.4, params: { track: 'lift' } }];
  return {
    id: 'mini-bossfight',
    name: 'Stoneback’s pit',
    author: 'TagBalls',
    mode: 'mini',
    mini: 'bossfight',
    gravity: 11,
    gravityStyle: 'nimble',
    description: 'A side-view boss fight. Jump on its back, jump its shock waves, and watch for falling rocks.',
    tiles: rows(),
    tracks,
    objects,
    game: { teamSize: 2 },
  } as MapDef;
}

/* ---------- the games ---------- */

export const DG_MINIS: MiniDef[] = [
  {
    id: 'dungeon',
    name: 'Dungeon',
    rule: 'Clear each room to open the door. Space strikes, F or click shoots.',
    learn: 'Co-op, 1 to 4 players (bots fill in as allies). Space dashes and hurts whatever you hit; F or a click fires a bolt. Clear a room and its door opens. Kills give XP: each level adds health and damage. Grab what drops: gold, heal, damage up, speed up, shield. Spikes and saws hurt and push you back. Fall and you come back at the room’s start; everyone down at once costs a life. Beat the Warden to win.',
    teams: false,
    secs: 120,
    map: 'mini-dungeon',
    players: '1 to 4, co-op',
    noParty: true,
    coop: true,
    experimental: true,
  },
  {
    id: 'bossfight',
    name: 'Boss fight',
    rule: 'Jump on its back to hurt it. When it’s dazed, strike it.',
    learn: 'A side-view boss fight, co-op. Stoneback slams (jump its shock waves), fires volleys, charges the length of the pit and drops rocks (watch the shadows). Land on its back to hurt it; when it charges into a wall it’s dazed, and Space or bolts hurt it double. At two thirds the platforms move; at one third lava rises.',
    teams: false,
    secs: 120,
    map: 'mini-bossfight',
    gravity: true,
    players: '1 to 4, co-op',
    noParty: true,
    coop: true,
    experimental: true,
  },
];
export const DG_MAPS: MapDef[] = lazyList(() => [buildDungeon(), buildArena()]);

/* the numbers, the run's state on the wire, the pure sums and the layouts (pure: moved from minis/dungeon.ts, delete-patch-a2) */
/* ---------- numbers ---------- */

/* foes travel in the snapshot as balls with these ids (players are numbered from 1; the puck and egg are 250, 251) */
const FOE_ID0 = 200;
const FOE_IDS = 48;
export const isFoeId = (id: number) => id >= FOE_ID0 && id < FOE_ID0 + FOE_IDS;

export const DG = {
  hero: {
    hp: 100,
    dmg: 12,
    /* per level: more health and harder hits */
    lvHp: 15,
    lvDmg: 3,
    /* hit, then safe for a moment */
    safe: Math.round(0.75 * TICK_RATE),
  },
  /* Space: a dash (the Dash powerup's own burst, so prediction is exact) that hurts what it touches for this many ticks
     after the press, with this much reach past touching; you can't be hurt while it lasts */
  strike: { ticks: 14, reach: 0.3, knock: 9 },
  /* F or a click: a bolt */
  bolt: { speed: 15, radius: 0.18, share: 0.6, rest: 24, life: 2 * TICK_RATE },
  /* a foe's shot */
  shot: { radius: 0.24 },
  /* lives for the whole party: everyone down at once spends one; none left, the run is over */
  lives: 3,
  /* loot: picked up this close, gone after this long */
  loot: { reach: 0.85, life: 30 * TICK_RATE, heal: 30, dmg: 4, spd: 0.1, spdMax: 3, shield: 40 },
  /* XP to the next level */
  xpFor: (lv: number) => 20 + 15 * (lv - 1),
  /* gravity arena: a stomp's bounce (tiles/s up) */
  stompUp: 13,
  /* lava: hurts this much this often */
  lava: { dmg: 14 },
  /* spikes and saws: this share of your most health, a push off it (tiles/s away from it), then safe this long */
  hazard: { share: 0.35, knock: 8, safe: TICK_RATE },
} as const;
/* r: radius (tiles); hp; speed: top speed as a share of a ball's; touch: contact damage; xp; gold; dens: density */
export const FOES: Record<FoeKind, { name: string; r: number; hp: number; speed: number; touch: number; xp: number; gold: number; dens: number; boss?: boolean }> = {
  grub: { name: 'Grub', r: 0.4, hp: 26, speed: 0.72, touch: 8, xp: 4, gold: 1, dens: 1 },
  spitter: { name: 'Spitter', r: 0.42, hp: 20, speed: 0.55, touch: 5, xp: 6, gold: 2, dens: 1 },
  brute: { name: 'Brute', r: 0.62, hp: 80, speed: 0.5, touch: 10, xp: 14, gold: 4, dens: 1.6 },
  nest: { name: 'Nest', r: 0.72, hp: 70, speed: 0, touch: 0, xp: 16, gold: 5, dens: 40 },
  warden: { name: 'The Warden', r: 1.25, hp: 520, speed: 0.45, touch: 15, xp: 0, gold: 40, dens: 3, boss: true },
  stoneback: { name: 'Stoneback', r: 1.5, hp: 420, speed: 0.35, touch: 15, xp: 0, gold: 40, dens: 4, boss: true },
};
/* a charge's top speed (a share of a ball's), and the shots */
const CHARGE = { brute: 2.4, warden: 2.2, stoneback: 1.45 } as const;

/* foe states: 0 moving, 1 winding up (the telegraph), 2 charging, 3 stunned, 4 recovering */
export const FS_WIND = 1, FS_CHARGE = 2, FS_STUN = 3;

/* ---------- on the wire (MiniState.data) ---------- */

/* a foe: its id and kind, health, state since s0 until su, and for a charge or a shot its way (dx, dy); a: the boss's
   attack ('ring' 'charge' 'summon' 'wave' 'slam' 'volley' 'rocks') */
export interface DgFoe { id: number; k: FoeKind; hp: number; mx: number; s: number; s0: number; su: number; dx?: number; dy?: number; a?: string }
/* a player in the run: health and its most, level, XP and the next level's, gold, kills, deaths, damage, speed ups,
   shield, safe until (tick) */
interface DgHero { hp: number; mx: number; lv: number; xp: number; nx: number; g: number; k: number; d: number; dmg: number; spd: number; sh: number; inv: number }
/* a shot: from (x, y) along (dx, dy) at `sp` tiles/s from tick `at`, up to `max` tiles; by: the player's id (a bolt)
   or 0 (a foe's) */
interface DgShot { n: number; x: number; y: number; dx: number; dy: number; at: number; sp: number; max: number; by: number }
type LootKind = 'gold' | 'heal' | 'dmg' | 'spd' | 'shield';
interface DgLoot { n: number; k: LootKind; x: number; y: number; v?: number; at: number }
/* a shock wave: along the floor at y from x (dir ±1), or a ring (dir 0) from (x, y); sp tiles/s from `at`, up to max */
interface DgWave { n: number; x: number; y: number; dir: number; at: number; sp: number; max: number }
/* a rock: falls from (x, y0) from tick `at` (after its warning) to `y1` */
interface DgRock { n: number; x: number; y0: number; y1: number; at: number }
/* lava: its top goes from y0 to y1 between ticks at and at + dur */
interface DgLava { y0: number; y1: number; at: number; dur: number }
interface DgEnd { won: boolean; ticks: number; kills: number; gold: number; deaths: number; room: number }

export interface DungeonData {
  /* the room the party is in (0 first), how many, cleared */
  room: number;
  rooms: number;
  lives: number;
  /* the run's first tick */
  t0: number;
  foes: DgFoe[];
  heroes: Record<number, DgHero>;
  shots: DgShot[];
  loot: DgLoot[];
  waves: DgWave[];
  rocks: DgRock[];
  boss?: { id: number; name: string; hp: number; mx: number; ph: number; stun: boolean };
  lava?: DgLava;
  end?: DgEnd;
}

/* a hero's top speed share (speed ups) */
export const heroSpeed = (h: DgHero | undefined) => (h ? 1 + DG.loot.spd * h.spd : undefined);
/* a foe's top speed share on a tick (charging, from its state's ticks, so prediction runs it the same) */
export function foeSpeed(f: DgFoe, tick: number): number {
  if (f.s === FS_CHARGE && tick >= f.s0 && tick < f.su) return CHARGE[f.k as keyof typeof CHARGE] ?? 1;
  return FOES[f.k].speed || 0.001;
}
/* a strike is on: the first DG.strike.ticks ticks after a dash (its rest counts down from POWER.dashCooldown) */
export const striking = (dashCd: number) => dashCd > POWER.dashCooldown - DG.strike.ticks;
/* where a shot is on a tick, and whether it's spent (the wall, or a bolt's life) */
export function shotAt(s: DgShot, tick: number): { x: number; y: number; done: boolean } {
  const n = Math.max(0, tick - s.at);
  const d = Math.min(s.max, (n * s.sp) / TICK_RATE);
  const life = s.by ? DG.bolt.life : 6 * TICK_RATE;
  return { x: s.x + s.dx * d, y: s.y + s.dy * d, done: d >= s.max || n >= life };
}
/* a wave's front: its x (along the floor) or radius (a ring), and whether it's done */
export function waveAt(w: DgWave, tick: number): { d: number; done: boolean } {
  const d = (Math.max(0, tick - w.at) * w.sp) / TICK_RATE;
  return { d: Math.min(d, w.max), done: d >= w.max };
}
const ROCK_G = 26;
export function rockAt(r: DgRock, tick: number): { y: number; falling: boolean; done: boolean } {
  if (tick < r.at) return { y: r.y0, falling: false, done: false };
  const t = (tick - r.at) * DT;
  const y = r.y0 + 0.5 * ROCK_G * t * t;
  return { y: Math.min(y, r.y1), falling: y < r.y1, done: y >= r.y1 };
}
export function lavaTop(l: DgLava | undefined, tick: number): number {
  if (!l) return Infinity;
  if (tick <= l.at) return l.y0;
  const k = Math.min(1, (tick - l.at) / l.dur);
  return l.y0 + (l.y1 - l.y0) * k;
}
/* a stomp: a ball falling (vy before the step, down positive) lands on a foe's top half. Both sides use it for the
   bounce (prediction for your own ball), the server for the damage. */
export function stompOn(px: number, py: number, pvy: number, pr: number, fx: number, fy: number, fr: number): boolean {
  if (pvy < 1.5) return false;
  const dx = px - fx, dy = py - fy;
  if (dy > -fr * 0.45) return false;
  return dx * dx + dy * dy < (pr + fr + 0.12) ** 2;
}

/* Spikes and saws don't pop in the Dungeon: they hurt (the server) and push you off (both sides, by this one rule, so
   prediction agrees). What a ball at (x, y), radius r, on layer l touches at tick t, and its centre. */
export function hazardAt(map: ParsedMap, ix: TrapIx | null, t: number, st: StateFn | undefined, x: number, y: number, r: number, l: number): { x: number; y: number; cause: 'spike' | 'saw' } | null {
  const v = layerView(map, l);
  for (let cy = Math.floor(y - r - 1); cy <= Math.floor(y + r + 1); cy++) for (let cx = Math.floor(x - r - 1); cx <= Math.floor(x + r + 1); cx++) {
    if (cx < 0 || cy < 0 || cx >= map.w || cy >= map.h) continue;
    for (const i of v.byCell[cy * map.w + cx] ?? []) {
      const f = map.features[i];
      if (f.type === 'spike' && !f.hole && spikeTouch(x, y, r, f.cx, f.cy)) return { x: f.cx, y: f.cy, cause: 'spike' };
    }
  }
  for (const S of ix?.saws ?? []) {
    if (S.l !== l) continue;
    const [sx, sy] = sawAt(S, t, st);
    if ((x - sx) ** 2 + (y - sy) ** 2 < (r + S.r - SAW_GRACE) ** 2) return { x: sx, y: sy, cause: 'saw' };
  }
  return null;
}
/* the push off a hazard: at least DG.hazard.knock away from its centre (what it already had along that way, if more) */
export function hazardKnock(vx: number, vy: number, bx: number, by: number, hx: number, hy: number): [number, number] {
  let nx = bx - hx, ny = by - hy, l = Math.hypot(nx, ny);
  if (l < 1e-6) {
    nx = -vx;
    ny = -vy;
    l = Math.hypot(nx, ny);
    if (l < 1e-6) [nx, ny, l] = [0, -1, 1];
  }
  nx /= l;
  ny /= l;
  const vn = vx * nx + vy * ny, k = DG.hazard.knock;
  return vn >= k ? [vx, vy] : [vx + (k - vn) * nx, vy + (k - vn) * ny];
}

