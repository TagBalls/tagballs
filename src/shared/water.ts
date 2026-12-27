/* Water (?): a floor you wade through on a top-down map and swim in on a gravity map. Shared by the server, prediction,
 the bots and the renderer, so all of them read the same wetness.

 Top-down a ball is in water when its center is over a water tile (as for ice and mud). On a gravity map (side view)
 a water tile is a block of water: wetness is the share of the ball's height that is under water, down the column
 through its center, so a ball floating at the surface is partly wet and the physics eases in and out smoothly.

 Each water tile has a depth (MapDef.pieceOpts k by "x,y": WATER_DEPTHS, Shallow 0.6, Normal 1, Deep 1.5; missing =
 Normal) that scales its slowdown and buoyancy (constants.ts PHYS water*). Water can also be a free
 object (objects.ts kind 'water': a rotated pool, its depth params.k), read the same way. A map without water never reaches any of
 this: hasWater is false and physics.ts skips it, so old maps play bit for bit as before. */
import { PHYS, WATER_TILE } from './constants';
import type { ParsedMap } from './map';
import { WATER_DEPTHS, pieceK } from './simData/pieces';
import { objIndexOf, objWaterAt } from './objects';

export { WATER_TILE, WATER_DEPTHS };
export const WATER_DEPTH_NAMES = ['Shallow', 'Normal', 'Deep'] as const;

/* does the map (any of its layers) have water? Cached per parsed map. */
const has = new WeakMap<ParsedMap, boolean>();
export function hasWater(m: ParsedMap): boolean {
  let v = has.get(m);
  if (v === undefined) {
    const grids = [m.grid, ...(m.layers ?? []).filter((l) => l && l !== m).map((l) => l.grid)];
    v = grids.some((g) => g.some((row) => row.includes(WATER_TILE))) || !!objIndexOf(m)?.water.length;
    has.set(m, v);
  }
  return v;
}

/* a water tile's depth (1 when the map doesn't set it) */
export const waterDepthAt = (m: Pick<ParsedMap, 'def'>, x: number, y: number) => pieceK(m.def, Math.floor(x), Math.floor(y), WATER_TILE);

/* How wet a ball is: wet 0 (dry) to 1 (all under), the depth k of the water it's in, and top: its top (the side away
   from gravity, f −1 in a gravity flip zone) is out of the water, so it can jump out. */
export interface Wet { wet: number; k: number; top: boolean }
const DRY: Wet = { wet: 0, k: 1, top: true };

/* a water pool object's depth at (x, y) on layer l, 0 when none */
const objWater = (m: ParsedMap, x: number, y: number, l: number) => {
  const ob = objIndexOf(m);
  return ob?.water.length ? objWaterAt(ob, x, y, l) : 0;
};
/* top-down: the tile under the center, or a pool object over it. l: the ball's layer (m is its view) */
export function wetTop(m: ParsedMap, x: number, y: number, l = 0): Wet {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (m.grid[cy]?.[cx] === WATER_TILE) return { wet: 1, k: waterDepthAt(m, cx, cy), top: false };
  const k = objWater(m, x, y, l);
  return k ? { wet: 1, k, top: false } : DRY;
}

/* side view: the share of the ball's height [y − r, y + r] in water tiles, down the column through its center. Its
   depth is the deepest water it touches. */
function wetSide(m: ParsedMap, x: number, y: number, r: number, f = 1, l = 0): Wet {
  /* with pool objects (rotated): the share of SIDE_STEPS points down the ball's middle in water, tile or pool */
  if (objIndexOf(m)?.water.length) {
    let n = 0, k = 0;
    const at = (py: number) => (m.grid[Math.floor(py)]?.[Math.floor(x)] === WATER_TILE ? waterDepthAt(m, x, py) : objWater(m, x, py, l));
    for (let i = 0; i < SIDE_STEPS; i++) {
      const d = at(y - r + ((i + 0.5) * 2 * r) / SIDE_STEPS);
      if (d) { n++; k = Math.max(k, d); }
    }
    if (!n) return DRY;
    return { wet: n / SIDE_STEPS, k, top: !at(y - f * (r + 0.02)) };
  }
  const cx = Math.floor(x);
  const row = (cy: number) => m.grid[cy]?.[cx] === WATER_TILE;
  let sum = 0, k = 0;
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) {
    if (!row(cy)) continue;
    sum += Math.min(cy + 1, y + r) - Math.max(cy, y - r);
    k = Math.max(k, waterDepthAt(m, cx, cy));
  }
  if (sum <= 0) return DRY;
  /* the point just past the ball's top, away from gravity */
  const top = !row(Math.floor(y - f * (r + 0.02)));
  return { wet: Math.min(1, sum / (2 * r)), k, top };
}

const SIDE_STEPS = 16;

/* A splash: a ball came into water this fast (tiles/s, the speed going in) where (x, y). strength is 0 to 1 (a full
   speed roll is about 0.4, a boost or a long fall 1). */
export interface Splash { id: number; x: number; y: number; speed: number; strength: number; vx: number; vy: number }
/* below this speed, going in makes no splash (a slow wade, a ball bobbing at the surface) */
const SPLASH_MIN = 1.5;
const splashStrength = (speed: number) => Math.max(0, Math.min(1, (speed - SPLASH_MIN) / 16));

/* Watches balls going into water, for the splash art and sound (client side only: nothing here is game state). Feed
   it every ball's position and velocity each frame; it returns the splashes since the last frame. A ball counts as
   in when it's at least a quarter wet (top-down: center over water), and must come out (under a tenth wet) before
   it can splash again, so bobbing never splashes. */
export class SplashWatch {
  private inWater = new Map<number, boolean>();
  /* a ball's wetness the last frame, for the art (0 to 1), and the depth it's in */
  wet = new Map<number, Wet>();
  update(m: ParsedMap, side: boolean, balls: readonly { id: number; x: number; y: number; vx: number; vy: number; z?: number; fl?: number; alive?: boolean }[], view: (fl: number) => ParsedMap = () => m): Splash[] {
    const out: Splash[] = [];
    if (!hasWater(m)) {
      if (this.wet.size) this.reset();
      return out;
    }
    const seen = new Set<number>();
    for (const b of balls) {
      seen.add(b.id);
      if (b.alive === false || (b.z ?? 0) > 0) {
        this.inWater.set(b.id, false);
        this.wet.delete(b.id);
        continue;
      }
      const v = view(b.fl ?? 0);
      const w = side ? wetSide(v, b.x, b.y, PHYS.ballRadius, 1, b.fl ?? 0) : wetTop(v, b.x, b.y, b.fl ?? 0);
      if (w.wet > 0) this.wet.set(b.id, w);
      else this.wet.delete(b.id);
      const was = this.inWater.get(b.id);
      const now = was ? w.wet > 0.1 : w.wet >= 0.25;
      this.inWater.set(b.id, now);
      /* (a ball seen for the first time in water, a spawn or a ball coming into view, doesn't splash) */
      if (now && was === false) {
        /* side view: mostly the speed down into it; top-down, the whole speed */
        const speed = side ? Math.hypot(b.vx * 0.6, b.vy) : Math.hypot(b.vx, b.vy);
        if (speed >= SPLASH_MIN) out.push({ id: b.id, x: b.x, y: b.y, speed, strength: splashStrength(speed), vx: b.vx, vy: b.vy });
      }
    }
    for (const id of [...this.inWater.keys()]) if (!seen.has(id)) {
      this.inWater.delete(id);
      this.wet.delete(id);
    }
    return out;
  }
  reset() {
    this.inWater.clear();
    this.wet.clear();
  }
}

