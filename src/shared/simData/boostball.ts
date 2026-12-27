/* The data in boostball.ts that the page draws with, the editor checks with and map publish cleans with
, moved here unchanged. It imports no sim code (no Box2D, no physics step, no room);
   boostball.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import { CAT_AIR, CAT_PUCK, type Air } from './air';
import { BB_RADIUS } from '../boostballRules';
import { Vec2 } from './geom';

export const BB = {
  /* tiles: 2.7 across */
  radius: BB_RADIUS,
  /* a player's ball has density 1 and radius 0.475 (mass 0.71); this one 0.69, about the same */
  density: 0.12,
  /* linear drag on the floor and in the air (per second, planck's) */
  damping: 0.22,
  airDamping: 0.06,
  restitution: 0.7,
  /* the restitution of a hit from a boosting or jumping ball (harder hits) */
  hitBoosted: 1,
  /* tiles/s² down while it's up */
  gravity: 14,
  /* the floor gives back this share of a landing faster than bounceMin tiles/s */
  bounce: 0.55,
  bounceMin: 2.2,
  /* a ball in the air hitting it: the big ball climbs at least that ball's climb (if rising) plus this */
  hopKick: 5,
  /* the share of a push turned into climb, by how far under its middle the hit is (tan of the contact's angle) */
  liftShare: 0.6,
  /* the most climb a hit gives (tiles/s) */
  maxClimb: 11,
  /* the most it rolls on terrain (tiles/s along the ground) */
  maxSpeed: 26,
} as const;

/* the body: physics.ts createPuck with these */
export const BB_PUCK = { radius: BB.radius, density: BB.density, damping: BB.damping, restitution: BB.restitution, cat: CAT_PUCK | CAT_AIR } as const;

/* the big ball's height state, bound to its body (the room and prediction each keep theirs; moved here from
   boostball.ts unchanged, pred-h: the page's records are keys as the room's bodies are) */
const airs = new WeakMap<object, Air>();
export const bbAirOf = (puck: object): Air => {
  let a = airs.get(puck);
  if (!a) airs.set(puck, (a = { z: 0, vz: 0 }));
  return a;
};
/* use this Air for the ball (prediction hands its LocalBall's, so the drawn height follows) */
export const bindBbAir = (puck: object, air: Air) => airs.set(puck, air);

/* put the ball on a spot, still, on the floor */
type V = { x: number; y: number };
export function bbPlace(puck: { setTransform(p: V, angle: number): void; setLinearVelocity(v: V): void; setAngularVelocity(w: number): void }, x: number, y: number) {
  puck.setTransform(Vec2(x, y), 0);
  puck.setLinearVelocity(Vec2(0, 0));
  puck.setAngularVelocity(0);
  const a = bbAirOf(puck);
  a.z = 0;
  a.vz = 0;
  a.sf = 0;
}
