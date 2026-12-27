/* The page's guesses between the Rust predictor's steps (PRED-OUT slice D): what client.ts sets on its mirror bodies when
   a boost pad, a pop's push, a dash's aim, a bomb going off or a tag happens before the predictor hears of it. Each is
   shared/physics.ts's function copied with the same operations in the same order, so every number is the same to the
   last bit (a guess's set reaches the predictor before its next step): boosted, boostOnTeamTile, dashAim, poost,
   freezeAround, shockAround, slowAround, ballsMeet (with airMeet), poostTagOrder, and blinkSpot (the preview ring; it
   sets nothing).
   No engine code: no physics.ts world, no Box2D. The body setters copy what they are given (b2/world.ts B3Body,
   game/rec.ts RecBody), so a plain { x, y } stands for physics.ts's Vec2. What physics.ts keeps per ball and per world
   comes from the same maps in the leaves (simData/ballState.ts, simData/worldLists.ts), read with readers that create
   nothing. ballsMeet reads a ball's height and the arena from air.ts and shell.ts as physics.ts does (shell.ts still
   value-imports Vec2 from b2/geom until slice G moves it). scripts/guess-same-test.ts proves each against the
   original. */
import { DT, KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, PHYS, POWER } from '../../shared/constants';
import { ONEWAY_DIR, charAt, doorOpenAt, isDiagChar, isSolidChar, type ParsedMap } from '../../shared/map';
import type { Phys } from '../../shared/rules';
import { onTeamTile } from '../../shared/simData/physics';
import { CLASSIC_TUNE } from '../../shared/classicTuneLive';
import { SUPER_BOOST } from '../../shared/superBoostLive';
import { floorOf, layersMeet } from '../../shared/layers';
import { layerView } from '../../shared/mapLayers';
import { objLocal } from '../../shared/objects';
import { airOf, groundOfWorld, heightOf } from '../../shared/air';
import { shellOfWorld } from '../../shared/shell';
import { airborne, airTagsOf, isFrozen, powerIf, radiusOf, type BallPower, type BallUserData } from '../../shared/simData/ballState';
import { B2_BOUNCE, extras as worldLists, stepsOfWorld, touchMet, touchOf, worldBallBounce, type WorldLists } from '../../shared/simData/worldLists';
import type { BallBodyLike, BallFixtureLike, WorldLike } from '../../shared/simData/bodyLike';

type V = { x: number; y: number };
/* the members of a ball's body a guess calls (b2/world.ts B3Body has each; types only) */
interface GuessBody {
  getPosition(): V;
  getLinearVelocity(): V;
  setLinearVelocity(v: V): void;
}

/* A boost along (ux, uy): physics.ts boosted, the same sums. */
export function boosted(vx: number, vy: number, ux: number, uy: number, teamTile: boolean, phys: Phys = PHYS): [number, number] {
  if (phys.boostTo > 0) {
    const m = Math.hypot(ux, uy);
    if (m < 1e-6) return [vx, vy];
    let to = phys.boostTo;
    if (phys.superBoost) {
      const along = (vx * ux + vy * uy) / m;
      const extra = Math.min(along, phys.speedTileMax) - phys.maxSpeed;
      if (extra > 0.5 && (teamTile || along <= phys.speedTileMax + 0.5)) to += extra;
      if (SUPER_BOOST.on && teamTile) to += phys.boostTo * (SUPER_BOOST.mul - 1);
    }
    if (CLASSIC_TUNE.on) to *= m / Math.max(Math.abs(ux), Math.abs(uy));
    return [(ux / m) * to, (uy / m) * to];
  }
  const along = vx * ux + vy * uy;
  const tileTop = phys.superBoost ? phys.speedTileMax : phys.maxSpeed;
  const carried = along > tileTop + 0.5 ? phys.maxSpeed : Math.max(phys.maxSpeed, Math.min(along, tileTop + 0.5));
  const bonus = SUPER_BOOST.on && teamTile && phys.superBoost ? (phys.maxSpeed + phys.boostImpulse) * (SUPER_BOOST.mul - 1) : 0;
  const cap = Math.max(teamTile && phys.superBoost ? phys.speedTileMax : 0, carried) + phys.boostImpulse + bonus;
  const add = Math.max(0, Math.min(phys.boostImpulse + bonus, cap - along));
  return [vx + ux * add, vy + uy * add];
}

/* Is a ball taking a boost along (ux, uy) over its team's tiles (or just off them, with super boosts)? physics.ts
   boostOnTeamTile. */
export function boostOnTeamTile(map: ParsedMap, x: number, y: number, ux: number, uy: number, team: number, floor = 0) {
  if (onTeamTile(map, x, y, team, floor)) return true;
  return SUPER_BOOST.on && onTeamTile(map, x - ux * SUPER_BOOST.back, y - uy * SUPER_BOOST.back, team, floor);
}

/* The way a dash goes: the keys, else the way you're rolling; null when neither says. physics.ts dashAim (its aim). */
export function dashAim(body: Pick<GuessBody, 'getLinearVelocity'>, keys: number): [number, number] | null {
  let ux = (keys & KEY_RIGHT ? 1 : 0) - (keys & KEY_LEFT ? 1 : 0), uy = (keys & KEY_DOWN ? 1 : 0) - (keys & KEY_UP ? 1 : 0);
  if (!ux && !uy) {
    const v = body.getLinearVelocity();
    ux = v.x;
    uy = v.y;
  }
  const l = Math.hypot(ux, uy);
  return l < 0.2 ? null : [ux / l, uy / l];
}

/* A poost: the push a ball gets from a ball popping at (x, y), popImpulse at the center, nothing at popRadius; none on
   a ball frozen solid. physics.ts poost. */
export function poost(body: GuessBody, x: number, y: number, P: Phys = PHYS) {
  if (isFrozen(body as unknown as Parameters<typeof isFrozen>[0])) return;
  const pos = body.getPosition();
  const dx = pos.x - x, dy = pos.y - y;
  const d = Math.hypot(dx, dy);
  if (d > P.popRadius) return;
  const k = P.popImpulse * (1 - d / P.popRadius);
  const nx = d > 1e-4 ? dx / d : 0, ny = d > 1e-4 ? dy / d : -1;
  const v = body.getLinearVelocity();
  body.setLinearVelocity({ x: v.x + nx * k, y: v.y + ny * k });
}

/* ---------- around a bomb: Freeze Bomb, Shock, Slow-mo (physics.ts freezeAround, shockAround, slowAround) ---------- */
/* the members of a body in the world's list a bomb's guess calls (B3Body and RecBody have each; types only) */
interface GuessWorldBody extends BallBodyLike, GuessBody {
  getNext(): GuessWorldBody | null;
  isActive(): boolean;
  setAngularVelocity(w: number): void;
}
interface GuessWorld extends WorldLike {
  getBodyList(): GuessWorldBody | null;
}

/* A Freeze Bomb going off at (x, y): every ball of another team within its radius, on the floor (not in a cannon), is
   frozen solid and stops dead. Returns how many. floor: the layer it went off on (below 0, any). */
export function freezeAround(world: GuessWorld, x: number, y: number, team: number, floor = -1) {
  let n = 0;
  for (let b = world.getBodyList(); b; b = b.getNext()) {
    const p = powerIf(b);
    if (!p || !b.isActive() || airborne(b) || p.team === team || !p.team || p.can || (floor >= 0 && floorOf(p.layer) !== floor)) continue;
    const q = b.getPosition();
    if ((q.x - x) ** 2 + (q.y - y) ** 2 > POWER.freezeRadius ** 2) continue;
    p.frozen = Math.max(p.frozen, POWER.freezeTicks);
    b.setLinearVelocity({ x: 0, y: 0 });
    b.setAngularVelocity(0);
    n++;
  }
  return n;
}

/* A Shock going off at (x, y): every ball of another team within its radius, on the floor (not in a cannon) and on the
   layer it went off on (below 0, any), is paralyzed. Returns the ids of the balls it caught. */
export function shockAround(world: GuessWorld, x: number, y: number, team: number, floor = -1) {
  const hit: number[] = [];
  for (let b = world.getBodyList(); b; b = b.getNext()) {
    const p = powerIf(b);
    if (!p || !b.isActive() || airborne(b) || p.team === team || !p.team || p.can || (floor >= 0 && floorOf(p.layer) !== floor)) continue;
    const q = b.getPosition();
    if ((q.x - x) ** 2 + (q.y - y) ** 2 > POWER.shockRadius ** 2) continue;
    p.stun = Math.max(p.stun, POWER.shockTicks);
    hit.push((b.getUserData() as BallUserData | null)?.id ?? -1);
  }
  return hit;
}

/* A Slow-mo going off at (x, y): every ball of another team within its radius, on the floor (not in a cannon) and on the
   layer it went off on (below 0, any), is slowed for slowTicks. Returns the ids of the balls it caught. */
export function slowAround(world: GuessWorld, x: number, y: number, team: number, floor = -1) {
  const hit: number[] = [];
  for (let b = world.getBodyList(); b; b = b.getNext()) {
    const p = powerIf(b);
    if (!p || !b.isActive() || airborne(b) || p.team === team || !p.team || p.can || (floor >= 0 && floorOf(p.layer) !== floor)) continue;
    const q = b.getPosition();
    if ((q.x - x) ** 2 + (q.y - y) ** 2 > POWER.slowRadius ** 2) continue;
    p.slow = Math.max(p.slow, POWER.slowTicks);
    hit.push((b.getUserData() as BallUserData | null)?.id ?? -1);
  }
  return hit;
}

/* ---------- touches (physics.ts ballsMeet and airMeet) ---------- */
/* a ball's body as air.ts and shell.ts take it */
type AirBody = Parameters<typeof airOf>[0];
/* Do these two balls meet in height? physics.ts airMeet: in an arena with a ceiling, when they overlap in 3D; both on the
   ground, yes (on terrain, when their heights overlap); one in the air and one not, never; both in the air, when air
   tags are on and their heights are within their two radii. */
function airMeet(a: AirBody, b: AirBody) {
  if (shellOfWorld(a.getWorld())) {
    const p = a.getPosition(), q = b.getPosition(), R = radiusOf(a) + radiusOf(b);
    const dh = (airOf(a)?.z ?? 0) + radiusOf(a) - (airOf(b)?.z ?? 0) - radiusOf(b);
    return (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + dh * dh < R * R;
  }
  const fa = airborne(a), fb = airborne(b);
  if (!fa && !fb) return !groundOfWorld(a.getWorld()) || Math.abs(heightOf(a) - heightOf(b)) < radiusOf(a) + radiusOf(b);
  if (fa !== fb || airTagsOf(a.getWorld()) === false) return false;
  return Math.abs(heightOf(a) - heightOf(b)) < radiusOf(a) + radiusOf(b);
}
/* Do these two balls touch, tag and grab each other (the same floor, neither in a cannon, and at about the same height)?
   physics.ts ballsMeet. */
export function ballsMeet(a: AirBody, b: AirBody) {
  const pa = powerIf(a), pb = powerIf(b);
  return !pa?.can && !pb?.can && layersMeet(pa?.layer ?? 0, pb?.layer ?? 0) && airMeet(a, b);
}

/* the members of a ball's body poostTagOrder calls */
interface TagBody extends BallBodyLike, GuessBody {
  getWorld(): WorldLike;
  getFixtureList(): (BallFixtureLike & { getRestitution(): number; getFriction(): number }) | null;
  getMass(): number;
  getInertia(): number;
  getAngularVelocity(): number;
  setAngularVelocity(w: number): void;
}
export function poostTagOrder(popper: TagBody, popped: TagBody, P: Phys = PHYS, met = false): number {
  if (!CLASSIC_TUNE.on || !P.popAll || (powerIf(popper)?.frozen ?? 0) > 0) return 0;
  const world = popper.getWorld();
  const n = stepsOfWorld(world);
  let a = touchOf(popper), b = touchOf(popped);
  if (n === undefined || !a || !b || worldBallBounce.has(world)) return 0;
  if (!(a.n === n && b.n === n)) {
    const m = met ? touchMet(world, popper, popped) : undefined;
    if (!m) return 0;
    [a, b] = m;
  }
  const pp = popper.getPosition(), pv = popped.getPosition();
  const dx = pp.x - pv.x, dy = pp.y - pv.y, d = Math.hypot(dx, dy);
  if (d < 1e-4 || d >= P.popRadius) return 0;
  const k = P.popImpulse * (1 - d / P.popRadius);
  const ex = a.px - b.px, ey = a.py - b.py, e0 = Math.hypot(ex, ey);
  if (e0 < 1e-4) return 0;
  const nx = ex / e0, ny = ey / e0, tx = -ny, ty = nx;
  const damp = 1 / (1 + DT * P.damping), dampW = 1 / (1 + DT * P.angularDamping);
  const kt = P.popImpulse * Math.max(0, 1 - e0 / P.popRadius) * damp;
  const fa = popper.getFixtureList(), fb = popped.getFixtureList();
  const rest = Math.max(fa?.getRestitution() ?? P.ballRestitution, fb?.getRestitution() ?? P.ballRestitution);
  const fric = Math.sqrt((fa?.getFriction() ?? P.ballFriction) * (fb?.getFriction() ?? P.ballFriction));
  const thresh = B2_BOUNCE.velocityThreshold * B2_BOUNCE.lengthUnitsPerMeter;
  const ma = popper.getMass(), mb = popped.getMass(), ia = popper.getInertia(), ib = popped.getInertia();
  if (!(ma > 0 && mb > 0 && ia > 0 && ib > 0)) return 0;
  const ra = radiusOf(popper), rb = radiusOf(popped);
  const mn = 1 / (1 / ma + 1 / mb), mt = 1 / (1 / ma + 1 / mb + (ra * ra) / ia + (rb * rb) / ib);
  const vn = ((a.x - b.x) * nx + (a.y - b.y) * ny) * damp;
  const vt = ((a.x - b.x) * tx + (a.y - b.y) * ty) * damp - (a.w * ra + b.w * rb) * dampW;
  const jn = (v: number) => (v < 0 ? -(1 + (v < -thresh ? rest : 0)) * v * mn : 0);
  const jt = (j: number) => Math.max(-fric * j, Math.min(fric * j, -vt * mt));
  const jo = jn(vn), jp = jn(vn + kt);
  const dn = (jp - jo) / ma, dt = (jt(jp) - jt(jo)) / ma;
  const v = popper.getLinearVelocity();
  popper.setLinearVelocity({ x: v.x + kt * nx - k * dx / d + dn * nx + dt * tx, y: v.y + kt * ny - k * dy / d + dn * ny + dt * ty });
  popper.setAngularVelocity(popper.getAngularVelocity() - ((jt(jp) - jt(jo)) * ra) / ia);
  return kt - k + dn;
}

/* ---------- the blink preview (physics.ts blinkSpot, blinkTarget, blinkClear, clearAt, reachOf) ---------- */
/* Where a Blink pressed now with these keys would land your ball (the rule the room's blink and the predictor's use),
   or null (no aim, nowhere clear). Reads the world's record as physics.ts does: its map (a layer's view on a map of
   layers), tick (doors), free objects and button walls' bodies. Sets nothing. */
interface BlinkBody extends BallBodyLike, GuessBody {
  getWorld(): WorldLike;
}
export function blinkSpot(body: BlinkBody, keys: number): [number, number] | null {
  const pw = powerIf(body);
  return pw ? blinkTarget(body, keys, pw) : null;
}
/* (the landing a blink with these keys would take, also your Blink item's move: game/itemStep.ts itemBlink) */
export function blinkTarget(body: BlinkBody, keys: number, pw: BallPower): [number, number] | null {
  const ex0 = worldLists.get(body.getWorld());
  const ex = ex0?.layered ? { ...ex0, map: layerView(ex0.map, floorOf(pw.layer)) } : ex0;
  const u = dashAim(body, keys);
  if (!ex || !u) return null;
  const p = body.getPosition(), r = radiusOf(body);
  const x0 = p.x, y0 = p.y;
  const STEP = 0.05, N = Math.round(POWER.blinkDist / STEP);
  let far = N;
  if (pw.carrier) {
    for (let i = 1; i <= N; i++) if (gateUnder(ex, x0 + u[0] * i * STEP, y0 + u[1] * i * STEP, r)) { far = i - 1; break; }
  }
  for (let i = far; i >= 1; i--) {
    const x = x0 + u[0] * i * STEP, y = y0 + u[1] * i * STEP;
    if (blinkClear(ex, x, y, r, pw.carrier)) return [x, y];
  }
  return null;
}
/* Is a ball of radius r clear at (x, y)? Walls (diagonal ones whole), one-way walls, shut doors, bumper posts; for a
   flag carrier any gate tile too. */
function clearAt(ex: WorldLists, x: number, y: number, r: number, carrier: boolean) {
  const m = ex.map;
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
    const nx = Math.max(cx, Math.min(x, cx + 1)), ny = Math.max(cy, Math.min(y, cy + 1));
    if ((x - nx) ** 2 + (y - ny) ** 2 >= r * r) continue;
    const c = charAt(m, cx, cy);
    if (isSolidChar(c) || isDiagChar(c) || ONEWAY_DIR[c] || c === 'O') return false;
    if ((c === 't' || c === 'T') && !doorOpenAt(ex.tick, c === 'T' ? 1 : 0)) return false;
    if (carrier && (c === 'g' || c === 'k' || c === 'h' || c === 'j')) return false;
  }
  return true;
}
/* the tiles a ball of radius r at (x, y) overlaps */
function eachUnder(x: number, y: number, r: number, f: (cx: number, cy: number) => boolean | void) {
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
    const nx = Math.max(cx, Math.min(x, cx + 1)), ny = Math.max(cy, Math.min(y, cy + 1));
    if ((x - nx) ** 2 + (y - ny) ** 2 >= r * r) continue;
    if (f(cx, cy)) return true;
  }
  return false;
}
const isGateChar = (c: string) => c === 'g' || c === 'k' || c === 'h' || c === 'j' || c === 'U' || c === 'I' || c === 'J' || c === 'K';
const gateUnder = (ex: WorldLists, x: number, y: number, r: number) => eachUnder(x, y, r, (cx, cy) => isGateChar(charAt(ex.map, cx, cy)));
const bwallShut = (ex: WorldLists, w: WorldLists['bwalls'][number]) => {
  const st = ex.featState?.(w.i);
  return st === undefined ? w.shutFirst : st !== 0;
};
/* Can a blink land a ball of radius r at (x, y)? Clear as clearAt has it, inside the map, not in a free magnet block or
   on a free bumper or white hole, its tile one a ball can roll to, and none of it on a spike, black hole, empty space,
   a drawn wall or a shut button wall. */
function blinkClear(ex: WorldLists, x: number, y: number, r: number, carrier: boolean) {
  const m = ex.map;
  if (x - r < 0 || y - r < 0 || x + r > m.w || y + r > m.h) return false;
  if (!clearAt(ex, x, y, r, carrier)) return false;
  if (ex.ob) for (const o of ex.ob.list) {
    if (o.kind === 'magnet') {
      const [a, b] = objLocal(o, x, y);
      if (Math.abs(a) < o.w / 2 + r && Math.abs(b) < o.h / 2 + r) return false;
    } else if ((o.kind === 'bumper' || o.kind === 'whitehole') && (o.x - x) ** 2 + (o.y - y) ** 2 < (r + 0.4) ** 2) return false;
  }
  if (!reachOf(m)[Math.floor(y) * m.w + Math.floor(x)]) return false;
  return !eachUnder(x, y, r, (cx, cy) => {
    const c = charAt(m, cx, cy);
    if (c === '*' || c === 'G' || c === ' ' || m.cover?.[cy * m.w + cx]) return true;
    /* (a button wall shut now: the state the server last sent, simData/worldLists.ts bindFeatures, as the step's
       setButtonWalls reads it and as rustPredictState.ts sends it to the predictor; `shutFirst` before any word. Not
       the wall's body: nothing steps the page's world, so its body keeps its first state for the whole map) */
    if (c === 'd' || c === 'D') return ex.bwalls.some((w) => bwallShut(ex, w) && m.features[w.i]?.x === cx && m.features[w.i]?.y === cy);
    return false;
  });
}
/* The tiles a ball can roll to on this map: a flood from its flags, spawns, eggs and rally ball through anything that
   isn't wall or empty space, and on through portals. Once per map (its own cache: the same tiles as physics.ts's). */
const reaches = new WeakMap<ParsedMap, Uint8Array>();
function reachOf(m: ParsedMap) {
  let seen = reaches.get(m);
  if (seen) return seen;
  seen = new Uint8Array(m.w * m.h);
  const q: number[] = [];
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= m.w || y >= m.h) return;
    const k = y * m.w + x, c = m.grid[y][x];
    if (seen![k] || isSolidChar(c) || c === ' ' || m.cover?.[k]) return;
    seen![k] = 1;
    q.push(k);
  };
  for (const f of m.features) if (f.type === 'flag' || f.type === 'spawn' || f.type === 'egg' || f.type === 'rally') push(f.x, f.y);
  while (q.length) {
    const k = q.pop()!, x = k % m.w, y = (k / m.w) | 0;
    push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1);
    for (const i of m.byCell[k] ?? []) {
      const f = m.features[i];
      if (f.type !== 'portal') continue;
      if (f.to) push(f.to[0], f.to[1]);
      for (const e of f.exits ?? []) push(e.to[0], e.to[1]);
    }
  }
  reaches.set(m, seen);
  return seen;
}
