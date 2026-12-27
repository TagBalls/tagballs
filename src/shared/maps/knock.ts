/* Knockout's maps (shared/knock.ts): platforms floating in the void (empty space, no outer wall), with posts to rope
 onto. Big in tiles, so the balls read small and the whole fight fits on one screen. Original layouts. */
import type { MapDef } from '../map';
import { KNOCK_MINI } from '../knock';
import { KNOCK_SMOOTH_LIVE } from '../knockSmoothLive';
import { lazyList, once } from './lazy';

/* void all round (`pad` tiles past the platform's box), each cell from `paint` (null: void) */
function field(w: number, h: number, paint: (x: number, y: number) => string | null): string[] {
  const rows: string[] = [];
  for (let y = 0; y < h; y++) {
    let r = '';
    for (let x = 0; x < w; x++) r += paint(x, y) ?? ' ';
    rows.push(r);
  }
  return rows;
}
/* a round 3 × 3 post with its corners cut, centred on (cx, cy) */
function post(x: number, y: number, cx: number, cy: number): string | null {
  const dx = x - cx, dy = y - cy;
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1) return null;
  if (dx === -1 && dy === -1) return '3';
  if (dx === 1 && dy === -1) return '1';
  if (dx === -1 && dy === 1) return '9';
  if (dx === 1 && dy === 1) return '7';
  return '#';
}
const anyPost = (x: number, y: number, list: [number, number][]) => {
  for (const [cx, cy] of list) {
    const p = post(x, y, cx, cy);
    if (p) return p;
  }
  return null;
};
/* spawns on a ring round (cx, cy), red and blue in turn (everyone for themselves uses them all) */
function spawnRing(x: number, y: number, cx: number, cy: number, rx: number, ry: number, n: number): string | null {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.PI / n;
    if (x === Math.round(cx + Math.cos(a) * rx) && y === Math.round(cy + Math.sin(a) * ry)) return i % 2 ? 'b' : 'r';
  }
  return null;
}

/* Halo: one wide oval platform, four posts round the middle and two bumpers to bounce people toward the drop. */
function halo(id = 'halo', mode: 'knock' | 'mini' = 'knock'): MapDef {
  const W = 52, H = 37, cx = (W - 1) / 2, cy = (H - 1) / 2, rx = 20.5, ry = 12.6;
  const posts: [number, number][] = [[Math.round(cx - 9), Math.round(cy - 5)], [Math.round(cx + 9), Math.round(cy - 5)], [Math.round(cx - 9), Math.round(cy + 5)], [Math.round(cx + 9), Math.round(cy + 5)]];
  const tiles = field(W, H, (x, y) => {
    const d = Math.hypot((x - cx) / rx, (y - cy) / ry);
    if (d > 1) return null;
    const p = anyPost(x, y, posts);
    if (p) return p;
    if (y === Math.round(cy) && (x === Math.round(cx - 4) || x === Math.round(cx + 4))) return 'O';
    return spawnRing(x, y, cx, cy, rx * 0.62, ry * 0.62, 8) ?? '.';
  });
  return {
    id,
    name: 'Halo',
    author: 'TagBalls',
    mode,
    ...(mode === 'mini' ? { mini: KNOCK_MINI } : {}),
    description: 'Knockout. One wide oval over the void, four posts to rope onto and two bumpers near the middle.',
    tiles,
  };
}

/* Erosion: a broad slab whose outer three rings crumble away one by one through each round (shared/knock.ts), down to a
   small solid core with four posts. */
function erosion(): MapDef {
  const W = 52, H = 36, x0 = 7, x1 = W - 8, y0 = 6, y1 = H - 7;
  const cx = (W - 1) / 2, cy = (H - 1) / 2;
  const posts: [number, number][] = [[Math.round(cx - 7), Math.round(cy - 3)], [Math.round(cx + 7), Math.round(cy - 3)], [Math.round(cx - 7), Math.round(cy + 3)], [Math.round(cx + 7), Math.round(cy + 3)]];
  const traps: NonNullable<MapDef['traps']> = {};
  const tiles = field(W, H, (x, y) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return null;
    /* (the slab's corners rounded off) */
    const ex = Math.min(x - x0, x1 - x), ey = Math.min(y - y0, y1 - y);
    if (ex + ey < 3) return null;
    const p = anyPost(x, y, posts);
    if (p) return p;
    const ring = Math.min(ex, ey, Math.floor((ex + ey - 3) / 1.4));
    if (ring < 3) {
      traps[`${x},${y}`] = { single: true, carrier: true, off: -1, warn: 1 };
      return '÷';
    }
    return spawnRing(x, y, cx, cy, 12, 6, 8) ?? '.';
  });
  return {
    id: 'erosion',
    name: 'Erosion',
    author: 'TagBalls',
    mode: 'knock',
    description: 'Knockout. A broad slab whose edge crumbles away ring by ring each round, down to a small core.',
    tiles,
    traps,
  };
}

/* Atolls: five islands with two-tile gaps between them: roll over fast (shared/knock.ts KNOCK.fall), or rope across to
   a post on the far side and let it reel you over. Every island has a post. */
function atolls(): MapDef {
  const W = 56, H = 40, cx = (W - 1) / 2, cy = (H - 1) / 2;
  /* (the smooth edge, shared/knockSmoothLive.ts, rounds off the facing tips: the top and bottom islands sit closer) */
  const ty = KNOCK_SMOOTH_LIVE ? 11 : 11.5;
  const isles: [number, number, number, number][] = [
    [cx, cy, 7.4, 5.6],
    [cx - 15, cy, 6.4, 5.2],
    [cx + 15, cy, 6.4, 5.2],
    [cx - 3, cy - ty, 7, 3.6],
    [cx + 3, cy + ty, 7, 3.6],
  ];
  const posts: [number, number][] = [
    [Math.round(cx - 16), Math.round(cy)],
    [Math.round(cx + 16), Math.round(cy)],
    [Math.round(cx - 4), Math.round(cy - 12)],
    [Math.round(cx + 4), Math.round(cy + 12)],
    /* (the middle island's two, toward its gaps) */
    [Math.round(cx - 2.5), Math.round(cy - 1)],
    [Math.round(cx + 2.5), Math.round(cy + 1)],
  ];
  const spawns: [number, number, string][] = [
    [Math.round(cx - 4), Math.round(cy + 3), 'r'], [Math.round(cx + 4), Math.round(cy - 3), 'b'],
    [Math.round(cx - 12), Math.round(cy - 3), 'b'], [Math.round(cx + 12), Math.round(cy + 3), 'r'],
    [Math.round(cx - 12), Math.round(cy + 3), 'r'], [Math.round(cx + 12), Math.round(cy - 3), 'b'],
    [Math.round(cx + 1), Math.round(cy - 12), 'r'], [Math.round(cx - 1), Math.round(cy + 12), 'b'],
  ];
  const tiles = field(W, H, (x, y) => {
    const on = isles.some(([ix, iy, rx, ry]) => Math.hypot((x - ix) / rx, (y - iy) / ry) <= 1);
    if (!on) return null;
    const p = anyPost(x, y, posts);
    if (p) return p;
    const s = spawns.find(([sx, sy]) => sx === x && sy === y);
    return s ? s[2] : '.';
  });
  return {
    id: 'atolls',
    name: 'Atolls',
    author: 'TagBalls',
    mode: 'knock',
    description: 'Knockout. Five islands: roll over the gaps at speed, or rope across to a post.',
    tiles,
  };
}

/* Circle (Sumo, MapDef.sumo): one round ring, no posts, two starting marks facing each other three tiles either side of
   the middle (and six more further out for a bigger game; marks nearest the middle are used first). Small, so the
   camera sits close. */
function circle(): MapDef {
  const W = 33, H = 31, cx = (W - 1) / 2, cy = (H - 1) / 2, r = 9.6;
  const marks: [number, number, string][] = [
    [cx - 3, cy, 'r'], [cx + 3, cy, 'b'],
    [cx, cy - 4, 'r'], [cx, cy + 4, 'b'],
    [cx - 5, cy - 4, 'r'], [cx + 5, cy + 4, 'b'],
    [cx - 5, cy + 4, 'r'], [cx + 5, cy - 4, 'b'],
  ];
  const tiles = field(W, H, (x, y) => {
    if (Math.hypot(x - cx, y - cy) > r) return null;
    return marks.find(([mx, my]) => mx === x && my === y)?.[2] ?? '.';
  });
  return {
    id: 'circle',
    name: 'Circle',
    author: 'TagBalls',
    mode: 'knock',
    sumo: true,
    description: 'Sumo. One round ring over the void: push the other ball out. Heavy only, best of 5.',
    tiles,
  };
}

/* Clover (4-team games, shared/fourTeams.ts): four round leaves round a middle disc, each joined to it by a neck three
   tiles wide. Each team starts on its own leaf (red top left, blue bottom right, green top right, gold bottom left;
   green's and gold's spawns are red and blue tiles made theirs with MapDef.tileTeam), with a post to rope back to. The
   middle has two bumpers; the gaps between the leaves are wider than a roll can clear, so you go round by the middle.
   Everyone for themselves, or two teams, use all sixteen spawns. */
function clover(): MapDef {
  const W = 58, H = 44, cx = (W - 1) / 2, cy = (H - 1) / 2;
  const L = 15.5, lr = 6.2, mr = 7;
  /* the leaves' centres, by team: red ↖, green ↗, gold ↙, blue ↘ */
  const leaves: [number, number, number, string][] = [
    [cx - L, cy - L * 0.72, 1, 'r'], [cx + L, cy - L * 0.72, 3, 'r'],
    [cx - L, cy + L * 0.72, 4, 'b'], [cx + L, cy + L * 0.72, 2, 'b'],
  ];
  const posts: [number, number][] = leaves.map(([lx, ly]) => [Math.round(lx + Math.sign(lx - cx) * 2.6), Math.round(ly + Math.sign(ly - cy) * 2.2)]);
  /* four spawns a leaf, on a small square toward the middle from its post */
  const spawns = new Map<string, [string, number]>();
  for (const [lx, ly, team, ch] of leaves) {
    const sx = Math.sign(cx - lx), sy = Math.sign(cy - ly);
    for (const [dx, dy] of [[0, 0], [2, 0], [0, 2], [2, 2]]) spawns.set(`${Math.round(lx + sx * (dx - 0.5))},${Math.round(ly + sy * (dy - 0.5))}`, [ch, team]);
  }
  /* a neck: within 1.3 tiles of the line from the middle to a leaf, flaring where it meets each (so the smooth edge,
     shared/knockEdge.ts, has no sharp corner there) */
  const neck = (x: number, y: number, lx: number, ly: number) => {
    const vx = lx - cx, vy = ly - cy, len = Math.hypot(vx, vy);
    const t = ((x - cx) * vx + (y - cy) * vy) / (len * len);
    if (t < 0 || t > 1) return false;
    const flare = Math.max(0, (Math.abs(t - 0.5) - 0.15) / 0.35);
    return Math.abs(((x - cx) * vy - (y - cy) * vx) / len) <= 1.3 + 2.6 * flare * flare;
  };
  const tileTeam: Record<string, number> = {};
  const tiles = field(W, H, (x, y) => {
    const inMid = Math.hypot(x - cx, y - cy) <= mr;
    const leaf = leaves.find(([lx, ly]) => Math.hypot(x - lx, y - ly) <= lr);
    if (!inMid && !leaf && !leaves.some(([lx, ly]) => neck(x, y, lx, ly))) return null;
    const p = anyPost(x, y, posts);
    if (p) return p;
    if (y === Math.round(cy) && (x === Math.round(cx - 3) || x === Math.round(cx + 3))) return 'O';
    const sp = spawns.get(`${x},${y}`);
    if (sp) {
      if (sp[1] > 2) tileTeam[`${x},${y}`] = sp[1];
      return sp[0];
    }
    return '.';
  });
  return {
    id: 'clover',
    name: 'Clover',
    author: 'TagBalls',
    mode: 'knock',
    description: 'Knockout for four teams. Four leaves round a middle disc, a team on each, joined by narrow necks.',
    tiles,
    tileTeam,
  };
}

export const KNOCK_MAPS: MapDef[] = lazyList(() => [halo(), erosion(), atolls(), circle(), clover()]);
/* Knockout's Quick Play line plays these (not Sumo's ring, a game for two, nor Clover, made for four teams) */
export const KNOCK_ROTATION: string[] = lazyList(() => KNOCK_MAPS.filter((m) => !m.sumo && m.id !== 'clover').map((m) => m.id));
/* the mini-game's map (shared/minis/groupK.ts): Halo again */
export const KNOCK_MINI_MAP_ID = 'mini-halo';
export const knockMiniMap = once((): MapDef => halo(KNOCK_MINI_MAP_ID, 'mini'));
