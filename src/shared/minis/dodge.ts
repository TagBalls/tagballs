/* Dodgeball's balls (shared/minis/groupE.ts): free on the floor, held, or flying. A throw flies in a straight line,
 slowing as it goes, until it reaches the wall in its way (worked out once, at the throw, from the room's walls) or
 slows right down; then it lies there, free. Its position on any tick is a sum both sides work out with the same code
 from the throw (where, which way, the tick, how far it can go), so the server and every browser agree exactly and
 nothing about the balls rides the snapshot: the room sends the list only when something happens (MiniState.data). */
import { Vec2 } from '../simData/geom';
import type { RayWorldLike as World } from '../simData/bodyLike';
import { CAT_WALL } from '../air';
import { DODGE } from '../simData/minis/dodge';
export { DODGE, type DodgeBall, type DodgeData, dodgeAt } from '../simData/minis/dodge';

/* how far a throw from (x, y) along (dx, dy) can go before it touches a wall: the walls in the world, the ball's radius
   off them. Worked out once, on the server, and sent with the throw. */
export function dodgeReach(world: World, x: number, y: number, dx: number, dy: number): number {
  const len = 60;
  let reach = len;
  world.rayCast(Vec2(x, y), Vec2(x + dx * len, y + dy * len), (fx, _pt, _n, frac) => {
    if (!(fx.getFilterCategoryBits() & CAT_WALL) || fx.isSensor()) return -1;
    reach = Math.min(reach, frac * len);
    return frac;
  });
  return Math.max(0, reach - DODGE.radius - 0.02);
}

/* where a throw starts: just clear of the thrower, or at the wall's face if that's nearer */
export function dodgeStart(world: World, x: number, y: number, dx: number, dy: number): [number, number] {
  const room = dodgeReach(world, x, y, dx, dy);
  const off = Math.min(DODGE.offset, room);
  return [x + dx * off, y + dy * off];
}
