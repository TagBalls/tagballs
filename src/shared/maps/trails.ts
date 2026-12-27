/* Light trails maps (shared/modes.ts, shared/trails.ts): open floors to draw trails across, with a few posts to cut
 round. Original layouts. */
import type { MapDef } from '../map';
import { smoothTiles } from './builder';
import { lazyList } from './lazy';

/* a w × h box, then each cell set by `paint` (null keeps floor) */
function grid(w: number, h: number, paint: (x: number, y: number) => string | null): string[] {
  const rows: string[] = [];
  for (let y = 0; y < h; y++) {
    let r = '';
    for (let x = 0; x < w; x++) r += x === 0 || y === 0 || x === w - 1 || y === h - 1 ? '#' : paint(x, y) ?? '.';
    rows.push(r);
  }
  return rows;
}

/* Neon yard: a wide floor with four square posts and a round middle block, boosts on the long sides and a portal
   pair in the corners to escape through. Spawns down each end. */
function neonYard(): MapDef {
  const W = 44, H = 28;
  const post = (x: number, y: number, cx: number, cy: number, s = 2) => x >= cx && x < cx + s && y >= cy && y < cy + s;
  const tiles = grid(W, H, (x, y) => {
    if (post(x, y, 11, 7) || post(x, y, 31, 7) || post(x, y, 11, 19) || post(x, y, 31, 19)) return '#';
    /* the middle block, a rounded square */
    if (x >= 20 && x <= 23 && y >= 12 && y <= 15) return '#';
    if ((x === 2 || x === W - 3) && y % 4 === 2 && y > 3 && y < H - 4) return x === 2 ? 'r' : 'b';
    if ((y === 2 || y === H - 3) && (x === 16 || x === 27)) return 'o';
    return null;
  });
  const g = smoothTiles(tiles, { convex: true, concave: false }).map((r) => r.split(''));
  /* portal pair: top left to bottom right corners */
  g[3][5] = 'p';
  g[H - 4][W - 6] = 'p';
  return {
    id: 'neon-yard',
    name: 'Neon Yard',
    author: 'TagBalls',
    mode: 'trails',
    description: 'Light trails. Your trail is a wall for a few seconds. Make the others crash into it; last ball in wins the round.',
    tiles: g.map((r) => r.join('')),
    portals: [[[5, 3], [W - 6, H - 4]]],
  };
}

/* Ring: a small round arena for two to four, a pillar in the middle. */
function ring(): MapDef {
  const W = 38, H = 28, cx = (W - 1) / 2, cy = (H - 1) / 2;
  const tiles = grid(W, H, (x, y) => {
    const d = Math.hypot((x - cx) / (W / 2 - 1), (y - cy) / (H / 2 - 1));
    if (d > 1.02) return '#';
    if (Math.abs(x - cx) < 1.1 && Math.abs(y - cy) < 1.1) return '#';
    /* four small posts round the pillar, a boost at each compass point */
    if (Math.abs(Math.abs(x - cx) - 8) < 0.6 && Math.abs(Math.abs(y - cy) - 5) < 0.6) return '#';
    if (y === Math.round(cy) && (x === 4 || x === 6)) return 'r';
    if (y === Math.round(cy) && (x === W - 5 || x === W - 7)) return 'b';
    if (x === Math.round(cx) && (y === 3 || y === H - 4)) return 'o';
    if (y === Math.round(cy) && (x === 10 || x === W - 11)) return 'o';
    return null;
  });
  return {
    id: 'trail-ring',
    name: 'Ring',
    author: 'TagBalls',
    mode: 'trails',
    description: 'Light trails for a few. A round floor with a pillar in the middle.',
    tiles: smoothTiles(tiles, { convex: true, concave: false }),
  };
}

/* Crosswire (4-team games, shared/fourTeams.ts): a square floor, a team along each side (red left, blue right, green
   top, gold bottom: green's and gold's are red and blue spawn tiles made theirs with MapDef.tileTeam), so every team
   starts the same distance from the middle. Four L-shaped walls round a small middle post leave four lanes straight
   through, and a boost in each corner to swing round. */
function crosswire(): MapDef {
  const W = 40, H = 40, c = (W - 1) / 2;
  const tileTeam: Record<string, number> = {};
  const tiles = grid(W, H, (x, y) => {
    const dx = x - c, dy = y - c, ax = Math.abs(dx), ay = Math.abs(dy);
    /* the middle post */
    if (ax < 1 && ay < 1) return '#';
    /* four L walls, one round each quarter, gaps on the cross lanes */
    if ((ax >= 6 && ax <= 11 && ay >= 6 && ay <= 7) || (ay >= 6 && ay <= 11 && ax >= 6 && ax <= 7)) return '#';
    /* boosts in the corners */
    if ((x === 4 || x === W - 5) && (y === 4 || y === H - 5)) return 'o';
    /* four spawns a side, spread round the middle of it */
    const along = [-6, -2, 2, 6].map((o) => Math.round(c + o));
    if (x === 2 && along.includes(y)) return 'r';
    if (x === W - 3 && along.includes(y)) return 'b';
    if (y === 2 && along.includes(x)) {
      tileTeam[`${x},${y}`] = 3;
      return 'r';
    }
    if (y === H - 3 && along.includes(x)) {
      tileTeam[`${x},${y}`] = 4;
      return 'b';
    }
    return null;
  });
  return {
    id: 'crosswire',
    name: 'Crosswire',
    author: 'TagBalls',
    mode: 'trails',
    description: 'Light trails for four teams. A square floor, a team on each side, four lanes through the middle.',
    tiles: smoothTiles(tiles, { convex: true, concave: false }),
    tileTeam,
  };
}

export const TRAILS_MAPS: MapDef[] = lazyList(() => [neonYard(), ring(), crosswire()]);
