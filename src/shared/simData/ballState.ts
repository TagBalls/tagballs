/* A ball's own state as physics.ts keeps it (pred-out slice B): its power (the weak map keyed by its body), its shape,
   its floor, whether it is up in the air, and the per-world rules set before each step (ball shape, ball collisions,
   air rules). Moved here unchanged; it imports no sim code (no Box2D, no physics step, no room), so the page reads it
   with no engine. physics.ts imports it back and re-exports the same names, so the room and every old import play the
   same. Bodies are typed by the members read here (simData/bodyLike.ts). scripts/sim-data-leaf-test.mjs checks it
   stays a leaf. */
import { GRAV_PU, PHYS } from '../constants';
import type { CollideMode } from '../ballRules';
import { floorOf, layerOf } from '../layers';
import { CAT_AIR, HOP } from './air';
import { newPieceState, type PieceState } from './pieces';
import { ACT_NONE, GP_TRIPLE, type Hook, type JumpState } from './physics';
import type { AbState } from './abilities';
import type { BallBodyLike, WorldLike } from './bodyLike';

export interface BallUserData {
  kind: 'ball';
  id: number;
}

/* ---------- Ball powers ----------
 (what a ball has on it besides its keys: simData/physics.ts has the section's head and the action codes ACT_*, GP_*) */
/* a gravity powerup's moment, for effects: an air jump (Triple Jump), a wall kick, a jet, a pound's landing */
export interface GpFx { k: 'air' | 'wall' | 'jet' | 'pound'; id: number; x: number; y: number }
export interface BallPower extends PieceState {
  /* the ball's team (Magnet, Repel and Freeze Bomb move or freeze only the other team) */
  team: number;
  /* ticks still paralyzed (the shock floor; `stun` in code and on the wire): keys do nothing, the ball glides as on ice */
  stun: number;
  /* ticks still frozen solid (a Freeze Bomb): the ball stays put, ignores its keys and powers' actions, and other balls
     bounce off it as off a very heavy block (stepWorld). Nothing moves it: bombs, boosts, poosts, fields, ropes. */
  frozen: number;
  /* ticks before a shock floor can paralyze it again (held full while it's on one) */
  lock: number;
  /* ticks still slowed by an enemy's Slow-mo (slowAround): lower top speed and acceleration, speed over it bleeds off */
  slow: number;
  /* Dash, Blink and Oil charges left, and ticks before the next dash or blink */
  dash: number;
  blink: number;
  oil: number;
  dashCd: number;
  /* Oily tracks: steps of POWER.oilyStep ticks it stays oily (set full on a dropped slick), leaving trail oil */
  oily: number;
  /* carrying a flag (a blink can't take it through a gate) */
  carrier: boolean;
  /* the action key was held last tick (a dash needs a fresh press) */
  action: boolean;
  /* the Jump key (constants.ts KEY_JUMP) was held last tick (a hop needs a fresh press); kept by hopWanted and airKeys */
  jumpKey?: boolean;
  /* what the action key does: ACT_BOMB, ACT_DASH, ACT_BRAKE, ACT_MINE, ACT_BLINK, ACT_SWAP, ACT_OIL or nothing */
  act: number;
  /* radius as a share of normal, density, acceleration multiple, restitution (0: normal) */
  scale: number;
  density: number;
  accel: number;
  bounce: number;
  magnet: boolean;
  repel: boolean;
  /* a sticky wall held it still this tick (applyInput): a tether's anchor, the rope moves only the other ball */
  anchor?: boolean;
  /* Grapple: hooks left, and the hook out (null: none). The room sets them; prediction from the game state (setHooks). */
  grapple?: number;
  hook?: Hook | null;
  /* Sitter: blocks left to drop (the room's count; prediction's from the game state) */
  sit?: number;
  /* the gravity powerups held (GP_*, the room's; prediction's from the snapshot), Jet Burst's charges, and a Ground
     Pound under way: the way it's slamming (1 down, -1 up in a flip zone), 0 when not */
  gp?: number;
  jet?: number;
  pounding?: number;
  /* Abilities (shared/abilities.ts): keys held, the rope, heading, draw and fuel; missing in a game without them */
  ab?: AbState;
  /* the Heavy powerup: ticks of heavy left to spend, and heavy now (Space held with some left; applyInput) */
  hvy?: number;
  hvOn?: boolean;
  /* Rocket and Spin dash as the snapshot has them (protocol.ts BallSnap.sr: gauge | charge << 8 | bits << 16) */
  sr?: number;
}
/* Is this ball heavy now: the Heavy ability's key held, or the Heavy powerup on? Both run the same physics (ABIL.heavy). */
export const heavyOn = (p: BallPower | undefined) => !!p && (!!p.ab?.hv || !!p.hvOn);
export const powers = new WeakMap<BallBodyLike, BallPower>();
/* The bodies with powers (players' balls, and whatever powerOf was asked for), in the world's own order: the step's
   per-ball hooks walk this instead of every body (a ball pit's hundred balls, the walls). Rebuilt when a body comes or
   goes or gets powers. */
/* (physics.ts powered() keeps the list; it reads the count here, and createBall bumps it with powersBump) */
let powersVersion = 0;
export function powersBump() {
  powersVersion++;
}
/* (every field there from the start, the optional ones as undefined: one shape for every ball's power, so code that
   reads them stays optimized; see room.ts PLAYER_SLOTS) */
export const newPower = (): BallPower => ({ ...newPieceState(), team: 0, stun: 0, frozen: 0, lock: 0, slow: 0, dash: 0, blink: 0, oil: 0, dashCd: 0, oily: 0, carrier: false, action: false, act: ACT_NONE, scale: 1, density: 1, accel: 1, bounce: 0, magnet: false, repel: false, grapple: 0, hook: null, sit: 0, gp: 0, jet: 0, pounding: 0, jumpKey: undefined, anchor: undefined, ab: undefined, drop: undefined, jumped: undefined, hvy: 0, hvOn: false });
export function powerOf(body: BallBodyLike): BallPower {
  let p = powers.get(body);
  if (!p) {
    powers.set(body, (p = newPower()));
    powersVersion++;
  }
  return p;
}
/* a body's power when it has one, making none (powerOf makes one and bumps powersVersion): the page's guesses read
   with it (client/game/guess.ts), as physics.ts reads `powers.get` */
export const powerIf = (body: BallBodyLike): BallPower | undefined => powers.get(body);
/* Is the ball in a cannon (pieces.ts)? It can't be touched, tagged or popped there. */
export const inCannon = (body: BallBodyLike | null | undefined) => !!body && !!powers.get(body)?.can;
/* the ball's radius now */
export function radiusOf(body: BallBodyLike | null | undefined) {
  const s = body?.getFixtureList()?.getShape();
  return s ? s.getRadius() : PHYS.ballRadius;
}
export const isFrozen = (body: BallBodyLike | null | undefined) => !!body && (powers.get(body)?.frozen ?? 0) > 0;

/* Ball shapes (shared/shapes.ts): the shape every ball in this world plays (0: the ball), set by the room and by
   prediction before each step like the air rules; createBall and fitBall build it. */
export const worldShape = new WeakMap<WorldLike, number>();
export function setBallShape(world: WorldLike, shape: number) {
  if (shape) worldShape.set(world, shape);
  else worldShape.delete(world);
}
/* the shape a ball's fixtures were built as (0, or missing: a circle) */
export const bodyShape = new WeakMap<BallBodyLike, number>();
export const shapeOfBody = (body: BallBodyLike) => bodyShape.get(body) ?? 0;

/* Ball collisions in mini games (shared/ballRules.ts): the room's mode, and prediction's from the room's rules and map.
   Missing (the default) is 'on', so a world nobody set plays exactly as before. */
const ballPass = new WeakMap<WorldLike, Exclude<CollideMode, 'on'>>();
export function setBallPass(world: WorldLike, mode: CollideMode) {
  if (mode === 'on') ballPass.delete(world);
  else ballPass.set(world, mode);
}
/* Jump and air tags (air.ts hopOn, airTagsOn): the game's, set by the room and prediction before each step. A world
   nobody set hops by its map's Jumping and has air tags on (their defaults). */
const airRules = new WeakMap<WorldLike, { hop: boolean; tags: boolean; lift: number }>();
/* (lift: the hop's upward speed, shared/air.ts hopLift; HOP.lift unless a custom game sets Jump height) */
export function setAirRules(world: WorldLike, hop: boolean, tags: boolean, lift: number = HOP.lift) {
  const r = airRules.get(world);
  if (r) {
    r.hop = hop;
    r.tags = tags;
    r.lift = lift;
  } else airRules.set(world, { hop, tags, lift });
}
/* the world's air tags as setAirRules set them; undefined when nobody did (physics.ts airMeet reads
   `airRules.get(world)?.tags`, the same) */
export const airTagsOf = (world: WorldLike): boolean | undefined => airRules.get(world)?.tags;

export function jumpsLeft(j: JumpState, airJump: boolean, nim: boolean, jumps?: number): number {
  /* (gravity feel 2: a roll off a ledge keeps the ground jump, gn) */
  const ground = !!j.gripping || ((nim ? (j.coyote ?? 0) > 0 : (j.coy ?? 0) > 0) && !j.rising) || (!nim && !!j.gn);
  if (jumps !== undefined && !nim) {
    const air = !j.air ? 0 : jumps < 0 ? 9 : Math.max(0, Math.max(0, jumps - 1) - (j.an ?? 0));
    return (ground && jumps !== 0 ? 1 : 0) + air + (j.tri ?? 0);
  }
  return (ground ? 1 : 0) + (airJump && !nim && j.air ? 1 : 0) + (j.tri ?? 0);
}
/* the most it can have: on the floor (gp: the gravity powerups held, BallPower.gp) */
export function jumpsMost(airJump: boolean, nim: boolean, gp: number, jumps?: number): number {
  if (jumps !== undefined && !nim) return jumps < 0 ? 0 : jumps + (gp & GP_TRIPLE ? 1 : 0);
  const air = airJump && !nim ? 1 : 0;
  return 1 + air + (gp & GP_TRIPLE ? GRAV_PU.tripleAir - air : 0);
}

/* A ball sent to another layer (a portal): its floor now, keeping nothing of a loop's track. */
export function setFloor(body: BallBodyLike, floor: number) {
  const p = powerOf(body);
  p.layer = layerOf(floor, 0);
}
/* the floor a ball is on (layers.ts; 0 the ground) */
export const floorOfBody = (body: BallBodyLike | null | undefined) => (body ? floorOf(powers.get(body)?.layer ?? 0) : 0);

/* a ball up in the air (off a ramp) passes over floor things (its fixture in the air's collision group, CAT_AIR) */
export const airborne = (b: BallBodyLike) => {
  const f = b.getFixtureList();
  return !!f && (f.getFilterCategoryBits() & CAT_AIR) !== 0;
};
