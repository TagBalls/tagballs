/* The data in kick.ts that the page draws with, the editor checks with and map publish cleans with
, moved here unchanged. It imports no sim code (no Box2D, no physics step, no room);
   kick.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import type { MapDef, ParsedMap } from '../map';
import { KEY_ACTION, PHYS } from '../constants';

export const KICK = {
  /* the gap between the two balls' edges that still counts as in reach (tiles) */
  reach: 0.45,
  /* the push (tiles/s added to the big ball): base, plus this share of your speed toward it */
  base: 3.2,
  perSpeed: 0.6,
  /* the big ball's speed after a kick is capped here (tiles/s) */
  max: 11,
  /* ticks before the next kick (0.5 s) */
  cd: 30,
  /* how far your rolling bends the kick's way from straight out from you (0: straight out) */
  bend: 0.5,
} as const;

/* Rally (small ball), MapDef.rallyBall 'small': a ball a little bigger than a player's (0.6 tiles across the middle,
   the big one 0.975, a player 0.475), about a player's weight (density 0.6: mass 0.68, a player 0.71, the big ball
   5.97), a little less bouncy than the big one and with more drag, so a kick goes fast and dies off before the far
   wall. The kick's numbers (KICK) are the same: a kick sets the ball's speed, whatever it weighs. */
const RALLY_SMALL = { radius: 0.6, density: 0.6, damping: 0.9, restitution: 0.5 } as const;
/* a Rally map's own ball (physics.ts createPuck's options), or undefined for the big one */
export const rallyBallOf = (def: Pick<MapDef, 'mode' | 'rallyBall'> | null | undefined) => (def?.mode === 'rally' && def.rallyBall === 'small' ? RALLY_SMALL : undefined);

/* the modes that kick: Rally, and the Hockey mini-game */
export const kickOn = (def: Pick<MapDef, 'mode' | 'mini'> | null | undefined) => def?.mode === 'rally' || (def?.mode === 'mini' && def.mini === 'hockey');

/* the charged kick and the big ball over a goal (pure: moved from kick.ts, delete-patch-a2) */
/* The charged kick (Rally only; the room's puck, not Hockey's): Space held counts up a tick at a time from a press,
   while the ball could kick (no Space powerup, not in a cannon or frozen, not flying, out of the countdown); a tick it
   couldn't, the charge is spent (so a press a Space powerup took, or one held through the countdown, charges nothing).
   Held at least `min` ticks, the kick fires the first tick your ball is in reach, its push times
   1 + (mul - 1) * min(1, held / full) and its cap raised the same way toward `max`. A kick (a tap's too) spends the
   charge until Space is let go; held past `lose` ticks it is lost the same way. A fresh press counts 0, so a tap is
   the kick as before. Both engines (room.ts, rally.rs) and prediction (client.ts) step it the same. */
export const CHARGE = {
  /* ticks held before a charged kick fires (0.2 s): shorter holds kick only on the fresh press, as before */
  min: 12,
  /* ticks held for the full charge (0.8 s) */
  full: 48,
  /* the push at full charge, times */
  mul: 2,
  /* the big ball's speed cap at full charge (tiles/s; KICK.max for a tap) */
  max: 14,
  /* held past this (2 s), the charge is lost until Space is let go */
  lose: 120,
} as const;
/* -1: spent (a kick, or held too long) until Space is let go */
export const CHARGE_SPENT = -1;

/* The charge after this tick's keys: `chg` the last tick's, `held` Space held last tick (BallPower.action), `ok` the ball
   could kick now (above). Run before the press chain's kick, each tick, on a Rally map. */
export function chargeStep(chg: number, keys: number, held: boolean, ok: boolean): number {
  if (!(keys & KEY_ACTION)) return 0;
  if (!ok) return CHARGE_SPENT;
  if (!held) return 0;
  if (chg < 0) return chg;
  return chg + 1 > CHARGE.lose ? CHARGE_SPENT : chg + 1;
}
/* how full a charge is, 0 to 1 (the ring, and the kick's push) */
export const chargeFrac = (chg: number) => (chg > 0 ? Math.min(1, chg / CHARGE.full) : 0);

/* the big ball over a goal (an end zone tile): the server scores it and puts it back, which prediction can't foresee,
   so prediction kicks nothing until the server's word comes (the room's goal test, room.ts checkGoal and Hockey) */
export function bigInGoal(map: ParsedMap, x: number, y: number, r: number = PHYS.puckRadius) {
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
    if (cx < 0 || cy < 0 || cx >= map.w || cy >= map.h) continue;
    const nx = Math.max(cx, Math.min(x, cx + 1)), ny = Math.max(cy, Math.min(y, cy + 1));
    if ((x - nx) ** 2 + (y - ny) ** 2 >= r * r) continue;
    if ((map.byCell[cy * map.w + cx] ?? []).some((i) => map.features[i].type === 'endzone')) return true;
  }
  return false;
}
