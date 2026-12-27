/* Dungeon (a co-op mini-game, prototype): roll through a dungeon of rooms with friends or bots, strike what's inside
 with Space (a dash that hurts what it hits), shoot bolts with F or a click, pick up loot, level up within the run and
 beat the boss at the end. Two maps: the top-down dungeon (7 rooms, the Warden at the end) and a side-view boss
 arena (Stoneback: jump on its back, dodge its slams, volleys, charges and falling rocks).

 What both sides share lives here: the games and maps, the numbers, the foes' bodies (balls in the snapshot under ids
 FOE_ID0 and up, drawn by game/minis/dungeon.ts), the run's state on the wire (MiniState.data), and the pure sums for
 shots, shock waves, rocks and lava, which both sides work out from the tick so nothing about them rides the snapshot.
 Rules: server/minis/dungeon.ts. */
import { Circle, Vec2 } from '../simData/geom';
import type { BodyLike as Body, RayWorldLike as World } from '../simData/bodyLike';
import { CAT_WALL } from '../air';
import { PHYS } from '../constants';
import { type FoeKind, FOES } from '../simData/minis/dungeon';
export { isFoeId, DG, FOES, FS_WIND, FS_CHARGE, FS_STUN, type DgFoe, type DungeonData, heroSpeed, foeSpeed, striking, shotAt, waveAt, rockAt, lavaTop, stompOn, hazardAt, hazardKnock } from '../simData/minis/dungeon';

/* ---------- bodies ---------- */

/* a foe's ball: its size and weight (both sides, after createBall) */
export function fitFoe(body: Body, k: FoeKind) {
  const f = body.getFixtureList();
  const d = FOES[k];
  if (!f) return;
  if (f.getShape().getRadius() === d.r && f.getDensity() === d.dens) return;
  const cat = f.getFilterCategoryBits(), mask = f.getFilterMaskBits();
  body.destroyFixture(f);
  body.createFixture({ shape: new Circle(d.r), density: d.dens, friction: PHYS.ballFriction, restitution: PHYS.wallRestitution, filterCategoryBits: cat, filterMaskBits: mask });
}

/* ---------- pure sums ---------- */

/* how far a shot from (x, y) along (dx, dy) goes before a wall (its radius off it) */
export function shotReach(world: World, x: number, y: number, dx: number, dy: number, r: number, len = 40): number {
  let reach = len;
  world.rayCast(Vec2(x, y), Vec2(x + dx * len, y + dy * len), (fx, _pt, _n, frac) => {
    if (!(fx.getFilterCategoryBits() & CAT_WALL) || fx.isSensor()) return -1;
    reach = Math.min(reach, frac * len);
    return frac;
  });
  return Math.max(0, reach - r - 0.02);
}
