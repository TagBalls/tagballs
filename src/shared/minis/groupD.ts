/* Mini-games, group D (shared/minis/types.ts): the ones built on things you push and smash. Hockey (the rally ball as a
 puck, on ice), Curling (ice crates slid into your house), Bowling (a lane each, light crates as pins) and Cannon wars (glass
 forts and cannons). Their maps are drawn here in code. Original layouts. */
import type { MapDef } from '../map';
import type { Contraption } from '../simData/contraptions';
import type { MiniDef } from './types';
import { crateCount, hasZone, marks, needsOf } from './needs';
import { BB_PUCK } from '../simData/boostball';
import { rallyBallOf } from '../simData/kick';
import { TICK_RATE } from '../constants';
import { lazyList } from '../maps/lazy';

export const D_MINIS: MiniDef[] = [
  { id: 'hockey', name: 'Hockey', rule: 'Knock the puck into their goal. Space beside it shoots.', learn: 'Teams. A big puck on an ice rink: knock it into the other team’s goal. Press Space beside it to shoot: the faster you come in, the harder. After a goal everyone lines up again.', teams: true, secs: 90, map: 'mini-rink' },
  { id: 'curling', name: 'Curling', rule: 'Slide stones into your house. Most stones in it wins.', learn: 'Teams. Stones slide on the ice like crates on glass. Push them into your house, the ring at the far end from your side, and knock theirs out of it. Most stones in your house at the end wins.', teams: true, secs: 90, map: 'mini-sheet', experimental: true },
  { id: 'bowling', name: 'Bowling', rule: 'Your own lane. Roll before the clock runs out. Most pins after 5 frames wins.', learn: 'Everyone for themselves, each on their own lane, all at once. Each roll you have 10 seconds: roll up and cross the line, and after the line you can’t steer. Two rolls a frame, 5 frames. A strike (all ten with the first roll) scores 10 plus your next two rolls; a spare (all ten with two) scores 10 plus your next roll. Highest total wins.', teams: false, secs: 90, map: 'mini-alley' },
  { id: 'cannons', name: 'Cannon wars', rule: 'Fire yourself through their glass. Reach their core to score.', learn: 'Teams. Each side’s core sits in a glass fort. Roll into a cannon, aim, hold Space and let go to fire. Hit glass hard and it shatters. Reach their core to score; first to 3.', teams: true, secs: 120, map: 'mini-siege', experimental: true },
];

export const bowlBoardShown = (phase: string | undefined) => phase !== 'ended';

/* Hockey's puck: the rally ball's size, but light (about two balls' weight, not eight) and slick on the ice. The room
   and the browser's prediction both make it with these (physics.ts createPuck). */
const HOCKEY_PUCK = { density: 0.55, damping: 0.3 } as const;
/* (and Boostball's big ball: shared/boostball.ts) */
/* (and Rally (small ball)'s: shared/kick.ts RALLY_SMALL) */
export const puckOpts = (def: Pick<MapDef, 'mode' | 'mini' | 'rallyBall'> | null | undefined) => (def?.mode === 'mini' && def.mini === 'hockey' ? HOCKEY_PUCK : def?.mode === 'mini' && def.mini === 'boostball' ? BB_PUCK : rallyBallOf(def));

/* ---------- map helpers ---------- */
type G = string[][];
const grid = (w: number, h: number, c = '.'): G => Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (x === 0 || y === 0 || x === w - 1 || y === h - 1 ? '#' : c)));
const rect = (g: G, x: number, y: number, w: number, h: number, c: string) => {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (g[j]?.[i] !== undefined) g[j][i] = c;
};
const rows = (g: G) => g.map((r) => r.join(''));

/* Ice Rink: 42 × 24, rounded corners, a wide goal mouth at each end (the goal is the end zone: red defends the left
   one, blue the right one), spawns either side of the middle. The middle of the rink is ice; a strip of plain floor in
   front of each goal gives a grip for shooting and saving. The puck starts on the centre spot. */
function rink(): MapDef {
  const W = 42, H = 24;
  const g = grid(W, H, 'i');
  /* rounded corners */
  for (const [x, y] of [[1, 1], [2, 1], [1, 2], [W - 2, 1], [W - 3, 1], [W - 2, 2], [1, H - 2], [2, H - 2], [1, H - 3], [W - 2, H - 2], [W - 3, H - 2], [W - 2, H - 3]]) g[y][x] = '#';
  g[1][3] = '7'; g[3][1] = '7'; g[1][W - 4] = '9'; g[3][W - 2] = '9'; g[H - 2][3] = '1'; g[H - 4][1] = '1'; g[H - 2][W - 4] = '3'; g[H - 4][W - 2] = '3';
  g[2][2] = '7'; g[2][W - 3] = '9'; g[H - 3][2] = '1'; g[H - 3][W - 3] = '3';
  /* plain floor in each end, out to the blue line */
  rect(g, 4, 4, 7, H - 8, '.');
  rect(g, W - 11, 4, 7, H - 8, '.');
  const M = 9, gy = Math.floor(H / 2) - Math.floor(M / 2);
  rect(g, 1, gy - 1, 3, 1, '#');
  rect(g, 1, gy + M, 3, 1, '#');
  rect(g, 1, gy, 2, M, '[');
  rect(g, 3, gy, 1, M, '.');
  rect(g, W - 4, gy - 1, 3, 1, '#');
  rect(g, W - 4, gy + M, 3, 1, '#');
  rect(g, W - 3, gy, 2, M, ']');
  rect(g, W - 4, gy, 1, M, '.');
  /* where each goal's frame meets the end wall: a cut, not a square corner */
  g[gy - 2][1] = '1'; g[gy + M + 1][1] = '7'; g[gy - 2][W - 2] = '3'; g[gy + M + 1][W - 2] = '9';
  for (const [x, y] of [[9, 6], [9, H - 7], [13, 11], [13, 12]]) g[y][x] = 'r';
  for (const [x, y] of [[W - 10, 6], [W - 10, H - 7], [W - 14, 11], [W - 14, 12]]) g[y][x] = 'b';
  /* two boosts along each side */
  for (const [x, y] of [[15, 3], [W - 16, 3], [15, H - 4], [W - 16, H - 4]]) g[y][x] = 'o';
  return { id: 'mini-rink', name: 'Ice Rink', author: 'TagBalls', mode: 'mini', mini: 'hockey', description: 'Hockey. A big puck on an ice rink with a goal at each end.', tiles: rows(g), marks: [{ k: 'puck', x: W / 2, y: H / 2 }] };
}

/* Sheet: 44 × 20 of ice, a house (a target ring the browser draws) near each end, eight stones down the middle line
   (crates with a light drag: they glide, and stop in a few tiles).
   Red's house is the left one, blue's the right; each team starts on the far side of its house's half. */
export const SHEET = { w: 44, h: 20, house: [[7, 10], [37, 10]] as [number, number][], r: 3.2 };
function sheet(): MapDef {
  const { w: W, h: H } = SHEET;
  const g = grid(W, H, 'i');
  for (const [x, y] of [[26, 4], [26, 15], [28, 7], [28, 12]]) g[y][x] = 'r';
  for (const [x, y] of [[17, 4], [17, 15], [15, 7], [15, 12]]) g[y][x] = 'b';
  /* bumpers at the four corners keep stones in play */
  for (const [x, y] of [[2, 2], [W - 3, 2], [2, H - 3], [W - 3, H - 3]]) g[y][x] = 'O';
  const stones: Contraption[] = [];
  for (let i = 0; i < 8; i++) stones.push({ id: `stone${i}`, kind: 'crate', x: 22, y: 3 + i * 2, angle: 0, body: { k: 'bar', w: 0.96, h: 0.96 }, mass: 1.2, damp: 0.7 });
  return { id: 'mini-sheet', name: 'Sheet', author: 'TagBalls', mode: 'mini', mini: 'curling', description: 'Curling. Slide the stones into your house at the far end.', tiles: rows(g), contraptions: stones, marks: [{ k: 'target', team: 1, x: SHEET.house[0][0], y: SHEET.house[0][1] }, { k: 'target', team: 2, x: SHEET.house[1][0], y: SHEET.house[1][1] }] };
}

/* Alley: eight lanes side by side, one per bowler (shared/minis/groupD.ts BOWL, server/minis/groupD.ts Bowling). Each
   lane is 7 wide between walls: an approach of plain floor at the bottom, the foul line, then a slick lane (ice) with a
   strip of mud each side (the gutters), ten pins in a triangle, the pit (mud) and behind a wall the pinsetter, where
   pins that are down wait out the frame. Original layout. */
export const ALLEY = {
  lanes: 8,
  /* a lane's stride: its wall and 7 tiles inside */
  stride: 8,
  w: 65,
  h: 28,
  /* the foul line (y): past it you can't steer */
  foulY: 19,
  /* where a roll starts (the middle of the lane, this far down) */
  startY: 25.5,
  /* the head pin, and the rows behind it */
  headY: 10.6,
  rowGap: 0.9,
  pinGap: 1.08,
  /* the pit starts here (mud), and the ball's past the pins once its middle is above doneY */
  pitY: 6,
  doneY: 7.2,
  /* the pinsetter: rows 1 and 2 behind the pit's wall (row 3) */
  setterY: 3,
} as const;
/* the middle of lane k */
export const laneMid = (k: number) => k * ALLEY.stride + 4.5;
/* the lane a point is in (-1: a wall) */
export const laneAt = (x: number) => {
  const k = Math.floor(x / ALLEY.stride);
  return k >= 0 && k < ALLEY.lanes && x - k * ALLEY.stride > 1 ? k : -1;
};
/* lane k's ten pin spots: the head pin first, row by row away from the bowler */
function lanePins(k: number): [number, number][] {
  const out: [number, number][] = [];
  for (let row = 0; row < 4; row++) for (let j = 0; j <= row; j++) out.push([laneMid(k) + (j - row / 2) * ALLEY.pinGap, ALLEY.headY - row * ALLEY.rowGap]);
  return out;
}
/* is this map the built-in Alley (its lanes are known); anything else bowls as one shared lane, in turns */
export const isAlley = (def: Pick<MapDef, 'id'> | null | undefined) => def?.id === 'mini-alley';

function alley(): MapDef {
  const { w: W, h: H, stride, foulY, pitY, setterY } = ALLEY;
  const g = grid(W, H, '.');
  for (let k = 0; k < ALLEY.lanes; k++) {
    const x0 = k * stride;
    /* the wall between lanes, top to bottom */
    rect(g, x0, 0, 1, H, '#');
    /* the pinsetter's wall */
    rect(g, x0 + 1, setterY, 7, 1, '#');
    /* the pit, then the lane: gutters of mud either side of the ice, up to the foul line */
    rect(g, x0 + 1, setterY + 1, 7, pitY - setterY - 1, 'u');
    rect(g, x0 + 1, pitY, 1, foulY - pitY, 'u');
    rect(g, x0 + 7, pitY, 1, foulY - pitY, 'u');
    rect(g, x0 + 2, pitY, 5, foulY - pitY, 'i');
    /* a spawn on each approach (the room places bowlers on their lane's line; teams only pick colors) */
    g[H - 2][x0 + 4] = k % 2 ? 'b' : 'r';
  }
  const pins: Contraption[] = [];
  for (let k = 0; k < ALLEY.lanes; k++) lanePins(k).forEach(([x, y], n) => pins.push({ id: `l${k}p${n}`, kind: 'crate', x, y, angle: 0, body: { k: "bar", w: 0.6, h: 0.6 }, mass: 0.35, damp: 1.6 }));
  return { id: 'mini-alley', name: 'Alley', author: 'TagBalls', mode: 'mini', mini: 'bowling', description: 'Bowling. Eight lanes, one each. Ten pins, five frames.', tiles: rows(g), contraptions: pins };
}

/* ---------- bowling's numbers and its score sheet (the server's rules and the browser's board read the same) ---------- */
export const BOWL = {
  frames: 5,
  /* a roll's clock, from being placed on the line */
  roll: 10 * TICK_RATE,
  /* held still on the line this long first */
  place: Math.round(0.4 * TICK_RATE),
  /* after the ball's done (in the pit, stopped, or the clock), pins still falling count this long */
  settle: Math.round(0.8 * TICK_RATE),
  /* stopped: slower than this (tiles/s) for this long */
  stopV: 0.35,
  stopFor: Math.round(0.4 * TICK_RATE),
  /* a pin is down once it's this far off its spot (tiles) or turned this much (radians) */
  moved: 0.55,
  turned: 0.45,
} as const;

/* where a bowler is in their game, from their rolls so far: the frame (0 to 9), the ball in it (0, 1, 2), whether the
   next roll faces a full rack, and whether the game's done */
export function bowlNext(rolls: readonly number[]): { frame: number; ball: number; fresh: boolean; done: boolean } {
  let i = 0;
  for (let f = 0; f < BOWL.frames - 1; f++) {
    if (i >= rolls.length) return { frame: f, ball: 0, fresh: true, done: false };
    if (rolls[i] >= 10) { i++; continue; }
    if (i + 1 >= rolls.length) return { frame: f, ball: 1, fresh: false, done: false };
    i += 2;
  }
  const r = rolls.slice(i), f = BOWL.frames - 1;
  if (r.length === 0) return { frame: f, ball: 0, fresh: true, done: false };
  if (r.length === 1) return { frame: f, ball: 1, fresh: r[0] >= 10, done: false };
  if (r.length === 2 && (r[0] >= 10 || r[0] + r[1] >= 10)) return { frame: f, ball: 2, fresh: r[0] >= 10 ? r[1] >= 10 : true, done: false };
  return { frame: f, ball: 0, fresh: true, done: true };
}

export function bowlSheet(rolls: readonly number[]): { marks: string[][]; run: (number | null)[]; total: number } {
  const marks: string[][] = [], run: (number | null)[] = [];
  const pin = (n: number) => (n === 0 ? '-' : String(n));
  let i = 0, sum = 0, sure = true;
  for (let f = 0; f < BOWL.frames && i < rolls.length; f++) {
    const a = rolls[i], b = rolls[i + 1], c = rolls[i + 2];
    if (f === BOWL.frames - 1) {
      const m: string[] = [];
      const r = rolls.slice(i, i + 3);
      r.forEach((n, j) => {
        const prev = j > 0 ? r[j - 1] : -1;
        /* (after a strike or a spare the rack is fresh again) */
        const fresh = j === 0 || prev === 10 || (j === 2 && r[0] !== 10 && r[0] + r[1] === 10);
        m.push(n === 10 && fresh ? 'X' : !fresh && prev + n === 10 ? '/' : pin(n));
      });
      marks.push(m);
      sum += r.reduce((x, y) => x + y, 0);
      const need = r[0] === 10 || r[0] + (r[1] ?? 0) === 10 ? 3 : 2;
      sure = sure && r.length >= need;
      run.push(sure ? sum : null);
      i += r.length;
      break;
    }
    if (a === 10) {
      marks.push(['X']);
      sum += 10 + (b ?? 0) + (c ?? 0);
      sure = sure && c !== undefined;
      i += 1;
    } else if (b === undefined) {
      marks.push([pin(a)]);
      sum += a;
      sure = false;
      i += 1;
    } else if (a + b === 10) {
      marks.push([pin(a), '/']);
      sum += 10 + (c ?? 0);
      sure = sure && c !== undefined;
      i += 2;
    } else {
      marks.push([pin(a), pin(b)]);
      sum += a + b;
      i += 2;
    }
    run.push(sure ? sum : null);
  }
  return { marks, run, total: sum };
}

/* what the room sends (MiniState.data) for Bowling: each lane in use (its bowlers in turn order, who's up, the roll's
   phase and when its clock ends), each bowler's rolls, and who's held still until when (-1: until further word) */
/* (msg: a word over the lane, Strike or Spare, and the tick it goes) */
interface BowlLane { k: number; ids: number[]; up: number; ph: 'aim' | 'roll' | 'settle' | 'done'; end: number; msg?: [string, number] }
export interface BowlData { lanes: BowlLane[]; rolls: Record<number, number[]>; hold: Record<number, number>; foul?: number }

/* Siege: 48 × 26. Each side's core (an end zone, 3 × 4) sits in a fort of glass panes; cannons in front of each fort aim
   at the other one; a few walls in the open middle. Red holds the left fort, blue the right. */
function siege(): MapDef {
  const W = 48, H = 26;
  const g = grid(W, H, '.');
  const cy = Math.floor(H / 2);
  /* cores, backed by the map's wall */
  rect(g, 1, cy - 3, 2, 7, '#');
  rect(g, W - 3, cy - 3, 2, 7, '#');
  rect(g, 3, cy - 2, 3, 4, '[');
  rect(g, W - 6, cy - 2, 3, 4, ']');
  /* the middle: two blocks and two posts */
  rect(g, 22, 4, 4, 3, '#');
  rect(g, 22, H - 7, 4, 3, '#');
  rect(g, 23, cy - 1, 2, 2, '#');
  /* spawns just outside each fort */
  for (const [x, y] of [[11, 5], [11, H - 6], [13, cy - 4], [13, cy + 3]]) g[y][x] = 'r';
  for (const [x, y] of [[W - 12, 5], [W - 12, H - 6], [W - 14, cy - 4], [W - 14, cy + 3]]) g[y][x] = 'b';
  /* cannons: two a side, aimed at the other fort */
  const pieceOpts: NonNullable<MapDef['pieceOpts']> = {};
  for (const [x, y, dir] of [[15, 7, 0], [15, H - 8, 0], [W - 16, 7, 4], [W - 16, H - 8, 4]] as [number, number, number][]) {
    g[y][x] = 'V';
    pieceOpts[`${x},${y}`] = { dir };
  }
  /* boosts toward the middle */
  for (const [x, y] of [[18, cy], [W - 19, cy]]) g[y][x] = 'o';
  /* the forts: glass all round each core, a pane a side and two on the long sides, never growing back in a round */
  const glass: Contraption[] = [];
  const pane = (id: string, x: number, y: number, angle: number, w: number) => glass.push({ id, kind: 'glass', x, y, angle, body: { k: 'bar', w, h: 0.4 }, hit: 4, regrow: 0 });
  for (const [side, fx] of [['r', 4.5], ['b', W - 4.5]] as [string, number][]) {
    /* front, top and bottom; the back is the map wall */
    const front = side === 'r' ? fx + 2.6 : fx - 2.6;
    pane(`${side}f1`, front, cy - 1.5, 90, 2.9);
    pane(`${side}f2`, front, cy + 1.5, 90, 2.9);
    pane(`${side}t`, fx, cy - 3.1, 0, 5);
    pane(`${side}b`, fx, cy + 3.1, 0, 5);
  }
  return { id: 'mini-siege', name: 'Siege', author: 'TagBalls', mode: 'mini', mini: 'cannons', description: 'Cannon wars. Two glass forts and the cannons to smash them.', tiles: rows(g), pieceOpts, contraptions: glass };
}

export const D_MAPS: MapDef[] = lazyList(() => [rink(), sheet(), alley(), siege()]);

/* what a map for each game needs (the editor's Check tab: shared/minis/needs.ts) and the Mode pieces it uses */
const MAP_NEEDS: Record<string, Pick<MiniDef, 'marks' | 'needs'>> = {
  hockey: { marks: ['puck'], needs: (d) => needsOf([!hasZone(d, 1) || !hasZone(d, 2), 'Needs a goal for each team (end zones).'], [marks(d, 'puck') < 1, 'Needs a puck spot (Mode pieces).']) },
  curling: { marks: ['target'], needs: (d) => needsOf([marks(d, 'target', 1) < 1 || marks(d, 'target', 2) < 1, 'Needs a target for each team (Mode pieces).'], [crateCount(d) < 2, 'Needs stones to slide (crates, Contraptions).']) },
  bowling: { needs: (d) => needsOf([crateCount(d) < 3, 'Needs 3 or more pins (crates, Contraptions).']) },
  cannons: { needs: (d) => needsOf([!hasZone(d, 1) || !hasZone(d, 2), 'Needs a core for each team (end zones).']) },
};
for (const m of D_MINIS) Object.assign(m, MAP_NEEDS[m.id]);
