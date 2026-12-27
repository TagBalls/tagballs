/* The data in physics.ts that the page draws with, the editor checks with and map publish cleans with
, moved here unchanged. It imports no sim code (no Box2D, no physics step, no room);
   physics.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import { PHYS } from '../constants';
import type { ParsedMap } from '../map';
import { layerView } from '../mapLayers';
import { WATER_TILE, hasWater, wetTop } from '../water';

/* ---------- Ball powers ----------
 What a ball has on it besides its keys: paralyzed (the shock floor), frozen solid (a Freeze Bomb) and the extra powerups' effects (size,
 mass, bounce, Magnet and Repel, Dash charges, and which powerup the action key drives). It lives on the ball's body so
 the server and prediction run the very same rules: the server sets it from the player's powerups every tick, and
 prediction from every snapshot (the counters travel in it, protocol.ts). applyInput and stepWorld read it. */
export const ACT_NONE = 0, ACT_BOMB = 1, ACT_DASH = 2, ACT_BRAKE = 3, ACT_MINE = 4, ACT_BLINK = 5, ACT_SWAP = 6, ACT_OIL = 7;
/* Grapple (shared/teamMech.ts): the action code needs a fourth bit (protocol.ts actionOf) */
export const ACT_GRAPPLE = 8;
/* Shock: a bomb (Space sets it off) whose own code tells prediction and the art it paralyzes instead of pushing */
export const ACT_SHOCK = 9;
/* Sitter (shared/sitter.ts): Space drops a block; the room (and prediction, for your own) does it before the input */
export const ACT_SITTER = 10;
/* Jet Burst (a gravity powerup, constants.ts GRAV_PU): a fresh Space thrusts you up */
export const ACT_JET = 11;
/* Slow-mo: Space slows the enemies near you (slowAround); its own code tells prediction and the art */
export const ACT_SLOW = 12;
/* Heavy (constants.ts POWER.heavyTicks): Space held makes you heavy, with the Heavy ability's physics (heavyOn) */
export const ACT_HEAVY = 13;
/* the gravity powerups a ball holds (BallPower.gp; on the wire in BallSnap.gp's low bits) */
export const GP_TRIPLE = 1, GP_GLIDE = 4;

type Floor = 'ice' | 'mud' | 'water' | null;

/* The floor under a point. */
export function floorAt(map: ParsedMap, x: number, y: number, floor = 0): Floor {
  /* (a multi-layer map: on the ball's own layer, mapLayers.ts) */
  if (floor) map = layerView(map, floor);
  const c = map.grid[Math.floor(y)]?.[Math.floor(x)];
  /* (a water pool object counts too, objects.ts) */
  return c === 'i' ? 'ice' : c === 'u' ? 'mud' : c === WATER_TILE || (hasWater(map) && wetTop(map, x, y, floor).wet > 0) ? 'water' : null;
}

/* Is any part of a ball over one of this team's speed tiles, or a neutral one (team 0: every team's)? (In the reference
 game they work while the ball overlaps the tile at all.) */
export function onTeamTile(map: ParsedMap, x: number, y: number, team: number, floor = 0) {
  if (floor) map = layerView(map, floor);
  const r = PHYS.ballRadius;
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) {
    for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
      const cell = map.byCell[cy * map.w + cx];
      if (!cell?.some((i) => map.features[i].type === 'speed' && (map.features[i].team === team || !map.features[i].team))) continue;
      const nx = Math.max(cx, Math.min(x, cx + 1)), ny = Math.max(cy, Math.min(y, cy + 1));
      if ((x - nx) ** 2 + (y - ny) ** 2 < r * r) return true;
    }
  }
  return false;
}

/* a Grapple's hook and a ball's jump state (types only: moved from physics.ts, delete-patch-a2) */
/* a Grapple's hook while it holds: where it caught, the rope's length then, and the tick it lets go by itself */
/* (x, y: where it caught. ct: a crate's contraption index when it caught a crate (shared/contraptions.ts), and the
   point on it in the crate's own frame, lx, ly: the rope then runs to that point as the crate moves) */
export interface Hook { x: number; y: number; len: number; end: number; ct?: number; lx?: number; ly?: number }
export interface JumpState {
  cooldown: number;
  /* the air jump is still there to use */
  air?: boolean;
  /* up was held last tick (an air jump needs a fresh press) */
  up?: boolean;
  /* still rising from a jump: letting go of up now cuts it short */
  rising?: boolean;
  /* sticky walls: whether one held you this tick (for tests and art; the grip itself keeps no state, so prediction's
     replays get it right) */
  gripping?: boolean;
  /* Nimble gravity: ticks a jump still works after leaving the ground (coyote time), and ticks a press waits for the
     ground (jump buffering) */
  coyote?: number;
  buf?: number;
  /* Triple Jump: air jumps left beyond the usual one (refilled on landing); down held last tick (a Ground Pound needs a
     fresh press) */
  tri?: number;
  dn?: boolean;
  /* Wall Jump: the side of the wall last touched in the air, and ticks it still counts */
  ws?: number;
  wt?: number;
  /* Box movement (shared/boxy.ts): the side of the wall last touched in the air, ticks it still counts, and ticks
     after a wall jump the keys don't steer */
  bw?: number;
  bt?: number;
  bl?: number;
  /* Wall jump (shared/wallJump.ts): the side of the wall last touched in the air (rw) and ticks it still counts (rt);
     ticks after a kick pressing back toward its wall doesn't steer (rl) and that wall's side (rd); the side of the last
     kick, for the alternating walls (rk, 0 after landing); ticks hung on walls with the Wall stick since landing (rs) */
  rw?: number;
  rt?: number;
  rl?: number;
  rd?: number;
  rk?: number;
  rs?: number;
  /* classic gravity's landings (constants.ts GRAV_FEEL): ticks the floor still counts (coy), a press waiting for the
     floor (jb), ticks a rebound is still stopped after a landing (lw), ticks in the air (af) */
  coy?: number;
  jb?: number;
  lw?: number;
  af?: number;
  /* gravity feel 2 (server-rs gravfeel.rs): the ground jump still in hand, off the floor with no jump since */
  gn?: boolean;
  /* a map with its own jump count (MapDef.jumps, server-rs gravity.rs grav-jumps): air jumps used since landing */
  an?: number;
}
