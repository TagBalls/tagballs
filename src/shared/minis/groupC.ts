/* Mini-games, group C (shared/minis/types.ts): Paint the floor, Gold rush, Herding and Memory tiles, with their maps.
 Original layouts, drawn here from a few lines each. Tilt maze isn't built: tilting the floor would need gravity that
 changes direction in the shared physics, and that's a bigger change than a mini-game should make. */
import { isDiagChar, isSolidChar, type MapDef } from '../map';
import type { Contraption } from '../simData/contraptions';
import { smoothTiles } from '../maps/builder';
import type { MiniDef } from './types';
import { crateCount, hasZone, marks, needsOf } from './needs';
import { lazyList } from '../maps/lazy';

export const C_MINIS: MiniDef[] = [
  { id: 'paint', name: 'Paint the floor', rule: 'Roll over tiles to paint them your color. Most floor wins.', learn: 'Every tile a ball rolls over turns its team’s color, over the other team’s paint too. The team with the most floor painted at the clock wins.', teams: true, secs: 50, map: 'mini-gallery' },
  { id: 'gold', name: 'Gold rush', rule: 'Grab coins and bank them in your end zone. Tag a carrier and they drop them all.', learn: 'Coins pop up round the field. Roll over one to pick it up; you carry up to five, a little slower with each. Bank them in your own end zone. Touch an enemy carrying coins and they drop every one. Most coins banked wins.', teams: true, secs: 60, map: 'mini-prospect' },
  { id: 'herd', name: 'Herding', rule: 'Push the crates into your pen. Most in your pen at the clock wins.', learn: 'Crates start in the middle of the field. Push them into your pen (your color’s end zone). The other team can push them back out. Most crates in your pen at the clock wins.', teams: true, secs: 90, map: 'mini-pasture', experimental: true },
  { id: 'memory', name: 'Memory tiles', rule: 'Watch the safe path, then cross. A wrong tile drops you back to the start.', learn: 'A safe path across the floor lights up for a few seconds, then every tile looks the same. Roll onto a wrong tile and it falls away under you: you go back to the start, and the hole stays for everyone. First across wins.', teams: false, secs: 75, map: 'mini-recall' },
];

/* ---------- shared rules ---------- */

/* Paint the floor: the tiles that take paint (every floor tile, in reading order), the same list on both sides */
export function paintCells(tiles: readonly string[]): number[] {
  const w = Math.max(...tiles.map((r) => r.length));
  const out: number[] = [];
  tiles.forEach((r, y) => {
    for (let x = 0; x < r.length; x++) {
      const c = r[x];
      if (c !== ' ' && !isSolidChar(c) && !isDiagChar(c)) out.push(y * w + x);
    }
  });
  return out;
}
/* the painted floor on the wire: 2 bits a tile (0 bare, 1 red, 2 blue) in paintCells' order, as base64 */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function unpackPaint(s: string, n: number, into?: Uint8Array): Uint8Array {
  const out = into && into.length === n ? into : new Uint8Array(n);
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i += 4) {
    const v = (k: number) => (s[i + k] === '=' || s[i + k] === undefined ? 0 : B64.indexOf(s[i + k]));
    const x = (v(0) << 18) | (v(1) << 12) | (v(2) << 6) | v(3);
    bytes.push((x >> 16) & 255);
    if (s[i + 2] !== '=') bytes.push((x >> 8) & 255);
    if (s[i + 3] !== '=') bytes.push(x & 255);
  }
  for (let i = 0; i < n; i++) out[i] = ((bytes[i >> 2] ?? 0) >> ((i & 3) * 2)) & 3;
  return out;
}

export function unpackPaint4(s: string, n: number, into?: Uint8Array): Uint8Array {
  const out = into && into.length === n ? into : new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.min(4, Number(s[i]) || 0);
  return out;
}

/* Gold rush: a carrier's top speed (a little slower with each coin), the most a ball carries, how near a coin is picked */
export const GOLD = { most: 5, per: 0.04, pick: 0.62 } as const;
export const goldSpeed = (carry: number) => (carry > 0 ? 1 - GOLD.per * Math.min(GOLD.most, carry) : undefined);
/* the state on the wire: coins on the ground [x, y, the tick it can be picked up, ...], carried by player, banked
   [red, blue] */
export type GoldData = { c: number[]; h: Record<number, number>; b: [number, number] };

export type MemoryData = { f: [number, number, number, number]; p?: number[]; o: number[]; s: number; done: number[]; g?: Record<number, number[]> };

/* ---------- maps ---------- */

/* a box of floor w × h with a wall round it; then `paint` puts tiles in */
function box(w: number, h: number, paint: (put: (x: number, y: number, c: string) => void) => void): string[] {
  const g: string[][] = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (x === 0 || y === 0 || x === w - 1 || y === h - 1 ? '#' : '.')));
  paint((x, y, c) => {
    if (x > 0 && y > 0 && x < w - 1 && y < h - 1) g[y][x] = c;
  });
  return g.map((r) => r.join(''));
}
/* the same put on the mirror image too (left to right, with red and blue swapped) */
const mirror = (w: number, put: (x: number, y: number, c: string) => void) => (x: number, y: number, c: string) => {
  put(x, y, c);
  const swap: Record<string, string> = { r: 'b', b: 'r', '[': ']', ']': '[', m: 'n', n: 'm' };
  put(w - 1 - x, y, swap[c] ?? c);
};

/* Gallery (Paint the floor): an open hall with four short wall stubs and bumpers to bounce round, boosts down the
   sides for fast strokes. 40 × 26 */
const GALLERY = () => smoothTiles(box(40, 26, (p) => {
  const put = mirror(40, p);
  for (const y of [8, 9, 16, 17]) put(12, y, '#');
  for (const x of [6, 7]) { put(x, 5, '#'); put(x, 20, '#'); }
  put(18, 7, 'O');
  put(18, 18, 'O');
  put(3, 3, 'o');
  put(3, 22, 'o');
  put(16, 12, 'o');
  put(2, 11, 'r');
  put(2, 14, 'r');
  put(4, 12, 'r');
  put(4, 13, 'r');
}), { convex: true, concave: false });

/* Prospect (Gold rush): an end zone at each end to bank in, a field between with rocks to cut round and a pair of
   boosts each way. 46 × 24 */
const PROSPECT = () => smoothTiles(box(46, 24, (p) => {
  const put = mirror(46, p);
  for (let y = 7; y <= 16; y++) for (const x of [1, 2, 3]) put(x, y, '[');
  put(6, 8, 'r');
  put(6, 15, 'r');
  put(7, 11, 'r');
  put(7, 12, 'r');
  for (const [x, y] of [[13, 5], [13, 18], [18, 10], [18, 13]]) { put(x, y, '#'); put(x + 1, y, '#'); }
  for (let y = 1; y <= 4; y++) put(9, y, '#');
  for (let y = 19; y <= 22; y++) put(9, y, '#');
  put(11, 3, 'm');
  put(11, 20, 'm');
}), { convex: true, concave: false });

/* Pasture (Herding): a pen at each end (its end zone), the crates in a flock in the middle, a few posts to snag them
   on. 42 × 26 */
const PASTURE = () => smoothTiles(box(42, 26, (p) => {
  const put = mirror(42, p);
  for (let y = 8; y <= 17; y++) for (const x of [1, 2, 3, 4]) put(x, y, '[');
  /* the pen's wings: a funnel in */
  for (let y = 4; y <= 7; y++) put(5, y, '#');
  for (let y = 18; y <= 21; y++) put(5, y, '#');
  put(8, 3, 'r');
  put(8, 22, 'r');
  put(10, 12, 'r');
  put(10, 13, 'r');
  for (const [x, y] of [[15, 6], [15, 19]]) put(x, y, '#');
  put(12, 2, 'o');
  put(12, 23, 'o');
}), { convex: true, concave: false });
/* the flock: 14 light crates in the middle */
const FLOCK: Contraption[] = [];
for (let i = 0; i < 14; i++) {
  const col = i % 2, row = Math.floor(i / 2);
  FLOCK.push({ id: `sheep${i}`, kind: 'crate', x: 20 + col * 2 + 0.5 - 0.5 * (row % 2), y: 6.5 + row * 2, angle: 0, body: { k: 'bar', w: 0.96, h: 0.96 }, mass: 0.4 });
}

/* Recall (Memory tiles): a start strip on the left, a field of tiles in the middle (the path is picked each round), and
   the far side to reach. The field's floor is plain: the game drops a wrong tile. 42 × 18 */
const RECALL_FIELD = { x: 8, y: 2, w: 26, h: 14 } as const;
const RECALL = () => box(42, 18, (put) => {
  /* walls along the field's top and bottom edges keep the strip honest: the way across is through the field */
  for (let x = 6; x <= 35; x++) { put(x, 1, '#'); put(x, 16, '#'); }
  for (let y = 4; y <= 13; y += 3) { put(2, y, y % 2 ? 'r' : 'b'); put(3, y + 1, y % 2 ? 'b' : 'r'); }
  put(38, 4, 'o');
  put(38, 13, 'o');
  /* a little to do on the far side while the others cross: bumpers and boosts, and posts on the start strip */
  put(37, 8, 'O');
  put(37, 9, 'O');
  put(40, 2, 'o');
  put(40, 15, 'o');
  for (const y of [2, 15]) put(5, y, '#');
  put(1, 2, 'O');
  put(1, 15, 'O');
});

const PALETTE_TEAMS: Record<string, number> = {};
const PALETTE = (): string[] => {
  const W = 34, H = 30, rows: string[] = [];
  for (let y = 0; y < H; y++) {
    let r = '';
    for (let x = 0; x < W; x++) {
      const edge = x === 0 || y === 0 || x === W - 1 || y === H - 1;
      const cx = x < W / 2 ? 0 : 1, cy = y < H / 2 ? 0 : 1;
      const lx = cx ? W - 1 - x : x, ly = cy ? H - 1 - y : y;
      /* stubs: an L in each quarter, a short bar on each side of the middle */
      const stub = (lx === 9 && ly >= 7 && ly <= 10) || (ly === 7 && lx >= 9 && lx <= 12) || ((x === 16 || x === 17) && (ly === 4 || ly === 5)) || ((y === 14 || y === 15) && (lx === 4 || lx === 5));
      const spawn = (lx === 2 || lx === 4) && (ly === 2 || ly === 4);
      let c = edge || stub ? '#' : '.';
      if (x === 16 && y === 14) c = 'O';
      if (spawn) {
        c = cy ? 'b' : 'r';
        if (cx !== cy) PALETTE_TEAMS[`${x},${y}`] = cy ? 4 : 3;
      }
      r += c;
    }
    rows.push(r);
  }
  return rows;
};

export const C_MAPS: MapDef[] = lazyList(() => [
  { id: 'mini-gallery', name: 'Gallery', author: 'TagBalls', mode: 'mini', mini: 'paint', description: 'Paint the floor. An open hall with stubs and bumpers to paint round.', tiles: GALLERY() },
  /* Palette (4-team games, shared/fourTeams.ts): a square hall, a team in each corner (red top left, blue bottom right,
     green top right, gold bottom left: green's and gold's spawns made theirs with MapDef.tileTeam), stubs to paint
     round and a bumper in the middle */
  { id: 'mini-palette', name: 'Palette', author: 'TagBalls', mode: 'mini', mini: 'paint', description: 'Paint the floor for four teams. A square hall, a team in each corner.', tiles: PALETTE(), tileTeam: PALETTE_TEAMS },
  { id: 'mini-prospect', name: 'Prospect', author: 'TagBalls', mode: 'mini', mini: 'gold', description: 'Gold rush. Coins in the field, a bank at each end.', tiles: PROSPECT() },
  { id: 'mini-pasture', name: 'Pasture', author: 'TagBalls', mode: 'mini', mini: 'herd', description: 'Herding. A flock of crates and a pen at each end.', tiles: PASTURE(), contraptions: FLOCK },
  { id: 'mini-recall', name: 'Recall', author: 'TagBalls', mode: 'mini', mini: 'memory', jump: true, description: 'Memory tiles. Watch the path, then cross.', tiles: RECALL(), marks: [{ k: 'field', x: RECALL_FIELD.x, y: RECALL_FIELD.y }, { k: 'field', x: RECALL_FIELD.x + RECALL_FIELD.w, y: RECALL_FIELD.y + RECALL_FIELD.h }] },
]);

/* what a map for each game needs (the editor's Check tab: shared/minis/needs.ts) and the Mode pieces it uses */
const MAP_NEEDS: Record<string, Pick<MiniDef, 'marks' | 'needs'>> = {
  paint: { needs: () => [] },
  gold: { marks: ['coin'], needs: (d) => needsOf([!hasZone(d, 1) || !hasZone(d, 2), 'Needs an end zone for each team (the banks).']) },
  herd: { needs: (d) => needsOf([!hasZone(d, 1) || !hasZone(d, 2), 'Needs a pen for each team (end zones).'], [crateCount(d) < 3, 'Needs 3 or more crates to herd (Contraptions).']) },
  memory: { marks: ['field'], needs: (d) => needsOf([marks(d, 'field') < 2, 'Needs two field corners (Mode pieces).']) },
};
for (const m of C_MINIS) Object.assign(m, MAP_NEEDS[m.id]);
