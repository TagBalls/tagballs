/* Honeycomb: a built-in gravity level (Reach the goal, everyone on their own), the medium one of three.
   One idea: sticky walls. Touch the honey and you hold still, your jumps come back (the pips fill), and up alone
   kicks you off it, up and away. Taught (a chimney over the comb floor: falling costs seconds), tested (a chimney
   jumped into over spikes, then a cell too wide for one kick: kick, then the air jump the honey gave back), twisted
   (slick honey that slows a fall but won't hold you, over spikes: no resting). The finale leaves the hive: a kick
   off the last post and an air jump onto the goal ledge in the open. A narrow slick shaft at the left climbs
   straight past story 2 for those who never stop. Classic rolling gravity at 11; no powerups or props. Coins are
   optional (the HUD counts them). The scripted runs that prove it clears: scripts/levels-test.ts.

   Built in stories from the bottom; heights are tiles above the comb floor. Every honey wall's lowest tile is plain
   wax, so a ball jumping up under one never hangs from its underside, and the low doors under them are 2 tiles high, so
   a kick off the far wall from the floor reaches the honey. */
import type { MapDef } from '../map';
import { encPts, q, type ArtItem, type Pt } from '../mapArt';
import { Half } from './builder';
import { once } from './lazy';

const W = 40, H = 92;
/* the comb floor's wall row: its top is height 0 */
const B = H - 2;
/* a tile `k` tiles up (its bottom at height k) */
const row = (k: number) => B - 1 - k;

function honeycomb(): MapDef {
  const h = new Half(W, H);
  h.rect(W - 1, 0, 1, H);
  /* a column of tile `c` at x over heights a..b */
  const col = (x: number, a: number, b: number, c = '#') => {
    for (let k = a; k <= b; k++) h.set(x, row(k), c);
  };
  /* a honey (or slick) wall at x over heights a..b, its lowest tile plain wax */
  const honey = (x: number, a: number, b: number, c = '&') => {
    col(x, a, a);
    col(x, a + 1, b, c);
  };
  /* a floor whose top is at height `top`, from x0 to x1 */
  const floor = (x0: number, x1: number, top: number, c = '#') => h.rect(x0, row(top - 1), x1 - x0 + 1, 1, c);
  const block = (x0: number, x1: number, a: number, b: number) => {
    for (let x = x0; x <= x1; x++) col(x, a, b);
  };
  const spikes = (x0: number, x1: number, top: number) => {
    for (let x = x0; x <= x1; x++) h.set(x, row(top), '*');
  };

  h.rect(1, B, W - 2, 1);

  /* ---- story 1 (0-16): the comb floor; chimney 1 (gap 4) through a low door; the slick side shaft at the left ---- */
  honey(26, 2, 16);
  col(31, 0, 16, '&');
  block(32, 38, 0, 16);
  /* the side shaft (gap 2, slick), x 2-3, a door under its right wall; it runs up to story 3, its left wall a little
     higher so the climb comes out to the right */
  col(4, 2, 33, '$');
  col(1, 0, 37, '$');
  floor(5, 25, 17);
  floor(31, 38, 17);

  /* ---- story 2 (17-33): chimney 2 (gap 4), jumped into over spikes through its low door ---- */
  spikes(11, 14, 17);
  /* (honey right down to the floor: a low jump in still sticks) */
  col(10, 17, 33, '&');
  col(10, 34, 35);
  honey(15, 21, 33);
  /* story 3's floor, with chimney 2's mouth (a wax nub on the left wall, so the climb comes out to the right) */
  floor(5, 9, 34);
  floor(15, 38, 34);

  /* ---- story 3 (34-50): the wide cell (gap 7): kick, then the air jump ---- */
  honey(20, 37, 50);
  col(28, 34, 54, '&');
  floor(1, 20, 51);
  floor(29, 38, 51);

  /* ---- story 4 (51-69): slick honey over spikes (gap 3), jumped into from a step through a high door; a sticky
     band halfway up the left wall ---- */
  block(9, 14, 51, 52);
  spikes(5, 7, 51);
  col(4, 51, 69, '$');
  col(8, 51, 52);
  col(8, 56, 69, '$');
  /* (wax behind it, so a jump from the step that comes in too high bumps off instead of sticking outside) */
  col(9, 56, 69);
  col(4, 62, 63, '&');
  floor(1, 4, 70);
  floor(8, 38, 70);
  /* (the left wall stands 3 over the roof, so the climb comes out to the right) */
  col(4, 70, 72, '$');

  /* ---- story 5 (70 up): out of the hive: spikes before the last post, the goal ledge back over them ---- */
  col(33, 70, 80, '&');
  spikes(27, 31, 70);
  floor(19, 25, 77);

  /* spawns along the comb floor */
  h.put('r', [9, row(0)], [11, row(0)], [13, row(0)], [15, row(0)], [17, row(0)], [19, row(0)], [21, row(0)]);
  /* checkpoints: story 2 (atop chimney 1), story 3, story 4, the roof */
  h.put('c', [22, row(17)], [17, row(34)], [18, row(51)], [16, row(70)]);

  const tiles = h.rows();
  const open = (c: string | undefined) => c !== undefined && !'#*&$'.includes(c);
  const wallStyle: Record<string, string> = {};
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (tiles[y][x] === '#') wallStyle[`${x},${y}`] = open(tiles[y - 1][x]) ? 'wood+gold:::n' : 'wood';

  /* a point `k` tiles above the comb floor */
  const at = (x: number, k: number) => ({ x, y: B - k });
  return {
    id: 'honeycomb',
    name: 'Honeycomb',
    author: 'TagBalls',
    mode: 'ctf',
    gravity: 11,
    goal: {},
    /* run alone: no bots seated (shared/maps/courses.ts) */
    game: { bots: false },
    viewZoom: 1.25,
    description: 'Climb out of the hive. Honey holds you and gives your jumps back.',
    tiles,
    wallStyle,
    /* the coins mark the climb's own arcs (one per story), so following them is following the line */
    marks: [
      { k: 'coin', ...at(28.6, 7.9) },
      { k: 'coin', ...at(12.5, 27) },
      { k: 'coin', ...at(24, 42.1) },
      { k: 'coin', ...at(6, 65) },
      { k: 'coin', ...at(25, 78.1) },
      { k: 'goal', x: 22, y: row(78), w: 3, h: 3 },
    ],
    art: hiveArt(),
  };
}

/* amber glow that brightens toward the top, comb cells in the dark, daylight and its rays over the roof */
function hiveArt() {
  const rect = (x: number, y: number, w: number, hh: number, o: Partial<ArtItem>): ArtItem => ({ k: 'rect', x: q(x + w / 2), y: q(y + hh / 2), p: [q(w), q(hh)], ...o });
  const poly = (pts: Pt[], o: Partial<ArtItem>): ArtItem => ({ k: 'path', x: 0, y: 0, p: encPts(pts), z: 1, ...o });
  const hex = (cx: number, k: number, r: number): ArtItem => poly(Array.from({ length: 6 }, (_, i) => [cx + r * Math.cos((Math.PI / 3) * i), B - k + r * Math.sin((Math.PI / 3) * i)] as Pt), { c: '#f2b33d', w: 3, o: 0.22 });
  const cells: [number, number][] = [[6, 6], [14, 11], [20, 4], [35, 24], [25, 28], [6, 42], [34, 44], [17, 60], [26, 64], [35, 58]];
  const items: ArtItem[] = [
    rect(0, row(16), W, 18, { f: '#3a2208', o: 0.6 }),
    rect(0, row(33), W, 17, { f: '#5a3510', o: 0.5 }),
    rect(0, row(50), W, 17, { f: '#7a4a14', o: 0.45 }),
    rect(0, row(69), W, 19, { f: '#a5681c', o: 0.4 }),
    rect(0, 0, W, row(69), { f: '#8fd3ff', o: 0.35 }),
    ...cells.map(([x, k]) => hex(x, k, 2.4)),
    poly([[2, 0], [9, 0], [24, row(70)], [14, row(70)]], { f: '#fff3c4', o: 0.18 }),
    poly([[16, 0], [21, 0], [34, row(70)], [27, row(70)]], { f: '#fff3c4', o: 0.12 }),
  ];
  return { layers: [{ id: 'glow', name: 'Glow', at: 'under' as const, items }] };
}

/* (made on first use: lazy.ts) */
export const HONEYCOMB = once(honeycomb);
