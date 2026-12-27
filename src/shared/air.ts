/* Ramps and flying. The world is flat, so height is one extra number per ball (z, in tiles, and its speed vz), over the
 ground under it (terrain and real ramps, shared/terrain.ts and ramps.ts). Shared by the server and prediction, so both
 fly the same arc. */
import type { BodyLike as Body, WorldLike as World } from './simData/bodyLike';
import { PHYS } from './constants';
import type { ParsedMap } from './map';
import { TERRAIN, newSample, sampleTerrain, type Terrain, type TerrainSample } from './terrain';
import { shellOfWorld } from './shell';
import { newRampSample, rampSample } from './ramps';
import { type Air, CAT_AIR, CAT_BALL, CAT_WALL, flying } from './simData/air';
export { type Air, CAT_WALL, CAT_BALL, CAT_AIR, hopOn, airTagsOn, hopLift, flying } from './simData/air';

/* Each ball's height, for air tags (physics.ts airMeet): the room and prediction bind a ball's Air to its body when it
   is made, and stepAir and startHop bind it again each time, so the pre-solve and the touch rules read the same z. */
const airs = new WeakMap<Body, Air>();
export function bindAir(body: Body, air: Air) {
  airs.set(body, air);
}
export const airOf = (body: Body) => airs.get(body);

/* Terrain (shared/terrain.ts): a world's ground, bound by createWorld (none on a flat map). On terrain z stays the height
   over the ground under the ball (so flying() and everything that asks it keep their meaning, and the snapshot's z is
   that), vz is the real climb, and a ball's height is the ground's plus z. */
const worldTerrain = new WeakMap<World, Terrain>();
export function bindTerrain(world: World, T: Terrain | null) {
  if (T) worldTerrain.set(world, T);
  else worldTerrain.delete(world);
}

/* The ground: smooth terrain and real ramps (shared/ramps.ts) together, bound by createWorld on a map with either (none on
   a flat map with no ramps, which runs as it always has). Ramps are per layer, so the ground asks for a ball's layer's
   view. On the ground z stays a ball's height over the ground under it; its real height is the ground's plus z. */
export interface Ground { T: Terrain | null; ramps: boolean; viewOf: (body: Body) => ParsedMap }
const worldGround = new WeakMap<World, Ground>();
export function bindGround(world: World, G: Ground | null) {
  if (G) worldGround.set(world, G);
  else worldGround.delete(world);
}
export const groundOfWorld = (world: World) => worldGround.get(world) ?? null;
/* a terrain sample plus the ramps' share of it (rh, rx, ry: the ramp height and slope, already added in) */
interface GroundSample extends TerrainSample { rh: number; rx: number; ry: number }
const newGroundSample = (): GroundSample => ({ ...newSample(), rh: 0, rx: 0, ry: 0 });
const RSG = newRampSample();
function sampleGround(G: Ground, view: ParsedMap, x: number, y: number, out: GroundSample): GroundSample {
  if (G.T) sampleTerrain(G.T, x, y, out);
  else out.h = out.hx = out.hy = out.hxx = out.hxy = out.hyy = 0;
  if (G.ramps) {
    rampSample(view, x, y, RSG);
    out.rh = RSG.h;
    out.rx = RSG.hx;
    out.ry = RSG.hy;
    out.h += RSG.h;
    out.hx += RSG.hx;
    out.hy += RSG.hy;
  } else out.rh = out.rx = out.ry = 0;
  return out;
}
const GS0 = newGroundSample();
/* the ground's height under a ball (0 on a flat map) */
function groundOf(body: Body) {
  const G = worldGround.get(body.getWorld());
  if (!G) return 0;
  const q = body.getPosition();
  return sampleGround(G, G.viewOf(body), q.x, q.y, GS0).h;
}
/* a ball's height: over the ground on a flat map; the ground's plus that on terrain and ramps (air tags compare these) */
export const heightOf = (body: Body) => (airs.get(body)?.z ?? 0) + groundOf(body);
const GS = newGroundSample();
/* the slope under a ball, capped at TERRAIN.maxSlope (written into S) */
function slopeAt(G: Ground, view: ParsedMap, x: number, y: number, S: GroundSample) {
  sampleGround(G, view, x, y, S);
  const g2 = S.hx * S.hx + S.hy * S.hy;
  if (g2 > TERRAIN.maxSlope * TERRAIN.maxSlope) {
    const k = TERRAIN.maxSlope / Math.sqrt(g2);
    S.hx *= k;
    S.hy *= k;
  }
  return S;
}
/* how fast a ball on the ground is climbing (its velocity along the slope; 0 on a flat map) */
export function groundVz(body: Body) {
  const G = worldGround.get(body.getWorld());
  if (!G) return 0;
  const q = body.getPosition(), v = body.getLinearVelocity();
  slopeAt(G, G.viewOf(body), q.x, q.y, GS);
  return GS.hx * v.x + GS.hy * v.y;
}

export function setFlying(body: Body, on: boolean) {
  /* (in an arena with a ceiling, shared/shell.ts, every ball keeps meeting every other: air.ts airMeet's 3D test decides) */
  if (shellOfWorld(body.getWorld())) {
    body.setLinearDamping(on ? PHYS.airDamping : PHYS.damping);
    return;
  }
  for (let f = body.getFixtureList(); f; f = f.getNext()) {
    f.setFilterData({ groupIndex: 0, categoryBits: on ? CAT_AIR : CAT_BALL, maskBits: on ? CAT_WALL | CAT_AIR : 0xffff });
  }
  body.setLinearDamping(on ? PHYS.airDamping : PHYS.damping);
}

export function land(body: Body, air: Air) {
  air.z = 0;
  air.vz = 0;
  air.sf = 0;
  setFlying(body, false);
}

