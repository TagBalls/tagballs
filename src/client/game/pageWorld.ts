import { Box, Chain, Circle, Edge, Polygon, Settings, Vec2 } from '../../shared/simData/geom';
import { DT, PHYS } from '../../shared/constants';
import { CONVEYOR_DIR, LOW_WALL, MAT_CODE, ONEWAY_DIR, conveyorSpeedAt, doorOpenAt, tileTeamAt, type ParsedMap } from '../../shared/map';
import { CAT_BALL, CAT_LIP, CAT_PUCK, CAT_WALL, rampLipTiles } from '../../shared/simData/air';
import { bindGround, bindTerrain, type Ground } from '../../shared/air';
import { bindShell } from '../../shared/shell';
import { shellOf } from '../../shared/simData/shell';
import { hasRamps } from '../../shared/ramps';
import { terrainOf } from '../../shared/terrain';
import type { Phys } from '../../shared/rules';
import { ALL_TRACKS, floorOf, type LayerMask } from '../../shared/layers';
import { isLayered, layerView, stairsOf, stairWalls, type Stair, type StairWall } from '../../shared/mapLayers';
import { objAt, objCorners, objIndexOf, type ObjIndex } from '../../shared/objects';
import { bandFrame, bandGeo } from '../../shared/stretch';
import { SHAPES, SHAPE_BOX, SHAPE_SPIN_DAMP } from '../../shared/shapes';
import { bodyShape, newPower, powers, powersBump, worldShape, type BallUserData, type GpFx } from '../../shared/simData/ballState';
import { extras, type Blinked, type MineState, type Slick, type WorldLists } from '../../shared/simData/worldLists';
import { buildPieces, type PieceWorld } from '../../shared/simData/pieces';
import { buildTrapWorld, type TrapWorld } from '../../shared/simData/trapWorld';
import { CAT_PROP, buildContraptionsBodies, type CtWorld } from '../../shared/simData/contraptions';
import { buildPit, type PitWorld } from '../../shared/simData/pitWorld';
import type { BodyLike } from '../../shared/simData/bodyLike';
import { RecWorld, type RecBody } from './rec';

/* The world's per-world record: physics.ts Extras, field for field (the page's readers read it through
   simData/worldLists.ts's store, as physics.ts fills it) */
interface PageExtras extends WorldLists {
  P: Phys;
  map: ParsedMap;
  tick: number;
  /* bodies a bouncy wall pushed this step (pre-solve), whose speed out is capped after it (BOUNCY.exitMax) */
  bounced?: BodyLike[];
  /* conveyor push per cell (dx, dy: a unit vector times the belt's own speed, MapDef.conveyorSpeed), 0 where there's none */
  conv: Float32Array | null;
  /* team conveyors (MapDef.tileTeam on a belt): the team each cell moves (0: everyone), null when the map has none */
  convT: Uint8Array | null;
  /* k: strength (negative pushes); r: its own reach in tiles, when the map sets one */
  holes: { x: number; y: number; k: number; r?: number; fl?: number }[];
  bumpers: BodyLike[];
  /* each bumper's own kick, as a multiple of bumperKick (same order as bumpers) */
  bumperK: number[];
  /* one body per door phase, active while that phase is shut */
  doors: (BodyLike | null)[];
  /* the tick each ball last got a bumper kick */
  kicked: WeakMap<BodyLike, number>;
  /* Oil slicks: cell → the tick it dries and the ball that laid it (it slides every layer); t: the dropper's team,
     which it never slides or makes oily (0: it slides everyone); tr: an oily ball's trail (POWER.trailTicks long, and
     it makes nobody oily) */
  oil: Map<number, { until: number; by: number; t?: number; tr?: boolean }>;
  /* slicks dropped by this tick's inputs (applyInput), laid by stepWorld at the tick it runs; and the last step's */
  drops?: { x: number; y: number; id: number; t: number }[];
  laid?: Slick[];
  /* blinks done by this tick's inputs (applyInput), and the last step's (stepWorld moves them over), for the warp effect */
  blinking?: Blinked[];
  blinked?: Blinked[];
  /* the gravity powerups' moments done by this tick's inputs and landings (air jumps, wall kicks, jets, pounds), and the
     last step's, for the room's events and your own effects (GRAV_PU) */
  gpNow?: GpFx[];
  gpDone?: GpFx[];
  /* Mines on the floor (the server's list; prediction gets it from the game state) */
  mines: MineState[];
  /* button walls: a body each, and how to read their state (shut when not 0); unbound, they keep their first state */
  bwalls: { i: number; body: BodyLike; shutFirst: boolean }[];
  featState: ((i: number) => number | undefined) | null;
  /* loops, cannons, springs and fans (pieces.ts), when the map has any */
  pc: PieceWorld | null;
  /* multi-layer maps (mapLayers.ts): each layer's conveyor cells, the stairs, and where each ball was before the step */
  layered: boolean;
  convL: (Float32Array | null)[];
  convTL: (Uint8Array | null)[];
  stairs: Stair[];
  stairPre: Map<BodyLike, [number, number]>;
  /* free objects (shared/objects.ts): the map's, when it has conveyor strips (pushes) or anything a blink can't land in */
  ob?: ObjIndex | null;
  /* the hazards pack (shared/traps.ts): crushers', platforms' and moving floors' bodies, crumbling floors on a gravity map */
  tw?: TrapWorld | null;
  /* contraptions (shared/contraptions.ts): motors, hinged and free props, glass */
  ct?: CtWorld | null;
  /* the ball pit's balls (shared/pitWorld.ts), on the ground */
  pit?: PitWorld | null;
  /* smooth terrain (shared/terrain.ts), null on a flat map */
  terr?: ReturnType<typeof terrainOf>;
  ground?: Ground | null;
}

/* the options a B3World keeps (b2/world.ts defaultB3Options, the same sums on the same Settings: physics.ts sets
   lengthUnitsPerMeter to UNITS_PER_METER, the geometry leaf's own default), as physicsEngine.ts newB3World gives them
   to the maker: { ...defaultB3Options(DT), dt: DT } (the page never sets setPhysicsEngine's options) */
function pageWorldOptions(dt: number = DT) {
  return {
    dt,
    substeps: 4,
    hertz: 60,
    dampingRatio: 40,
    wallDampingRatio: 1,
    pushMax: 3 * Settings.lengthUnitsPerMeter,
    restitutionThreshold: Settings.velocityThreshold * Settings.lengthUnitsPerMeter,
    maxSpeed: (Settings.maxTranslation * Settings.lengthUnitsPerMeter) / dt,
    speculative: false,
    planckIntegration: true,
    touchEnd: Settings.linearSlop * Settings.lengthUnitsPerMeter,
    warmStarting: true,
    stateOrder: true,
    wireAngles: true,
    continuous: false,
  };
}

/* worlds made here (tests count them), and the page's worlds (retunePageWorld, client.ts) */
const pageWorldsMade = { n: 0 };
const pageWorlds = new WeakSet<object>();

/* physics.ts createWorld's making, in its order (less its listeners and retuner: see the head) */
export function createPageWorld(map: ParsedMap, phys: Phys = PHYS): RecWorld {
  const P = phys;
  const world = new RecWorld(Vec2(0, map.gravity), pageWorldOptions(DT));
  pageWorldsMade.n++;
  pageWorlds.add(world);
  const ex: PageExtras = { P, map, tick: 0, conv: null, convT: null, holes: [], bumpers: [], bumperK: [], doors: [null, null], kicked: new WeakMap(), oil: new Map(), mines: [], bwalls: [], featState: null, pc: null, layered: isLayered(map), convL: [], convTL: [], stairs: [], stairPre: new Map() };
  extras.set(world, ex);
  /* (createWorld's begin-contact listener: not made) */
  /* smooth terrain (shared/terrain.ts): none on a flat map, which runs as it always has */
  ex.terr = terrainOf(map.def);
  bindTerrain(world as unknown as Parameters<typeof bindTerrain>[0], ex.terr);
  /* an arena with a ceiling (shared/shell.ts): its surface keeps balls in, so its tile walls touch nothing */
  const shell = shellOf(map.def);
  bindShell(world as unknown as Parameters<typeof bindShell>[0], shell);
  /* the ground: terrain and real ramps (shared/ramps.ts), each ball on its own layer's ramps; none on a flat map */
  const ramps = !shell && hasRamps(map);
  ex.ground = ex.terr || ramps ? { T: ex.terr, ramps, viewOf: (b) => (ex.layered ? layerView(map, floorOf(powers.get(b)?.layer ?? 0)) : map) } : null;
  bindGround(world as unknown as Parameters<typeof bindGround>[0], ex.ground);
  /* (createWorld's retuner: not made; retunePageWorld sets ex.P) */
  if (!ex.layered) buildBodies(world, ex, map, P, 0);
  else {
    /* a multi-layer map (mapLayers.ts): each layer's walls, pieces and posts in turn, each fixture solid only for balls
       on its floor (an lm mask, checked in the pre-solve), and only that layer's features */
    const views = map.layers!;
    for (let l = 0; l < views.length; l++) {
      ex.conv = null;
      ex.convT = null;
      buildBodies(world, ex, views[l], P, l);
      tagFloor(world, l);
    }
    ex.conv = ex.convL[0] ?? null;
    ex.convT = ex.convTL[0] ?? null;
    ex.stairs = stairsOf(map);
    /* a stair's back edge is a wall on its low floor (mapLayers.ts stairWalls) */
    buildStairWalls(world, stairWalls(ex.stairs, map), P);
  }
  setDoors(ex, 0);
  if (shell) for (let b = world.getBodyList(); b; b = b.getNext()) {
    if ((b.getUserData() as { kind?: string } | null)?.kind !== 'wall') continue;
    for (let f = b.getFixtureList(); f; f = f.getNext()) f.setFilterData({ groupIndex: 0, categoryBits: CAT_WALL, maskBits: 0 });
  }
  ex.pc = buildPieces(world, map, P.wallFriction);
  /* free one-way gates and magnet blocks (shared/objects.ts), each solid on its own layer */
  ex.ob = objIndexOf(map);
  if (ex.ob) buildObjBodies(world, ex.ob, P, ex.layered);
  ex.tw = buildTrapWorld(world, map, P.wallFriction, P.wallRestitution, ex.layered);
  /* contraptions (shared/contraptions.ts), on the ground (the leaf's builder: its contact listeners are not made) */
  ex.ct = buildContraptionsBodies(world as unknown as Parameters<typeof buildContraptionsBodies>[0], map, P);
  /* the ball pit (shared/pitWorld.ts), synced with the props */
  /* (physicsEngine.ts presolveAll on a multi-layer map: the pit's own contacts run the pre-solve rules) */
  if (ex.layered) world.quiet.clear();
  ex.pit = buildPit(world, map);
  if (ex.layered) tagFloor(world, 0);
  return world;
}

/* The bodies of one layer of the map (all of it, on a map with one): walls, drawn walls, ramp lips, one-way walls,
   conveyors, holes, bumpers, button walls and doors. `floor`: the layer, on a multi-layer map. */
function buildBodies(world: RecWorld, ex: PageExtras, map: ParsedMap, P: Phys, floor: number) {
  /* only this layer's features (a view shares the whole map's list) */
  const own = (f: { layer?: number }) => !ex.layered || (f.layer ?? 0) === floor;
  const walls = world.createBody({ type: 'static' });
  walls.setUserData({ kind: 'wall' });
  for (const loop of map.loops) {
    walls.createFixture({ shape: new Chain(loop.map((p) => Vec2(p.x, p.y)), true), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_WALL });
  }
  /* drawn walls (MapDef.drawn): a closed one is a chain loop round its edge, an open one a chain you bounce off either
     side; each fixture knows its material, since its cells may hold other walls too */
  for (const d of map.drawn ?? []) {
    /* (a ghost is looks only; a one-way line is built with the one-way walls below) */
    if (d.ghost || (d.ow && !d.closed)) continue;
    const fx = walls.createFixture({ shape: new Chain(d.pts.map((p) => Vec2(p[0], p[1])), !!d.closed), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_WALL });
    const mat = d.mat ? MAT_CODE[d.mat] : 0;
    /* a path with materials along it: each edge's own (the contact's child index is the edge) */
    fx.setUserData(d.em ? { mat, em: d.em.map((m) => (m ? MAT_CODE[m] : mat)) } : { mat });
    /* holes: chain loops of their own, so a ball inside one rolls round its inner edge */
    for (const hole of d.holes ?? []) {
      const hf = walls.createFixture({ shape: new Chain(hole.map((p) => Vec2(p[0], p[1])), true), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_WALL });
      hf.setUserData({ mat });
    }
  }
  /* ramp lips: one straight edge per run of lips along the same line, so balls don't catch on tile seams */
  const lips = world.createBody({ type: 'static' });
  lips.setUserData({ kind: 'lip' });
  const runs = new Map<string, { d: readonly [number, number]; line: number; at: number[] }>();
  for (const l of rampLipTiles(map)) {
    if (l.d[0] && l.d[1]) {
      /* a diagonal ramp's crest: the line across its far corner, half a tile out from the middle (each tile its own) */
      const cx = l.x + 0.5, cy = l.y + 0.5, sx = Math.sign(l.d[0]), sy = Math.sign(l.d[1]);
      const fx = lips.createFixture({ shape: new Edge(Vec2(cx + sx * 0.5, cy + sy * (Math.SQRT2 * 0.5 - 0.5)), Vec2(cx + sx * (Math.SQRT2 * 0.5 - 0.5), cy + sy * 0.5)), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_LIP });
      fx.setUserData({ nx: l.d[0], ny: l.d[1], c: cx * l.d[0] + cy * l.d[1] + 0.5 });
      continue;
    }
    /* the edge sits on the high side of the tile: x = l.x + 1 for '>', y = l.y for '^', and so on */
    const line = l.d[0] ? l.x + (l.d[0] > 0 ? 1 : 0) : l.y + (l.d[1] > 0 ? 1 : 0);
    const k = `${l.d[0]},${l.d[1]},${line}`;
    const r = runs.get(k) ?? { d: l.d, line, at: [] };
    r.at.push(l.d[0] ? l.y : l.x);
    runs.set(k, r);
  }
  for (const r of runs.values()) {
    r.at.sort((p, q) => p - q);
    for (let i = 0; i < r.at.length; ) {
      let j = i;
      while (j + 1 < r.at.length && r.at[j + 1] === r.at[j] + 1) j++;
      const a = r.at[i], b = r.at[j] + 1;
      const [p, q] = r.d[0] ? [Vec2(r.line, a), Vec2(r.line, b)] : [Vec2(a, r.line), Vec2(b, r.line)];
      const fx = lips.createFixture({ shape: new Edge(p, q), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_LIP });
      /* beyond the edge: (position · n) − c > 0 */
      fx.setUserData({ nx: r.d[0], ny: r.d[1], c: r.line * (r.d[0] || r.d[1]) });
      i = j + 1;
    }
  }
  /* low walls (_, a hurdle): a box per run of them along a row, solid to grounded balls (and the rally ball) like a
     ramp's lip; a ball in the air (a jump, a ramp) passes over */
  for (let y = 0; y < map.h; y++) {
    for (let x = 0; x < map.w; ) {
      if (map.grid[y][x] !== LOW_WALL) { x++; continue; }
      let e = x;
      while (map.grid[y][e + 1] === LOW_WALL) e++;
      const n = e - x + 1;
      const lf = lips.createFixture({ shape: new Box(n / 2, 0.5, Vec2(x + n / 2, y + 0.5), 0), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_LIP });
      lf.setUserData({ low: true });
      x = e + 1;
    }
  }
  /* one-way walls: an edge on the side they let you out of, a wall only to what comes at it from beyond (like a ramp
     lip, but a real wall: balls in the air hit it too) */
  const oneWay = world.createBody({ type: 'static' });
  oneWay.setUserData({ kind: 'wall', sub: 'oneway' });
  const owRuns = new Map<string, { d: readonly [number, number]; line: number; at: number[] }>();
  /* cushion walls are wall in the outline; conveyors, holes, bumpers and doors are listed for the step */
  for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
    const c = map.grid[y][x];
    const od = ONEWAY_DIR[c];
    if (od && od[0] && od[1]) {
      /* a diagonal one: the barrier runs corner to corner across the tile, square to the way you may pass */
      const cx = x + 0.5, cy = y + 0.5, tx = Math.sign(-od[1]) * 0.5, ty = Math.sign(od[0]) * 0.5;
      const fx = oneWay.createFixture({ shape: new Edge(Vec2(cx - tx, cy - ty), Vec2(cx + tx, cy + ty)), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_WALL });
      fx.setUserData({ nx: od[0], ny: od[1], c: cx * od[0] + cy * od[1] });
    } else if (od) {
      const line = od[0] ? x + (od[0] > 0 ? 1 : 0) : y + (od[1] > 0 ? 1 : 0);
      const k = `${od[0]},${od[1]},${line}`;
      const r = owRuns.get(k) ?? { d: od, line, at: [] };
      r.at.push(od[0] ? y : x);
      owRuns.set(k, r);
    }
    const cd = CONVEYOR_DIR[c];
    if (cd) {
      ex.conv ??= new Float32Array(map.w * map.h * 2);
      if (ex.layered) ex.convL[floor] = ex.conv;
      const sp = conveyorSpeedAt(map.def, x, y);
      ex.conv![(y * map.w + x) * 2] = cd[0] * sp;
      ex.conv![(y * map.w + x) * 2 + 1] = cd[1] * sp;
      const tt = tileTeamAt(map.def, x, y);
      if (tt) {
        ex.convT ??= new Uint8Array(map.w * map.h);
        if (ex.layered) ex.convTL[floor] = ex.convT;
        ex.convT[y * map.w + x] = tt;
      }
    }
  }
  /* one-way drawn lines (MapDef.drawn with ow): an edge per segment, each passable toward its own side, by the same
     rule as the one-way tiles (you must cross all the way) */
  for (const d of map.drawn ?? []) {
    if (!d.ow || d.closed || d.ghost) continue;
    for (let i = 0; i + 1 < d.pts.length; i++) {
      const a = d.pts[i], b = d.pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.sqrt(dx * dx + dy * dy);
      if (l < 1e-6) continue;
      /* the way through: the line's right (ow 1) or left (-1), walking from its start */
      const nx = (-dy / l) * d.ow, ny = (dx / l) * d.ow;
      const fx = oneWay.createFixture({ shape: new Edge(Vec2(a[0], a[1]), Vec2(b[0], b[1])), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_WALL });
      fx.setUserData({ nx, ny, c: a[0] * nx + a[1] * ny });
    }
  }
  for (const r of owRuns.values()) {
    r.at.sort((p, q) => p - q);
    for (let i = 0; i < r.at.length; ) {
      let j = i;
      while (j + 1 < r.at.length && r.at[j + 1] === r.at[j] + 1) j++;
      const a = r.at[i], b = r.at[j] + 1;
      const [p, q] = r.d[0] ? [Vec2(r.line, a), Vec2(r.line, b)] : [Vec2(a, r.line), Vec2(b, r.line)];
      const fx = oneWay.createFixture({ shape: new Edge(p, q), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_WALL });
      fx.setUserData({ nx: r.d[0], ny: r.d[1], c: r.line * (r.d[0] || r.d[1]) });
      i = j + 1;
    }
  }
  for (const f of map.features) {
    if (!own(f)) continue;
    if (f.type === 'spike' && f.hole) ex.holes.push({ x: f.cx, y: f.cy, k: f.holeK ?? 1, r: f.holeR, fl: f.layer });
    else if (f.type === 'whitehole') {
      ex.holes.push({ x: f.cx, y: f.cy, k: -(f.holeK ?? 1), r: f.holeR, fl: f.layer });
      /* its core: a solid post you're shoved off (balls on the floor; in the air you pass over) */
      const b = world.createBody({ type: 'static', position: Vec2(f.cx, f.cy) });
      b.setUserData({ kind: 'wall', sub: 'core' });
      b.createFixture({ shape: new Circle(P.spikeOuter), friction: 0.1, restitution: 0.6, filterCategoryBits: CAT_LIP });
    }
    else if (f.type === 'bumper') {
      /* its own body at its center, so contacts know where it is */
      const b = world.createBody({ type: 'static', position: Vec2(f.cx, f.cy) });
      b.setUserData({ kind: 'bumper' });
      /* a post: balls on the floor and the rally ball hit it, a ball in the air passes over */
      b.createFixture({ shape: new Circle(P.bumperRadius), friction: 0.1, restitution: 0.5, filterCategoryBits: CAT_LIP });
      ex.bumpers.push(b);
      ex.bumperK.push(f.kick ?? 1);
    } else if (f.type === 'bwall') {
      const b = world.createBody({ type: 'static' });
      b.setUserData({ kind: 'wall', sub: 'bwall' });
      b.createFixture({ shape: new Box(0.5, 0.5, Vec2(f.cx, f.cy), 0), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_WALL });
      b.setActive(!!f.shutFirst);
      ex.bwalls.push({ i: f.i, body: b, shutFirst: !!f.shutFirst });
    } else if (f.type === 'door') {
      const ph = f.phase ? 1 : 0;
      let b = ex.doors[ph];
      if (!b) {
        b = world.createBody({ type: 'static' });
        b.setUserData({ kind: 'wall', sub: 'door' });
        ex.doors[ph] = b;
      }
      b.createFixture({ shape: new Box(0.5, 0.5, Vec2(f.cx, f.cy), 0), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_WALL });
    }
  }
}

/* A stair's back edge (mapLayers.ts stairWalls): a wall, solid only for balls on the stair's low floor. Props pass:
   a crate changes floor when its center crosses the stair's middle line (contraptions.ts crateFloors), and a crate a
   tile wide reaches that only with its front at the back edge (a wider one never), so the wall stopped crates short of
   the stairs (and planck and Box2D disagreed on it by a skin's width: contraptions-test). */
function buildStairWalls(world: RecWorld, walls: readonly StairWall[], P: Phys) {
  if (!walls.length) return;
  const body = world.createBody({ type: 'static' });
  body.setUserData({ kind: 'wall', sub: 'stair' });
  for (const w of walls) {
    const fx = body.createFixture({ shape: new Edge(Vec2(w.a[0], w.a[1]), Vec2(w.b[0], w.b[1])), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_WALL, filterMaskBits: 0xffff & ~CAT_PROP });
    fx.setUserData({ mat: 0, lm: { floors: 1 << w.l, tracks: ALL_TRACKS } });
  }
}

/* Every fixture not yet given a layer mask is solid only for balls on this floor (multi-layer maps; loop arcs carry
   their own). Balls, the rally ball and the egg are left alone. */
function tagFloor(world: RecWorld, floor: number) {
  for (let b = world.getBodyList(); b; b = b.getNext()) {
    const kind = (b.getUserData() as { kind?: string } | null)?.kind;
    if (b.isDynamic() || kind === 'ball' || kind === 'puck') continue;
    for (let f = b.getFixtureList(); f; f = f.getNext()) {
      const ud = (f.getUserData() as { lm?: LayerMask } | null) ?? {};
      if (ud.lm) continue;
      f.setUserData({ ...ud, lm: { floors: 1 << floor, tracks: ALL_TRACKS } });
    }
  }
}

/* Free objects' bodies (shared/objects.ts): one-way gates (an Edge each on a one-way body, by the one-way walls' rule)
   and magnet blocks (a polygon each, from our own trig, so every engine gets the same points). */
function buildObjBodies(world: RecWorld, ix: ObjIndex, P: Phys, layered: boolean) {
  const lm = (l: number) => (layered ? { lm: { floors: 1 << l, tracks: ALL_TRACKS } } : {});
  if (ix.gate.length) {
    const ow = world.createBody({ type: 'static' });
    ow.setUserData({ kind: 'wall', sub: 'oneway' });
    for (const r of ix.gate) {
      const a = objAt(r, 0, -r.h / 2), b = objAt(r, 0, r.h / 2);
      const fx = ow.createFixture({ shape: new Edge(Vec2(a[0], a[1]), Vec2(b[0], b[1])), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_WALL });
      /* passable going its way (u): beyond is (position · u) − c > 0 */
      fx.setUserData({ nx: r.ux, ny: r.uy, c: r.x * r.ux + r.y * r.uy, ...lm(r.l) });
    }
  }
  if (ix.magnet.length) {
    const mb = world.createBody({ type: 'static' });
    mb.setUserData({ kind: 'wall' });
    for (const r of ix.magnet) {
      const fx = mb.createFixture({ shape: new Polygon(objCorners(r).map(([x, y]) => Vec2(x, y))), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_WALL });
      fx.setUserData({ mat: 0, mag: r.k, ...lm(r.l) });
    }
  }
  /* fixed wall blocks (shared/objects.ts 'block'): a solid box of their material (movable ones are contraptions' props) */
  if (ix.block.length) {
    const bb = world.createBody({ type: 'static' });
    bb.setUserData({ kind: 'wall' });
    for (const r of ix.block) {
      const m = r.o.params?.mat as keyof typeof MAT_CODE | undefined;
      const fx = bb.createFixture({ shape: new Polygon(objCorners(r).map(([x, y]) => Vec2(x, y))), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_WALL });
      fx.setUserData({ mat: m && MAT_CODE[m] ? MAT_CODE[m] : 0, ...lm(r.l) });
    }
  }
  /* one-sided elastic bands (shared/stretch.ts): a frame closing the pocket behind the band, from its start round the
     back to its end, so the deepest stretch is a hard wall and from behind it's a plain one */
  const one = ix.band.filter((r) => r.o.params?.side);
  if (one.length) {
    const fb = world.createBody({ type: 'static' });
    fb.setUserData({ kind: 'wall' });
    for (const r of one) {
      const g = bandGeo(r);
      if (g.pts.length < 2) continue;
      const fx = fb.createFixture({ shape: new Chain(bandFrame(g).map(([x, y]) => Vec2(x, y)), false), friction: P.wallFriction, restitution: P.wallRestitution, filterCategoryBits: CAT_WALL });
      fx.setUserData({ mat: 0, ...lm(r.l) });
    }
  }
}

/* Shut doors are solid; open ones aren't there at all (no contact, so no sound or grip off an open door). */
function setDoors(ex: PageExtras, tick: number) {
  for (let ph = 0; ph < 2; ph++) {
    const b = ex.doors[ph];
    if (!b) continue;
    const shut = !doorOpenAt(tick, ph);
    if (b.isActive() !== shut) b.setActive(shut);
  }
}

/* A shape's fixtures at radius r (shapes.ts: the same area as a circle of radius r, so the same mass). Each polygon
   answers getRadius() with r, the shape's effective radius, so everything that sizes a ball by its fixture's radius
   (radiusOf, pieces, traps, the pit) goes on working; planck itself never asks a polygon for it. */
/* (Box movement, shared/boxy.ts: SHAPE_BOX never turns and slides without friction, so a wall never drags it) */
function shapeFixtures(body: RecBody, shape: number, r: number, density: number, friction: number, restitution: number, cat: number, mask: number) {
  const boxy = shape === SHAPE_BOX;
  for (const part of SHAPES[shape].parts) {
    const poly = new Polygon(part.map(([x, y]) => Vec2(x * r, y * r)));
    (poly as unknown as { getRadius(): number }).getRadius = () => r;
    body.createFixture({ shape: poly, density, friction: boxy ? 0 : friction, restitution, filterCategoryBits: cat, filterMaskBits: mask });
  }
  bodyShape.set(body, shape);
  body.setAngularDamping(SHAPE_SPIN_DAMP);
  if (boxy) {
    if (body.getAngle() !== 0) body.setTransform(body.getPosition(), 0);
    body.setFixedRotation(true);
  } else if (body.isFixedRotation()) body.setFixedRotation(false);
}

export function createPageBall(world: RecWorld, id: number, x: number, y: number, gravityMap: boolean, phys: Phys = PHYS) {
  const body = world.createBody({
    type: 'dynamic',
    position: Vec2(x, y),
    linearDamping: gravityMap ? phys.gravityDamping : phys.damping,
    angularDamping: phys.angularDamping,
    allowSleep: false,
  });
  const shape = worldShape.get(world);
  if (shape) shapeFixtures(body, shape, phys.ballRadius, 1, phys.ballFriction, phys.wallRestitution, CAT_BALL, 0xffff);
  else body.createFixture({ shape: new Circle(phys.ballRadius), density: 1, friction: phys.ballFriction, restitution: phys.wallRestitution, filterCategoryBits: CAT_BALL });
  body.setUserData({ kind: 'ball', id } satisfies BallUserData);
  powers.set(body, newPower());
  powersBump();
  return body;
}

/* Rally's big ball: about 8× a player's mass and bouncier. */
/* (o: a lighter, slicker puck, the same size: Hockey's, shared/minis/groupD.ts puckOpts; the browser makes the same) */
/* (o: a mode's own ball, Hockey's puck or Boostball's big ball: its size, weight, drag, bounce and collision category) */
export function createPagePuck(world: RecWorld, x: number, y: number, o?: { density?: number; damping?: number; radius?: number; restitution?: number; cat?: number }) {
  const body = world.createBody({ type: 'dynamic', position: Vec2(x, y), linearDamping: o?.damping ?? PHYS.puckDamping, angularDamping: PHYS.angularDamping, allowSleep: false });
  body.createFixture({ shape: new Circle(o?.radius ?? PHYS.puckRadius), density: o?.density ?? PHYS.puckDensity, friction: PHYS.puckFriction, restitution: o?.restitution ?? PHYS.puckRestitution, filterCategoryBits: o?.cat ?? CAT_PUCK });
  body.setUserData({ kind: 'puck' });
  return body;
}

/* New rules for a page world already built (physics.ts retuneWorld, less its retuner, here ex.P, and the contacts: a
   RecWorld has none): wall and ball bounce now. */
export function retunePageWorld(world: RecWorld, phys: Phys) {
  const ex = extras.get(world) as PageExtras | undefined;
  if (ex) ex.P = phys;
  for (let b = world.getBodyList(); b; b = b.getNext()) {
    const kind = (b.getUserData() as { kind?: string } | null)?.kind;
    if (kind !== 'wall' && kind !== 'lip' && kind !== 'ball') continue;
    for (let f = b.getFixtureList(); f; f = f.getNext()) f.setRestitution(phys.wallRestitution);
  }
}
