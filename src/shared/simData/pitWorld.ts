/* The ball pit's bodies (pred-e2): its collision categories, its world record and its builder, moved here unchanged
   from pitWorld.ts, which re-exports them (typed there with its own bodies), so a world built with no sim module
   behind it (client/game/pageWorld.ts) gets the same pit. It imports no sim code; scripts/sim-data-leaf-test.mjs checks
   it stays a leaf. */
import { Circle, Edge, Vec2 } from './geom';
import { PIT, pitLayout, pitRim, inPit } from '../pit';
import { PIT_SLEEP_LIVE } from '../pitSleepLive';
import { ctSyncBodies } from './contraptions';
import type { ParsedMap } from '../map';
import type { BodyLike, BuildWorldLike } from './bodyLike';

type Body = BodyLike;
type World = BuildWorldLike;

/* collision categories: pit balls, and the rim only they meet (air.ts has 1 to 0x10, eggball 0x20, props 0x40) */
const CAT_PIT = 0x100, CAT_RIM = 0x80;
const CAT_LIP = 0x10, CAT_AIR = 0x4;

export interface PitWorld {
  balls: Body[];
  /* each ball's color (PIT_COLORS) */
  cols: Uint8Array;
  /* ticks each ball has been out of every pit (the authority's) */
  out: Uint16Array;
  /* the wire's origin (tiles): the pit's top left corner less a margin */
  ox: number;
  oy: number;
  map: ParsedMap;
  gravity: number;
  /* where balls come back: pit tiles (gravity maps: the top of each column) */
  home: [number, number][];
}

/* (the wire's origin sits this far up and left of the pit: dots reach 512 tiles from it) */
const MARGIN = 128;

/* Builds the pit balls and the rim. null on a map without a pit. */
export function buildPit(world: World, map: ParsedMap): PitWorld | null {
  const lay = pitLayout(map.def);
  if (!lay.length) return null;
  let x0 = Infinity, y0 = Infinity;
  for (const b of lay) {
    x0 = Math.min(x0, Math.floor(b.x));
    y0 = Math.min(y0, Math.floor(b.y));
  }
  const pw: PitWorld = { balls: [], cols: new Uint8Array(lay.length), out: new Uint16Array(lay.length), ox: x0 - MARGIN, oy: y0 - MARGIN, map, gravity: map.gravity, home: [] };
  /* the rim: edges only pit balls meet */
  const segs = pitRim(map.def);
  if (segs.length) {
    const rim = world.createBody({ type: 'static' });
    rim.setUserData({ kind: 'pitrim' });
    for (const [ax, ay, bx, by] of segs) rim.createFixture({ shape: new Edge(Vec2(ax, ay), Vec2(bx, by)), friction: 0.2, restitution: 0.3, filterCategoryBits: CAT_RIM, filterMaskBits: CAT_PIT });
  }
  const side = !!map.gravity;
  lay.forEach((p, i) => {
    const b = world.createBody({ type: 'dynamic', position: Vec2(p.x, p.y), fixedRotation: true, allowSleep: false, linearDamping: side ? PIT.dampSide : PIT.dampTop });
    /* Box2D only (the facade has setRestRule; planck's pit never sleeps, as before: its sleep isn't proven exact). A
       ball under PIT.settle counts as still, as pitAfter stops it anyway (a pile under gravity ends every step with
       about 0.19 tiles/s left over from the gravity the step added, which Box2D's own 0.125 would call moving), and a
       still ball's touches start each step's solve from nothing (a pile that slept solves like one that didn't). */
    const bb = b as unknown as { setSleepThreshold?: (v: number) => void; setRestRule?: (on: boolean) => void };
    if (PIT_SLEEP_LIVE && bb.setRestRule) {
      b.setSleepingAllowed(true);
      bb.setSleepThreshold?.(PIT.settle);
      bb.setRestRule(true);
    }
    b.setUserData({ kind: 'pit', pit: i });
    /* (they pass over spikes, bumpers and ramp lips, and under balls in the air) */
    b.createFixture({ shape: new Circle(PIT.r), density: side ? PIT.densitySide : PIT.density, friction: side ? PIT.frictionSide : PIT.friction, restitution: PIT.restitution, filterCategoryBits: CAT_PIT, filterMaskBits: 0xffff & ~(CAT_LIP | CAT_AIR) });
    pw.balls.push(b);
    pw.cols[i] = p.c;
  });
  /* homes: every pit tile, or on a gravity map the top tile of each column of pit */
  for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
    if (!inPit(map, x + 0.5, y + 0.5)) continue;
    if (side && inPit(map, x + 0.5, y - 0.5)) continue;
    pw.home.push([x, y]);
  }
  /* (past the props block's slots the pit balls would go unsynced: then the pit stays out) */
  if (ctSyncBodies(world as unknown as Parameters<typeof ctSyncBodies>[0], pw.balls as unknown as Parameters<typeof ctSyncBodies>[1], { dot: [pw.ox, pw.oy], keyframe: PIT.keyframe, every: PIT.every }) < 0) {
    for (const b of pw.balls) world.destroyBody(b);
    return null;
  }
  return pw;
}
