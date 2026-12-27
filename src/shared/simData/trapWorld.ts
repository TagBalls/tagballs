/* The hazards' world record that prediction reads and binds (pred-out slice E), moved here unchanged from trapWorld.ts:
   the store of each world's TrapWorld (buildTrapWorld fills it there), where the features' state is read from
   (bindTrapState) and the reader. trapWorld.ts imports the store back and re-exports the rest, so the page reads a
   world's hazards with no sim module behind it. It imports no sim code; scripts/sim-data-leaf-test.mjs checks it stays
   a leaf. A world here is only a key; a body is trapWorld.ts's (its type there). */
import { boxCorners, moverAt, trapsOf, type StateFn, type TrapIx } from '../traps';
import type { ParsedMap } from '../map';
import { ALL_TRACKS } from '../layers';
import { Polygon, Vec2 } from './geom';
import { CAT_WALL } from './air';
import type { BuildWorldLike as BuildWorld } from './bodyLike';

type Body = unknown;
type World = object;

/* Each world's hazard bodies: a kinematic body per solid mover, a body per crumbling patch on a gravity map (solid
   until it breaks), and where to read the features' state. */
export interface TrapWorld {
  ix: TrapIx;
  bodies: (Body | null)[];
  crumbles: (Body | null)[];
  state: StateFn | null;
  gravity: boolean;
}
const trapWorlds = new WeakMap<World, TrapWorld>();
/* where the hazards read their features' state (the room's, or prediction's) */
export function bindTrapState(world: World, state: StateFn) {
  const tw = trapWorlds.get(world);
  if (tw) tw.state = state;
}
export const trapWorldOf = (world: World) => trapWorlds.get(world) ?? null;

/* The hazards' bodies in a world (pred-e2): moved here unchanged from trapWorld.ts, which takes it back typed with its
   own bodies, so a world built with no sim module behind it (client/game/pageWorld.ts) gets the same: a kinematic body
   per solid mover, a body per crumbling patch on a gravity map. */
export function buildTrapWorld(world: BuildWorld, map: ParsedMap, friction: number, restitution: number, layered: boolean): TrapWorld | null {
  const ix = trapsOf(map);
  if (!ix || (!ix.movers.length && !(ix.gravity && ix.crumbles.length))) return null;
  const tw: TrapWorld = { ix, bodies: [], crumbles: [], state: null, gravity: !!map.gravity };
  const lm = (l: number) => (layered ? { lm: { floors: 1 << l, tracks: ALL_TRACKS } } : {});
  for (const m of ix.movers) {
    if (!m.solid) {
      tw.bodies.push(null);
      continue;
    }
    const [x, y] = moverAt(m, 0);
    const b = world.createBody({ type: 'kinematic', position: Vec2(x, y), allowSleep: false });
    b.setUserData({ kind: 'wall', sub: 'mover' });
    const pts = boxCorners(0, 0, m.ux, m.uy, m.hw, m.hh).map(([px, py]) => Vec2(px, py));
    /* no friction: a ball standing on a platform is carried by trapsBefore, not dragged */
    const fx = b.createFixture({ shape: new Polygon(pts), friction: 0, restitution, filterCategoryBits: CAT_WALL });
    fx.setUserData({ mover: 1, ...lm(m.l) });
    tw.bodies.push(b);
  }
  if (ix.gravity) for (const C of ix.crumbles) {
    const b = world.createBody({ type: 'static' });
    b.setUserData({ kind: 'wall', sub: 'crumble' });
    /* a box per run of tiles along a row (fewer seams to catch on) */
    const cells = [...C.cells].sort((a, b2) => a - b2);
    for (let i = 0; i < cells.length;) {
      let j = i;
      while (j + 1 < cells.length && cells[j + 1] === cells[j] + 1 && ((cells[j + 1] / ix.w) | 0) === ((cells[i] / ix.w) | 0)) j++;
      const x0 = cells[i] % ix.w, y0 = (cells[i] / ix.w) | 0, n = j - i + 1;
      const pts = [Vec2(x0, y0), Vec2(x0 + n, y0), Vec2(x0 + n, y0 + 1), Vec2(x0, y0 + 1)];
      const fx = b.createFixture({ shape: new Polygon(pts), friction, restitution, filterCategoryBits: CAT_WALL });
      fx.setUserData({ mat: 0, ...lm(C.l) });
      i = j + 1;
    }
    tw.crumbles.push(b);
  }
  trapWorlds.set(world, tw);
  return tw;
}
