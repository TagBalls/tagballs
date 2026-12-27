/* The data in sitter.ts that the page draws with and prediction places with (the block's state and where a press
   drops it), moved here unchanged (delete-patch-a2). It imports no sim code (no Box2D, no physics step, no room);
   sitter.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import { KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, PHYS, SITTER } from '../constants';
import { isDiagChar, isSolidChar, type ParsedMap } from '../map';
import { isLayered, layerView } from '../mapLayers';
import { ALL_TRACKS } from '../layers';
import { Box, Vec2 } from './geom';
import { CAT_WALL } from './air';
import type { BodyLike, BuildWorldLike as BuildWorld } from './bodyLike';

/* A block on the floor: n tells them apart (prediction's own guess is negative), id the ball that dropped it, team
   its team (a button it sits on counts as pressed by that team), the tick it goes, and its layer (missing: the ground) */
export interface SitterState { n: number; id: number; team: number; x: number; y: number; die: number; l?: number }

/* the list with one more block: a player with `most` out already loses their oldest */
export function withSitter(list: readonly SitterState[], s: SitterState): SitterState[] {
  const mine = list.filter((o) => o.id === s.id);
  const drop = mine.length >= SITTER.most ? new Set(mine.slice(0, mine.length - SITTER.most + 1).map((o) => o.n)) : null;
  return [...list.filter((o) => !drop?.has(o.n)), s];
}

/* does a block centered at (x, y) fit there: inside the map, off every wall (tiles, wall pieces, drawn walls), off the
   other blocks and off the flags (a block can't sit on a flag and keep it from being grabbed) */
function sitterFits(map: ParsedMap, x: number, y: number, floor: number, others: readonly SitterState[]): boolean {
  const h = SITTER.half - 0.02;
  const m = layerView(map, floor);
  if (x - h < 0 || y - h < 0 || x + h > m.w || y + h > m.h) return false;
  for (let cy = Math.floor(y - h); cy <= Math.floor(y + h); cy++) {
    for (let cx = Math.floor(x - h); cx <= Math.floor(x + h); cx++) {
      const c = m.grid[cy]?.[cx];
      if (c === undefined || isSolidChar(c) || isDiagChar(c)) return false;
      if (m.cover?.[cy * m.w + cx]) return false;
    }
  }
  for (const o of others) if ((o.l ?? 0) === floor && Math.abs(o.x - x) < SITTER.half * 2 && Math.abs(o.y - y) < SITTER.half * 2) return false;
  for (const f of map.flags) if ((f.layer ?? 0) === floor && boxGap(x, y, f.cx, f.cy) < PHYS.flagRadius) return false;
  return true;
}

/* how far a point is from a block centered at (x, y) (0 inside it) */
function boxGap(x: number, y: number, px: number, py: number) {
  const dx = Math.max(0, Math.abs(px - x) - SITTER.half), dy = Math.max(0, Math.abs(py - y) - SITTER.half);
  return Math.hypot(dx, dy);
}

/* Where a press drops the block, or null when nowhere fits (the charge is kept). A button within reach that the block
   can cover without touching the ball wins (so it's easy to hold one down); else just behind the ball: against the
   way it's rolling, else against the keys, else below; then either side, then ahead. */
export function sitterSpot(map: ParsedMap, x: number, y: number, vx: number, vy: number, keys: number, r: number, floor: number, others: readonly SitterState[]): [number, number] | null {
  const reach = r + SITTER.half * 2 + 0.5;
  let best: [number, number] | null = null, bd = Infinity;
  for (const f of map.features) {
    if (f.type !== 'button' || (f.layer ?? 0) !== floor) continue;
    const d = Math.hypot(f.cx - x, f.cy - y);
    if (d > reach || d >= bd || boxGap(f.cx, f.cy, x, y) < r + 0.02) continue;
    if (!sitterFits(map, f.cx, f.cy, floor, others)) continue;
    best = [f.cx, f.cy];
    bd = d;
  }
  if (best) return best;
  let ux = 0, uy = 0;
  const sp = Math.hypot(vx, vy);
  if (sp > 0.5) {
    ux = -vx / sp;
    uy = -vy / sp;
  } else {
    const kx = (keys & KEY_RIGHT ? 1 : 0) - (keys & KEY_LEFT ? 1 : 0), ky = (keys & KEY_DOWN ? 1 : 0) - (keys & KEY_UP ? 1 : 0);
    const kl = Math.hypot(kx, ky);
    if (kl) {
      ux = -kx / kl;
      uy = -ky / kl;
    } else uy = 1;
  }
  /* (how far the block reaches toward the ball along a direction: half × (|ux| + |uy|), its corner on a diagonal) */
  for (const [ax, ay] of [[ux, uy], [-uy, ux], [uy, -ux], [-ux, -uy]] as const) {
    const off = r + SITTER.gap + SITTER.half * (Math.abs(ax) + Math.abs(ay));
    const sx = x + ax * off, sy = y + ay * off;
    if (boxGap(sx, sy, x, y) < r + 0.01) continue;
    if (sitterFits(map, sx, sy, floor, others)) return [sx, sy];
  }
  return null;
}

/* ---------- the blocks a world has (pred-out slice E) ----------
 Moved here unchanged from sitter.ts, which imports the store back (setSitters fills it, sittersTick reads it) and
 re-exports sittersOf, so the page reads a world's blocks with no sim module behind it. A world here is only a key; a
 block's body is the leaves' body type here (setSitters makes it, below) and sitter.ts's engine type there. */
type Body = BodyLike;
type World = object;
interface SitWorld { bodies: Map<number, { body: Body; die: number }>; list: SitterState[] }
const worlds = new WeakMap<World, SitWorld>();
/* the blocks the world has now (prediction's own drop included), for drawing */
export const sittersOf = (world: World | null | undefined): readonly SitterState[] => (world && worlds.get(world)?.list) || [];

/* (pred-e2: setSitters, moved here unchanged from sitter.ts, which re-exports it: the page's records world and the
   engine's alike get a static box per block) */
/* The blocks a world has: exactly this list (bodies made for new ones, removed for gone ones). */
export function setSitters(world: BuildWorld, map: ParsedMap, list: readonly SitterState[] | undefined) {
  let sw = worlds.get(world);
  if (!sw) {
    if (!list?.length) return;
    worlds.set(world, (sw = { bodies: new Map(), list: [] }));
  }
  const want = new Set((list ?? []).map((s) => s.n));
  for (const [n, b] of sw.bodies) if (!want.has(n)) {
    world.destroyBody(b.body);
    sw.bodies.delete(n);
  }
  const layered = isLayered(map);
  for (const s of list ?? []) {
    if (sw.bodies.has(s.n)) continue;
    const body = world.createBody({ type: 'static', position: Vec2(s.x, s.y) });
    body.setUserData({ kind: 'wall', sub: 'sitter', n: s.n });
    const fx = body.createFixture({ shape: new Box(SITTER.half, SITTER.half), friction: PHYS.wallFriction, restitution: PHYS.wallRestitution, filterCategoryBits: CAT_WALL });
    /* (solid only on its own layer, as the map's walls are on a multi-layer map) */
    if (layered) fx.setUserData({ lm: { floors: 1 << (s.l ?? 0), tracks: ALL_TRACKS } });
    sw.bodies.set(s.n, { body, die: s.die });
  }
  sw.list = [...(list ?? [])];
}
