/* The data in air.ts that the page draws with, the editor checks with and map publish cleans with
, moved here unchanged. It imports no sim code (no Box2D, no physics step, no room);
   air.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import type { MapDef, ParsedMap } from '../map';
import { ruleOn, ruleValue, type Rules } from '../rules';
import { RAMP_DIR } from '../ramps';

/* Ramp tiles rise toward their arrow (shared/ramps.ts), as air.ts has it */
export { RAMP_DIR };

/* the next tile along a ramp's arrow */
const stepOf = (d: readonly [number, number]) => [Math.sign(d[0]), Math.sign(d[1])] as const;

export interface Air {
  z: number;
  vz: number;
  /* in an arena with a ceiling (shared/shell.ts): 1 while touching its curves, walls or ceiling */
  sf?: number;
}

/* Collision groups: grounded balls hit everything; a ball in the air hits walls and other balls in the air (air tags:
   physics.ts airMeet keeps only the pairs at about the same height). */
export const CAT_WALL = 0x1;
export const CAT_BALL = 0x2;
export const CAT_AIR = 0x4;
export const CAT_PUCK = 0x8;
/* the tall face at a ramp's high end: grounded balls and the rally ball hit it (balls in the air: physics.ts groundBefore
   stops one lower than its top, shared/ramps.ts) */
export const CAT_LIP = 0x10;

/* The last tile of each ramp (where the next tile along its arrow isn't the same ramp): its high edge is a lip, a
   wall to anything coming at it from beyond that edge. */
export function rampLipTiles(map: ParsedMap) {
  const out: { x: number; y: number; d: readonly [number, number] }[] = [];
  for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
    const c = map.grid[y][x];
    const d = RAMP_DIR[c];
    if (d && map.grid[y + stepOf(d)[1]]?.[x + stepOf(d)[0]] !== c) out.push({ x, y, d });
  }
  return out;
}

/* The Jump rule (custom games, rules.ts 'jump'): Map default keeps MapDef.jump, On hops on any top-down map, Off never.
   Never on a gravity map (its own jumps). Public games pass no rules, so the map decides there. */
export function hopOn(rules: Rules | undefined, def: Pick<MapDef, 'jump'> | null | undefined, gravity: boolean) {
  if (gravity) return false;
  const v = ruleValue(rules, 'jump');
  return v === 1 ? true : v === 2 ? false : !!def?.jump;
}
/* Air tags (rules.ts 'airTags', on by default, public games too): two balls in the air at about the same height bump
   and tag as on the ground (hops, ramp flights and kicker launches alike). A ball on the ground still passes under one
   in the air. Off: balls in the air pass through each other, as before. */
/* (Boostball, shared/minis/groupH.ts, plays without them: balls in the air pass each other, the big ball is what you hit) */
export const airTagsOn = (rules: Rules | undefined, def?: Pick<MapDef, 'mode' | 'mini'> | null) => (def?.mode === 'mini' && def.mini === 'boostball' ? false : ruleOn(rules, 'airTags'));

export const HOP = { lift: 6, rest: 0 } as const;
/* Jump height (rules.ts 'jumpHeight', custom games): the hop's upward speed for a height of that % of normal (height
   goes with the square of the speed). Public games pass no rules: HOP.lift. */
export const hopLift = (rules: Rules | undefined) => HOP.lift * Math.sqrt(Math.max(0.5, Math.min(3, ruleValue(rules, 'jumpHeight') / 100)));

/* off the floor (pure: moved from air.ts, delete-patch-a2) */
export const flying = (a: Air | undefined) => !!a && a.z > 0;
