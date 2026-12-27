/* Deepvein: a built-in gravity level (Reach the goal, everyone on their own), the hard one of three.
   One idea: grind rails. Land on one from above and you slide with no friction: a flat rail keeps your speed, a
   falling one builds it far past running speed, and a rail is ground, so you can jump off it at that speed. From
   below you jump up through one, and down drops you through it. Taught (a flat rail over a safe trench, a falling
   rail over a safe floor), tested (rail to rail over spikes; a gap only a rail's speed and a jump can cross),
   twisted (two tracks: drop through the upper rail before its spikes, jump back up through it past the lower
   track's), and the finale is the twist at full speed: the fastest slope onto a rail that runs into spikes, a jump up
   through the rail over it, and that one carries you into the furnace. Classic rolling gravity at 11; no powerups or props. Coins are optional
   (the HUD counts them). The scripted runs that prove it clears: scripts/levels-test.ts.

   Built as solid rock with each section's chamber carved out, a spike floor a few tiles under its rails. */
import type { MapDef } from '../map';
import { q, type ArtItem } from '../mapArt';
import { Half } from './builder';
import { once } from './lazy';

const W = 292, H = 84;

function deepvein(): MapDef {
  const h = new Half(W, H);
  h.rect(0, 0, W, H);
  const pieceOpts: NonNullable<MapDef['pieceOpts']> = {};
  const carve = (x0: number, x1: number, y0: number, y1: number) => h.rect(x0, y0, x1 - x0 + 1, y1 - y0 + 1, '.');
  const rock = (x0: number, x1: number, y0: number, y1: number) => h.rect(x0, y0, x1 - x0 + 1, y1 - y0 + 1, '#');
  /* a rail anchored at (x, y): its line starts at the tile's left edge, half a tile down, and runs `len` tiles along x,
     flat (0) or falling (1) */
  const rail = (x: number, y: number, len: number, dir: 0 | 1 = 0) => {
    h.set(x, y, '/');
    pieceOpts[`${x},${y}`] = { dir, len, post: 1 };
  };
  const spikes = (x0: number, x1: number, y: number) => h.rect(x0, y, x1 - x0 + 1, 1, '*');

  /* ---- 0 Lift top (open sky): a flat rail over a safe trench ---- */
  carve(1, 52, 1, 9);
  carve(23, 38, 10, 14);
  carve(39, 52, 10, 10);
  rock(23, 25, 13, 14);
  rail(23, 10, 16);

  /* ---- 1 First slope: off the edge onto a falling rail; the floor under it is safe, a long runout to brake ---- */
  carve(53, 84, 4, 27);
  rail(54, 13, 12, 1);

  /* ---- 2 Rail to rail over spikes: ride off one onto the next, then jump off a falling rail's end onto a higher one
     under a spiked roof (jump too early from the slope and you meet the roof) ---- */
  carve(85, 136, 16, 45);
  spikes(85, 126, 45);
  rock(127, 136, 40, 45);
  rail(85, 28, 10);
  rail(98, 31, 10, 1);
  rail(114, 38, 12);
  rock(106, 124, 28, 30);
  spikes(106, 124, 31);

  /* ---- 3 The long jump: a falling rail, a flat one that keeps its speed, and a gap of 20 no running jump crosses ---- */
  carve(137, 189, 30, 59);
  spikes(137, 179, 59);
  rock(180, 189, 54, 59);
  rail(138, 42, 10, 1);
  rail(149, 53, 10);

  /* ---- 4 Two tracks: the upper rail runs into spikes, so drop through it onto the floor below; the floor runs into
     spikes, so jump back up through the next upper rail ---- */
  carve(190, 232, 42, 65);
  spikes(190, 193, 65);
  rock(194, 210, 57, 65);
  spikes(208, 217, 65);
  rock(218, 232, 55, 65);
  rail(190, 54, 7);
  h.rect(197, 52, 2, 3, '*');
  rail(203, 54, 13);
  h.rect(208, 55, 1, 2, '*');
  rock(209, 210, 57, 65);
  spikes(209, 210, 57);

  /* ---- 5 The long drop: the steepest slope onto a flat rail that runs into spikes under a spiked roof; where the roof
     ends, jump up through the rail over it at full speed, and it carries you into the furnace ---- */
  carve(233, 289, 46, 81);
  spikes(233, 289, 81);
  rail(234, 57, 16, 1);
  rail(251, 74, 15);
  rock(252, 261, 68, 69);
  spikes(252, 261, 70);
  h.rect(266, 73, 2, 3, '*');
  rail(262, 72, 9);
  /* the furnace: a room with its floor half a tile under the rail's end */
  rock(271, 289, 73, 80);
  rock(271, 289, 46, 64);
  rock(289, 289, 64, 73);

  h.put('r', [3, 9], [5, 9], [7, 9], [9, 9], [11, 9], [13, 9]);
  h.put('c', [72, 27], [131, 39], [184, 53], [222, 54]);

  const tiles = h.rows();
  const open = (c: string | undefined) => c !== undefined && !'#*&'.includes(c);
  const wallStyle: Record<string, string> = {};
  /* a metal rail along every floor's edge (only those tiles: the rock keeps the pack's wall, so the map stays small) */
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (tiles[y][x] === '#' && open(tiles[y - 1][x])) wallStyle[`${x},${y}`] = 'stone+rail:::n';

  return {
    id: 'deepvein',
    name: 'Deepvein',
    author: 'TagBalls',
    mode: 'ctf',
    gravity: 11,
    goal: {},
    /* run alone: no bots seated (shared/maps/courses.ts) */
    game: { bots: false },
    viewZoom: 1.25,
    description: 'Ride the old ore rails down the mine. Rails keep your speed.',
    tiles,
    pieceOpts,
    wallStyle,
    marks: [
      { k: 'coin', x: 31.5, y: 7.2 },
      { k: 'coin', x: 125, y: 35.4 },
      { k: 'coin', x: 170, y: 47.3 },
      { k: 'coin', x: 198, y: 50.2 },
      { k: 'coin', x: 257, y: 72.4 },
      { k: 'goal', x: 283, y: 70.5, w: 4, h: 5 },
    ],
    art: mineArt(),
  };
}

/* dark rock, warmer lamp light lower down, the furnace's glow */
function mineArt() {
  const rect = (x: number, y: number, w: number, hh: number, o: Partial<ArtItem>): ArtItem => ({ k: 'rect', x: q(x + w / 2), y: q(y + hh / 2), p: [q(w), q(hh)], ...o });
  const ell = (cx: number, cy: number, w: number, hh: number, o: Partial<ArtItem>): ArtItem => ({ k: 'ell', x: q(cx), y: q(cy), p: [q(w), q(hh)], ...o });
  const items: ArtItem[] = [
    rect(0, 0, 53, 12, { f: '#6d8fb5', o: 0.35 }),
    rect(53, 0, W - 53, 30, { f: '#1d2430', o: 0.6 }),
    rect(0, 30, W, 30, { f: '#2a2420', o: 0.55 }),
    rect(0, 60, W, 24, { f: '#3d2414', o: 0.5 }),
    ell(283, 69, 14, 10, { f: '#ff7a2e', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } }),
    /* miners' lamps under each chamber's roof */
    ...([[70, 5], [100, 17], [130, 17], [150, 31], [172, 31], [200, 43], [224, 43], [244, 47], [262, 47]] as [number, number][]).map(([x, y]) => ell(x, y + 0.6, 0.7, 0.7, { f: '#ffd27a', o: 0.95, fx: { glow: 10 } })),
  ];
  return { layers: [{ id: 'rock', name: 'Rock', at: 'under' as const, items }] };
}

/* (made on first use: lazy.ts) */
export const DEEPVEIN = once(deepvein);
