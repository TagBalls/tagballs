/* Lantern Hill: a built-in gravity level (Reach the goal, everyone on their own), the welcoming one of three.
   One idea: the air jump, and the rule the jump pips show (two jumps from the floor, one once you've left it).
   Taught (a wall one jump can't reach, a ditch one jump can't cross, nothing can pop you), tested (the same jumps
   over spikes), then twisted (roll off into the gorge with one jump left and save it for the bottom). The finale is
   one long run-up and both jumps onto the summit. Classic rolling gravity at 11; no powerups or props. Coins are
   optional (the HUD counts them). The scripted runs that prove it clears: scripts/levels-test.ts. */
import type { MapDef } from '../map';
import { encPts, q, type ArtItem, type Pt } from '../mapArt';
import { Half } from './builder';
import { once } from './lazy';

/* built on a 52-row grid; the top CUT rows of sky are dropped at the end */
const W = 219, H = 52, CUT = 16;

function lanternHill(): MapDef {
  const h = new Half(W, H);
  h.rect(W - 1, 0, 1, H);
  /* a stretch of ground from x0 to x1 whose top is row `top` (a ball rests half a tile above it) */
  const ground = (x0: number, x1: number, top: number) => h.rect(x0, top, x1 - x0 + 1, H - 1 - top);
  const spikes = (x0: number, x1: number, row: number) => h.rect(x0, row, x1 - x0 + 1, 1, '*');

  /* 0 Meadow: wide and flat for a crowd, then a step of 1 and a step of 2 */
  ground(1, 21, 38);
  ground(22, 27, 37);
  ground(28, 35, 35);
  /* 1 Rock face: 4 up, more than one jump; the high stone over it is 4 more (coin 1 a hop above it) */
  ground(36, 49, 31);
  h.rect(42, 27, 5, 1);
  /* 2 Brook: a dry ditch 12 wide, 2 deep, after the rock face's 14 of run-up */
  ground(50, 61, 33);
  ground(62, 71, 31);
  /* 3 Terraces over spikes: a 6 gap, a 12 gap (coin 3 at the top of the arc), a rise of 3 across 9 */
  ground(72, 77, 41);
  spikes(72, 77, 40);
  ground(78, 86, 31);
  ground(87, 98, 41);
  spikes(87, 98, 40);
  ground(99, 106, 31);
  ground(107, 115, 41);
  spikes(107, 115, 40);
  /* the runway to the gorge's lip, long enough for top speed (the long jump across its top) */
  ground(116, 133, 28);
  /* 4 The gorge: a wide ledge under the lip catches you at any speed; off its end, a shaft with spikes at its foot */
  ground(134, 145, 33);
  ground(146, 149, 50);
  spikes(146, 149, 49);
  /* the shaft's right side: the far rim on top (top 30), the tunnel through it at the foot (floor row 42) */
  ground(150, 169, 30);
  h.clear(150, 39, 20, 3);
  /* out of the tunnel into a pit open to the sky, then three 4-steps up to the rim's height */
  ground(170, 173, 42);
  ground(174, 177, 38);
  ground(178, 181, 34);
  ground(182, 193, 30);
  /* 5 Summit: one long gap over spikes from the 12 of run-up, 2 up onto the summit and the lantern */
  ground(194, 205, 48);
  spikes(194, 205, 47);
  ground(206, 217, 28);

  /* spawns along the meadow, two tiles apart so a crowd starts side by side */
  h.put('r', [3, 37], [5, 37], [7, 37], [9, 37], [11, 37], [13, 37]);
  /* checkpoints: the brook's far bank, the runway, the tunnel, the summit run-up */
  h.put('c', [66, 30], [120, 27], [163, 41], [186, 29]);

  const all = h.rows();
  const tiles = [all[0], ...all.slice(CUT + 1)];
  const TH = tiles.length;
  const open = (c: string | undefined) => c !== undefined && c !== '#' && c !== '*';
  const wallStyle: Record<string, string> = {};
  /* stone with a grass edge on every top face (only those tiles: the hill's body keeps the pack's wall, so the map
     stays small on the wire) */
  for (let y = 1; y < TH - 1; y++) for (let x = 1; x < W - 1; x++) if (tiles[y][x] === '#' && open(tiles[y - 1][x])) wallStyle[`${x},${y}`] = 'stone+moss:::n';

  return {
    id: 'lantern-hill',
    name: 'Lantern Hill',
    author: 'TagBalls',
    mode: 'ctf',
    gravity: 11,
    goal: {},
    /* run alone: no bots seated (shared/maps/courses.ts) */
    game: { bots: false },
    description: 'Climb to the lantern on the hill. Two jumps, from the ground or off a ledge.',
    tiles,
    wallStyle,
    marks: [
      { k: 'coin', x: 44.5, y: 24.4 },
      { k: 'coin', x: 56, y: 32.3 },
      { k: 'coin', x: 92.5, y: 25.6 },
      { k: 'coin', x: 148, y: 43.5 },
      { k: 'coin', x: 210.5, y: 23.5 },
      { k: 'goal', x: 214, y: 26, w: 3, h: 4 },
    ].map((m) => ({ ...m, y: m.y - CUT })) as MapDef['marks'],
    art: hillArt(TH),
  };
}

/* the dusk sky behind the hill (map art on the floor layer: walls cut it away), a low sun and the lantern's glow */
function hillArt(TH: number) {
  const rect = (x: number, y: number, w: number, hh: number, o: Partial<ArtItem>): ArtItem => ({ k: 'rect', x: q(x + w / 2), y: q(y + hh / 2), p: [q(w), q(hh)], ...o });
  const ell = (cx: number, cy: number, w: number, hh: number, o: Partial<ArtItem>): ArtItem => ({ k: 'ell', x: q(cx), y: q(cy), p: [q(w), q(hh)], ...o });
  const poly = (pts: Pt[], o: Partial<ArtItem>): ArtItem => ({ k: 'path', x: 0, y: 0, p: encPts(pts), z: 1, ...o });
  const items: ArtItem[] = [
    rect(0, 0, W, 6, { f: '#2b2550', o: 0.55 }),
    rect(0, 6, W, 6, { f: '#6b3f6e', o: 0.45 }),
    rect(0, 12, W, 8, { f: '#c0614f', o: 0.4 }),
    rect(0, 20, W, TH - 20, { f: '#e89a4f', o: 0.35 }),
    ell(160, 17, 26, 26, { f: '#ffcf7a', o: 0.3, fx: { glow: 16 } }),
    /* far hills against the sun */
    poly([[0, 14], [22, 10], [46, 12.5], [72, 8], [100, 11], [128, 7.5], [158, 10], [186, 6.5], [W, 9], [W, TH], [0, TH]], { f: '#3b2a4f', o: 0.4 }),
    /* the brook's trickle in the ditch, and the lantern on its post */
    rect(50, 16.55, 12, 0.45, { f: '#4aa3d8', o: 0.7 }),
    rect(213.89, 8.6, 0.22, 3.4, { f: '#3a2a1a', o: 0.9 }),
    ell(214, 8.5, 3, 3, { f: '#ffe7a3', o: 0.9, fx: { glow: 12, an: 'pulse', sp: 1 } }),
  ];
  return { layers: [{ id: 'sky', name: 'Sky', at: 'under' as const, items }] };
}

/* (made on first use: lazy.ts) */
export const LANTERN_HILL = once(lanternHill);
