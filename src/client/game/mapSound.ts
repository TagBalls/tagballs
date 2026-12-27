/* When the second wave of sounds plays (the voices are sfxMore.ts). Driven each frame from Play.tsx with what's drawn,
   plus the game events nothing else sounds. Everything is worked out on the client from the balls, the map and the
   contraptions' poses, so nothing new goes on the wire.

   Each frame:
   - your ball: rail grinding (a scrape loop pitched by speed, a clink on and off), sand and the ball pit (a plop going
     in, a loop while you move), a fan's airflow (wind), a bank (a carve hiss), a floor over open space (a hollow
     rumble), low gravity and gravity flip zones, stairs, one-way walls, your speed tile, sticky and slick walls, a shock
     floor, a rope bridge (creaks, and a knock per plank), your Boost jet;
   - every ball near you: bumpers and kickers (a sudden kick next to one), loop-de-loops (a swell as a ride starts, then
     a held rush while it's carried round: yours, or softer the nearest other one's), Dash bursts, Mines dropped,
     Grapple hooks, Heavy, arrows, Thrusters and Boost (the nearest other one's jet);
   - the map around the camera: one hum each for the nearest fan, conveyor, motor, magnet, portal, black or white hole
     and moving platform; gates, button walls and timed doors switching (a gate once per switch, from its nearest tile;
     a pad's whoosh steps down under one you can hear); Boostball pads taken;
   - contraptions: crates, blocks, anvils and bowling pins knocking (a scrape loop for the one being shoved), hinges
     creaking, see-saws and catapults hitting their stops, trampolines, anvil droppers, cannonball launchers.
   Loops stop when you pop, pause, leave or hide the tab. */
import { PHYS } from '../../shared/constants';
import { CT, contraptionsOf, type CtPose } from '../../shared/simData/contraptions';
import { CONVEYOR_DIR, ONEWAY_DIR, doorOpenAt, isSolidChar, type Feature, type ParsedMap } from '../../shared/map';
import { isPlaneLayer, isStairChar, isStairDownChar, layerView } from '../../shared/mapLayers';
import { MAGNET_CHAR, PIECE, onObjRail, piecesOf, type Pieces } from '../../shared/simData/pieces';
import { objAt, objBox, objConveyorAt, objIndexOf, objLocal, objZoneAt, inObj, type RObj } from '../../shared/objects';
import { BF_ALIVE, BF_MINE, BF_STUN, dashCharges, type GameEvent } from '../../shared/protocol';
import { SAND_TILE } from '../../shared/sand';
import { PIT_TILE } from '../../shared/pit';
import { gradAt, terrainOf, type Terrain } from '../../shared/terrain';
import { moverAt, trapsOf, type StateFn } from '../../shared/traps';
import { itemOfCode } from '../../shared/simData/items';
import type { AbState, Arrow } from '../../shared/simData/abilities';
import type { BallView } from './client';
import { LOOP_NAMES, hushLoops, more, setListener, setLoop, sfxMoreOn, where, whereTo, type LoopName } from './sfxMore';
import { GC_PAGE } from '../../shared/clientPerfLive';
import { whooshDuck } from './sound';
import { portalHeard, portalTrip } from './portalTrip';
/* (GC_PAGE) one empty list for a map with no rails, loops or kickers, instead of a new one a ball a frame */
const NONE: readonly never[] = Object.freeze([]);

interface MapSoundIn {
  map: ParsedMap | null;
  /* the tick drawn (your ball's) */
  tick: number;
  /* the ball you play or follow (-1: none) */
  you: number;
  /* you drive it (your item, your keys) */
  mine: boolean;
  balls: readonly BallView[];
  cam: { x: number; y: number };
  /* seconds since the last frame */
  dt: number;
  /* paused, hidden, a replay or the game over: loops hush, nothing new starts */
  quiet: boolean;
  ct?: CtPose[];
  ab?: { balls: Map<number, AbState>; arrows: readonly Arrow[]; tick: number };
  /* your item (shared/items.ts) and uses left */
  item?: { k: number; n: number } | null;
  /* Boostball's pads */
  pads?: readonly { x: number; y: number; big: boolean; up: boolean }[];
  /* a feature's state (gates, button walls) */
  feat: (i: number) => { s: number } | undefined;
  trapSt?: StateFn;
  /* your team, for the speed tiles */
  team: number;
}

interface BallMem { vx: number; vy: number; flags: number; dash: number; grind: boolean; loopIn: boolean; hook: boolean; snap: boolean; hv: boolean; chg: number; hvp?: boolean }
interface CtMem { x: number; y: number; a: number; v: number; w: number; drop?: number; shots?: [number, number][]; push: number; tramp: number }

/* a gate or button wall switching: how far (tiles) it carries. 26: heard anywhere on screen (1366x768 at the default
   zoom shows 17 tiles each side, 19.5 to a corner: about a third of full there), silent just off it (24 tiles: under
   sfxMore's start threshold). Was 18: a gate 16 tiles off, still on screen, played at 3%. */
const GATE = { reach: 26, duckFrom: 0.1 };
/* how far (tiles) each ambient hum carries */
const REACH: Partial<Record<LoopName, number>> = { fan: 9, conveyor: 7, motor: 10, magnet: 7, portal: 6, hole: 9, platform: 8 };
/* a sudden change of speed (tiles/s within a frame) that counts as a kick, a knock */
const KICK_DV = 5;
/* riding a loop-de-loop: the ball's edge within `band` tiles of the track (the circle's inside); a ride starts faster
   than `start` tiles/s (over running's top speed, 6.5: only a booster's kick, about 15, or a boost's run brings you
   there, so the rush starts with the kick, not on the floor before it) and goes on while faster than `hold` (over the
   top of a 7×7 loop a ride slows to about 7); `others`: an other ball's share of yours, before its distance */
const RIDE = { band: 0.25, start: 8, hold: 3, others: 0.55 } as const;
/* the rush's level (0.5 to 1) and its brightness (0 to 1) at speed sp: rising gently with speed */
const rideLevel = (sp: number) => 0.5 + 0.5 * Math.min(1, Math.max(0, sp - 5) / 10);
const rideTone = (sp: number) => Math.min(1, Math.max(0, sp - 5) / 12);
const R = PHYS.ballRadius;
/* (the neutral speed tile, ±: every team's) */
const SPEED_CH: Record<string, number> = { '(': 1, ')': 2 };
const mySpeed = (c: string, team: number) => c === '±' || SPEED_CH[c] === team;

const terrains = new WeakMap<object, Terrain | null>();
const featLists = new WeakMap<ParsedMap, { bumpers: Feature[]; portals: Feature[]; holes: Feature[]; gates: Feature[]; doors: Feature[] }>();
function featsOf(m: ParsedMap) {
  let f = featLists.get(m);
  if (!f) {
    const all = m.features;
    f = {
      bumpers: all.filter((x) => x.type === 'bumper'),
      portals: all.filter((x) => x.type === 'portal' || x.type === 'exit'),
      holes: all.filter((x) => x.hole || x.type === 'whitehole'),
      gates: all.filter((x) => x.type === 'gate' || x.type === 'bwall'),
      doors: all.filter((x) => x.type === 'door'),
    };
    featLists.set(m, f);
  }
  return f;
}
/* a free object's box (in its own frame: a along, b across): its middle on the map, and how far (x, y) is from it */
const boxMid = (r: RObj): [number, number] => {
  const [a0, a1, b0, b1] = objBox(r);
  return objAt(r, (a0 + a1) / 2, (b0 + b1) / 2);
};
const boxDist = (r: RObj, x: number, y: number) => {
  const [a0, a1, b0, b1] = objBox(r);
  const [a, b] = objLocal(r, x, y);
  return Math.hypot(Math.max(a0 - a, 0, a - a1), Math.max(b0 - b, 0, b - b1));
};

class MapSounds {
  private m: ParsedMap | null = null;
  private balls = new Map<number, BallMem>();
  /* (clientPerfLive.ts GC_PAGE) each ball's memory from the frame before last, filled again as this frame's (the two
     take turns); the balls seen this frame; a ball's loudness and pan */
  private spareMem = new Map<number, BallMem>();
  private seenIds = new Set<number>();
  private gcW = { g: 0, pan: 0 };
  /* this frame's loudest switching tile per kind (gate or button wall, shutting or opening) */
  private gateLoud = { gate1: { g: 0, pan: 0 }, gate0: { g: 0, pan: 0 }, door1: { g: 0, pan: 0 }, door0: { g: 0, pan: 0 } };
  private cts = new Map<number, CtMem>();
  private feats = new Map<number, number>();
  private doors = new Map<number, boolean>();
  private pads: boolean[] = [];
  private arrows = new Map<number, boolean>();
  private item: { k: number; n: number } | null = null;
  /* your ball's last frame */
  private me = { id: -1, alive: false, ch: '', fl: 0, zone: 1, sand: false, pit: false, wall: '', plank: -1, creakAt: 0, cps: 0 };
  private fresh = true;
  private wasQuiet = false;

  update(o: MapSoundIn) {
    if (!sfxMoreOn() || !o.map) return this.stop();
    const m = o.map;
    if (m !== this.m) {
      this.stop();
      this.m = m;
      this.fresh = true;
    }
    setListener(o.cam.x, o.cam.y);
    if (o.quiet) {
      if (!this.wasQuiet) hushLoops();
      this.wasQuiet = true;
      for (const n of LOOP_NAMES) setLoop(n, 0);
      return;
    }
    this.wasQuiet = false;
    const levels: Partial<Record<LoopName, [number, number, number]>> = {};
    const loop = (n: LoopName, level: number, pan = 0, p = 0) => {
      const cur = levels[n];
      if (!cur || level > cur[0]) levels[n] = [level, pan, p];
    };
    const dt = Math.max(1 / 240, Math.min(0.1, o.dt));
    const P = piecesOf(m);
    const ix = objIndexOf(m);
    const me = o.balls.find((b) => b.id === o.you);
    this.mine(o, m, P, ix, me, loop);
    this.everyone(o, m, P, ix, me, dt, loop);
    this.ambient(o, m, P, ix, loop);
    this.switches(o, m);
    this.contraptions(o, m, dt, loop);
    for (const n of LOOP_NAMES) {
      const l = levels[n];
      setLoop(n, l ? l[0] : 0, l?.[1] ?? 0, l?.[2] ?? 0);
    }
    this.fresh = false;
  }

  /* ---------- your ball ---------- */
  private mine(o: MapSoundIn, m: ParsedMap, P: Pieces | null, ix: ReturnType<typeof objIndexOf>, b: BallView | undefined, loop: (n: LoopName, l: number, pan?: number, p?: number) => void) {
    const M = this.me;
    const alive = !!b && !!(b.flags & BF_ALIVE);
    if (!b || !alive || b.id !== M.id) {
      M.id = b?.id ?? -1;
      M.alive = alive;
      M.ch = '';
      M.sand = M.pit = false;
      M.wall = '';
      M.plank = -1;
      if (b) M.fl = b.fl ?? 0;
      M.zone = 1;
      if (!alive) return;
    }
    M.alive = true;
    const pan = where(b.x, b.y).pan;
    const sp = Math.hypot(b.vx, b.vy);
    const fl = b.fl ?? 0;
    const v = layerView(m, fl);
    const cx = Math.floor(b.x), cy = Math.floor(b.y);
    const ch = v.grid[cy]?.[cx] ?? '';
    const ground = b.z <= 0.05;
    const prevCh = M.ch;
    /* stairs: a layer change */
    if (fl !== M.fl && !this.fresh) more.stairs(0.8, pan, fl > M.fl);
    M.fl = fl;
    if (ch !== prevCh && prevCh !== '' && !this.fresh) {
      /* a one-way wall crossed */
      if (ONEWAY_DIR[ch] && !ONEWAY_DIR[prevCh]) more.oneway(0.8, pan);
      /* your team's speed tile */
      if (mySpeed(ch, o.team) && !mySpeed(prevCh, o.team) && ground) more.speed(0.8, pan);
      /* (stairs on one layer: the step, when the layer itself doesn't change) */
      if ((isStairChar(ch) || isStairDownChar(ch)) && !isStairChar(prevCh) && !isStairDownChar(prevCh) && fl === M.fl) more.stairs(0.5, pan, isStairChar(ch));
    }
    M.ch = ch;
    /* sand and the ball pit: a plop going in, a loop while you move */
    const inSand = ch === SAND_TILE, inPit = ch === PIT_TILE;
    if (inSand && !M.sand && !this.fresh && sp > 1.5) more.sand(0.9, pan, sp / 10);
    if (inPit && !M.pit && !this.fresh && sp > 1.5) more.pit(0.9, pan, sp / 10);
    M.sand = inSand;
    M.pit = inPit;
    if (inSand && sp > 0.4) loop('sand', Math.min(1, sp / 6), pan, Math.min(1, sp / 9));
    if (inPit && sp > 0.4) loop('pit', Math.min(1, sp / 6), pan, Math.min(1, sp / 9));
    /* a shock floor stun starting */
    /* (handled for every ball in everyone()) */
    /* low gravity and gravity flip zones */
    let zone = 1;
    if (P?.gz && P.w && fl === 0) zone = P.gz[cy * P.w + cx] ?? 1;
    if (zone === 1 && ix) zone = objZoneAt(ix, b.x, b.y, fl);
    if (zone !== M.zone && !this.fresh) {
      if (zone < 0 && M.zone >= 0) more.flip(0.8, pan);
      else if (zone > 0 && zone < 1 && (M.zone >= 1 || M.zone < 0)) more.lowg(0.8, pan);
    }
    M.zone = zone;
    /* a fan's airflow: the wind, stronger near the fan */
    let wind = 0;
    for (const f of P?.fans ?? []) {
      if ((f.fl ?? 0) !== fl) continue;
      const fx = f.x + 0.5, fy = f.y + 0.5, ux = f.ux ?? 0, uy = f.uy ?? -1;
      const len = f.len ?? Math.max(1, f.y + 0.5 - f.top);
      const al = (b.x - fx) * ux + (b.y - fy) * uy, pe = Math.abs((b.x - fx) * -uy + (b.y - fy) * ux);
      if (al > -0.3 && al < len && pe < 0.6 + R) wind = Math.max(wind, 1 - (al / len) * 0.6);
    }
    for (const r of ix?.wind ?? []) if (r.l === fl && inObj(r, b.x, b.y)) wind = Math.max(wind, (1 - (Math.max(0, objLocal(r, b.x, b.y)[0]) / Math.max(1, r.w)) * 0.6) * (0.6 + 0.4 * Math.min(1, r.k / 1.5)));
    if (wind > 0) loop('wind', 0.4 + 0.6 * wind, pan, wind);
    /* a bank or a slope of the terrain, carved fast */
    let T = terrains.get(m.def);
    if (T === undefined) terrains.set(m.def, (T = terrainOf(m.def)));
    if (T && ground && sp > 3) {
      const [gx, gy] = gradAt(T, b.x, b.y);
      const slope = Math.hypot(gx, gy);
      if (slope > 0.35) loop('carve', Math.min(1, (slope - 0.35) * 1.5) * Math.min(1, (sp - 3) / 6), pan, Math.min(1, sp / 12));
    }
    /* a floor over open space (a bridge over a tunnel): hollow */
    if (fl > 0 && ground && sp > 0.5 && !isPlaneLayer(m, fl)) {
      const below = layerView(m, fl - 1).grid[cy]?.[cx];
      if (below !== undefined && !isSolidChar(below) && below !== ' ') loop('hollow', Math.min(1, sp / 7), pan, Math.min(1, sp / 9));
    }
    /* sticky and slick walls: touching one */
    let wall = '';
    for (let dy = -1; dy <= 1 && !wall; dy++) for (let dx = -1; dx <= 1 && !wall; dx++) {
      const c = v.grid[cy + dy]?.[cx + dx];
      if (c !== '&' && c !== '$') continue;
      const qx = Math.max(cx + dx, Math.min(cx + dx + 1, b.x)), qy = Math.max(cy + dy, Math.min(cy + dy + 1, b.y));
      if (Math.hypot(b.x - qx, b.y - qy) < R + 0.08) wall = c;
    }
    if (wall && wall !== M.wall && !this.fresh) wall === '&' ? more.sticky(0.8, pan, sp / 8 + 0.3) : more.slick(0.7, pan);
    M.wall = wall;
    /* your item: a use spent */
    if (o.mine) {
      const it = o.item ?? null, was = this.item;
      if (it && was && it.k === was.k && it.n < was.n && !this.fresh) {
        const kind = itemOfCode(it.k);
        if (kind === 'dash') more.dash(1, pan);
        else if (kind === 'hover') more.hover(1, pan);
        else if (kind === 'mine') more.mine(1, pan);
        /* (Blink and Bomb sound by their own events) */
      }
      this.item = it ? { ...it } : null;
    }
  }

  /* ---------- every ball near you ---------- */
  private everyone(o: MapSoundIn, m: ParsedMap, P: Pieces | null, ix: ReturnType<typeof objIndexOf>, me: BallView | undefined, dt: number, loop: (n: LoopName, l: number, pan?: number, p?: number) => void) {
    const F = featsOf(m);
    const seen = GC_PAGE ? this.seenIds : new Set<number>();
    if (GC_PAGE) seen.clear();
    for (const b of o.balls) {
      seen.add(b.id);
      const mem = this.balls.get(b.id);
      const alive = !!(b.flags & BF_ALIVE);
      const isMe = b === me;
      let w: { g: number; pan: number };
      if (GC_PAGE) {
        w = whereTo(this.gcW, b.x, b.y);
        if (isMe) w.g = 1;
      } else w = isMe ? { g: 1, pan: where(b.x, b.y).pan } : where(b.x, b.y);
      const sp = Math.hypot(b.vx, b.vy);
      const fl = b.fl ?? 0;
      const ab = o.ab?.balls.get(b.id);
      let nm: BallMem;
      if (GC_PAGE) {
        /* (the same fields in the same order as the literal below) */
        let k = this.spareMem.get(b.id);
        if (!k || k === mem) k = { vx: 0, vy: 0, flags: 0, dash: 0, grind: false, loopIn: false, hook: false, snap: false, hv: false, chg: 0, hvp: false };
        k.vx = b.vx;
        k.vy = b.vy;
        k.flags = b.flags;
        k.dash = dashCharges(b.flags);
        k.grind = false;
        k.loopIn = false;
        k.hook = !!ab?.hook;
        k.snap = (ab?.gl ?? 0) > 0;
        k.hv = !!ab?.hv;
        k.chg = ab?.chg ?? 0;
        k.hvp = !!b.hvo;
        nm = k;
      } else nm = { vx: b.vx, vy: b.vy, flags: b.flags, dash: dashCharges(b.flags), grind: false, loopIn: false, hook: !!ab?.hook, snap: (ab?.gl ?? 0) > 0, hv: !!ab?.hv, chg: ab?.chg ?? 0, hvp: !!b.hvo };
      if (alive) {
        /* grinding a rail: under the ball, along it fast enough */
        for (const r of P?.rails ?? (GC_PAGE ? NONE : [])) {
          const al = (b.x - r.ax) * r.ux + (b.y - r.ay) * r.uy;
          if (al < -0.05 || al > r.len + 0.05) continue;
          const h = (b.x - r.ax) * r.nx + (b.y - r.ay) * r.ny - R;
          const vt = Math.abs(b.vx * r.ux + b.vy * r.uy);
          if (Math.abs(h) > 0.1 || vt < PIECE.railMin * 0.8) continue;
          nm.grind = true;
          break;
        }
        /* (a free, drawn rail: gravity maps only, as in physics) */
        if (!nm.grind && m.gravity && ix?.rail.length && sp > PIECE.railMin * 0.8 && onObjRail(ix, b.x, b.y, b.r ?? R, fl)) nm.grind = true;
        if (nm.grind) loop('grind', (isMe ? 1 : 0.7 * w.g) * (0.5 + 0.5 * Math.min(1, sp / 14)), w.pan, Math.min(1, sp / 16));
        /* carried round a loop-de-loop (a booster's or a plain one's): on its track, fast. (Not "within a tile of the
           circle", as it was: that came true on the floor before the booster, so the swell was over by the time the kick
           sent you round, and nothing played while you went round.) */
        if (sp > (mem?.loopIn ? RIDE.hold : RIDE.start)) for (const L of P?.loops ?? (GC_PAGE ? NONE : [])) {
          if ((L.fl ?? 0) !== fl) continue;
          if (Math.abs(Math.hypot(b.x - L.cx, b.y - L.cy) - (L.R - (b.r ?? R))) < RIDE.band) {
            nm.loopIn = true;
            break;
          }
        }
        /* one held rush for every ride (the strongest: yours, or the nearest), fading out as the ride ends */
        if (nm.loopIn) loop('ride', (isMe ? 1 : RIDE.others * w.g) * rideLevel(sp), w.pan, rideTone(sp));
      }
      if (mem && alive && !this.fresh) {
        if (nm.grind && !mem.grind) more.railOn(w.g, w.pan);
        else if (!nm.grind && mem.grind) more.railOff(w.g * 0.8, w.pan);
        if (nm.loopIn && !mem.loopIn) more.loop(w.g, w.pan);
        /* a sudden kick beside a bumper or kicker */
        const dv = Math.hypot(b.vx - mem.vx, b.vy - mem.vy);
        if (dv > KICK_DV && dt < 0.06) {
          let hit = false;
          for (const f of F.bumpers) {
            if ((f.layer ?? 0) !== fl || Math.hypot(b.x - f.cx, b.y - f.cy) > 1.5) continue;
            const fw = where(f.cx, f.cy);
            more.bumper(isMe ? 1 : fw.g, fw.pan, dv / 18);
            hit = true;
            break;
          }
          if (!hit) for (const k of P?.kickers ?? (GC_PAGE ? NONE : [])) {
            if (Math.hypot(b.x - k.x - 0.5, b.y - k.y - 0.5) > 1.5) continue;
            more.kicker(w.g, w.pan);
            hit = true;
            break;
          }
          /* (a free kicker, shared/objects.ts: a launch ramp on a gravity map; top-down it's a jump, sounded as one) */
          if (!hit && m.gravity) for (const r of ix?.kick ?? []) {
            if (r.l !== fl || Math.hypot(b.x - r.x, b.y - r.y) > 1.5) continue;
            more.kicker(w.g, w.pan);
            break;
          }
        }
        /* Dash: a charge spent */
        if (nm.dash < mem.dash) more.dash(w.g, w.pan);
        /* a Mine dropped */
        if (mem.flags & BF_MINE && !(b.flags & BF_MINE)) more.mine(w.g, w.pan);
        /* stunned by a shock floor */
        if (b.flags & BF_STUN && !(mem.flags & BF_STUN)) more.shockFloor(w.g, w.pan);
        /* the abilities: a hook out and back, Heavy on, a bow drawn */
        if (nm.hook && !mem.hook) more.grapple(w.g, w.pan);
        /* (a big hit snapped it, shared/grappleMeterLive.ts) */
        else if (!nm.hook && mem.hook && nm.snap && !mem.snap) more.ropeSnap(w.g, w.pan);
        else if (!nm.hook && mem.hook) more.ungrapple(w.g * 0.8, w.pan);
        if (nm.hv && !mem.hv) more.heavy(w.g, w.pan);
        /* the Heavy powerup on (the same clunk) and off (a lift) */
        if (nm.hvp && !mem.hvp && !nm.hv) more.heavy(w.g, w.pan);
        else if (!nm.hvp && mem.hvp) more.heavyOff(w.g * 0.8, w.pan);
        if (nm.chg > 0 && mem.chg === 0) more.draw(w.g, w.pan);
      }
      /* jets: Boost (Shift) and Thrusters */
      if (alive && (b.bst || (ab && ab.thr))) loop('jet', isMe ? 0.85 : 0.6 * w.g, w.pan, Math.min(1, sp / 14));
      if (!alive) nm.grind = nm.loopIn = nm.hook = false;
      this.balls.set(b.id, nm);
      if (GC_PAGE && mem) this.spareMem.set(b.id, mem);
    }
    if (GC_PAGE) {
      /* (deleting while walking a Map is safe: the walk goes on past it) */
      for (const id of this.balls.keys()) if (!seen.has(id)) {
        this.balls.delete(id);
        this.spareMem.delete(id);
      }
    } else for (const id of [...this.balls.keys()]) if (!seen.has(id)) this.balls.delete(id);
    /* arrows: loosed, and stuck in a wall */
    if (o.ab) {
      const live = new Set<number>();
      for (const a of o.ab.arrows) {
        live.add(a.n);
        const was = this.arrows.get(a.n);
        const stuck = o.ab.tick >= a.end && a.hit === undefined;
        if (was === undefined && !this.fresh) {
          const w = a.id === o.you ? { g: 1, pan: 0 } : where(a.x, a.y);
          more.loose(w.g, w.pan);
        }
        if (stuck && was === false) {
          const w = where(a.ex, a.ey);
          more.thunkArrow(w.g, w.pan);
        }
        this.arrows.set(a.n, stuck);
      }
      for (const n of [...this.arrows.keys()]) if (!live.has(n)) this.arrows.delete(n);
    }
  }

  /* ---------- the hums around you: one voice per kind, the nearest source ---------- */
  private ambient(o: MapSoundIn, m: ParsedMap, P: Pieces | null, ix: ReturnType<typeof objIndexOf>, loop: (n: LoopName, l: number, pan?: number, p?: number) => void) {
    const me = o.balls.find((b) => b.id === o.you);
    const fl = me?.fl ?? 0;
    const lx = o.cam.x, ly = o.cam.y;
    const near = (n: LoopName, x: number, y: number, d = Math.hypot(x - lx, y - ly), boost = 1, p = 0) => {
      const r = REACH[n] ?? 8;
      if (d >= r) return;
      const k = 1 - d / r;
      loop(n, k * k * boost, where(x, y).pan, p);
    };
    for (const f of P?.fans ?? []) if ((f.fl ?? 0) === fl) near('fan', f.x + 0.5, f.y + 0.5);
    /* (a free fan hums from the fan itself, at the start of its zone) */
    for (const r of ix?.wind ?? []) if (r.l === fl) near('fan', r.x, r.y);
    /* the cells round the camera: conveyors and magnets */
    const v = layerView(m, fl);
    const cx = Math.floor(lx), cy = Math.floor(ly), S = 8;
    const onConv = me && me.flags & BF_ALIVE && me.z <= 0.05 ? CONVEYOR_DIR[v.grid[Math.floor(me.y)]?.[Math.floor(me.x)] ?? ''] !== undefined : false;
    for (let y = Math.max(0, cy - S); y <= Math.min(v.h - 1, cy + S); y++) {
      const row = v.grid[y];
      for (let x = Math.max(0, cx - S); x <= Math.min(v.w - 1, cx + S); x++) {
        const c = row[x];
        if (CONVEYOR_DIR[c]) near('conveyor', x + 0.5, y + 0.5, undefined, 0.55);
        else if (c === MAGNET_CHAR) near('magnet', x + 0.5, y + 0.5);
      }
    }
    if (ix) {
      for (const r of ix.conv) if (r.l === fl) near('conveyor', ...boxMid(r), boxDist(r, lx, ly), 0.55);
      for (const r of ix.magnet) if (r.l === fl) near('magnet', ...boxMid(r), boxDist(r, lx, ly));
    }
    /* riding one: louder and in the middle */
    let riding = onConv;
    if (!riding && me && ix && me.flags & BF_ALIVE) {
      const out: [number, number] = [0, 0];
      objConveyorAt(ix, me.x, me.y, fl, out);
      riding = out[0] !== 0 || out[1] !== 0;
    }
    if (riding) loop('conveyor', 0.9, 0, 0.5);
    const F = featsOf(m);
    for (const f of F.portals) if ((f.layer ?? 0) === fl) near('portal', f.cx, f.cy);
    for (const f of F.holes) if ((f.layer ?? 0) === fl) {
      const d = Math.hypot(f.cx - lx, f.cy - ly) - (f.holeR ?? 3.5) * 0.4;
      near('hole', f.cx, f.cy, Math.max(0, d), f.type === 'whitehole' ? 0.7 : 1);
    }
    /* moving platforms and floors (the hazards pack) */
    const T = trapsOf(m);
    if (T) for (const mv of T.movers) {
      if (mv.kind === 'crusher' || mv.l !== fl) continue;
      const [x, y] = moverAt(mv, o.tick, o.trapSt), [x2, y2] = moverAt(mv, o.tick - 1, o.trapSt);
      if (Math.hypot(x - x2, y - y2) < 1e-4) continue;
      near('platform', x, y);
    }
  }

  /* ---------- gates, button walls, timed doors, Boostball pads ---------- */
  private switches(o: MapSoundIn, m: ParsedMap) {
    const F = featsOf(m);
    const fl = o.balls.find((b) => b.id === o.you)?.fl ?? 0;
    const loud = this.gateLoud;
    loud.gate1.g = loud.gate0.g = loud.door1.g = loud.door0.g = 0;
    for (const f of F.gates) {
      const s = o.feat(f.i)?.s ?? 0;
      const was = this.feats.get(f.i);
      this.feats.set(f.i, s);
      if (was === undefined || was === s || this.fresh || (f.layer ?? 0) !== fl) continue;
      const w = whereTo(this.gcW, f.cx, f.cy, GATE.reach);
      const shut = f.type === 'bwall' ? (s !== 0) === !f.shutFirst : s !== 0;
      const slot = f.type === 'bwall' ? (shut ? loud.door1 : loud.door0) : shut ? loud.gate1 : loud.gate0;
      if (w.g > slot.g) {
        slot.g = w.g;
        slot.pan = w.pan;
      }
    }
    if (loud.gate1.g > 0) more.gate(loud.gate1.g, loud.gate1.pan, true);
    if (loud.gate0.g > 0) more.gate(loud.gate0.g, loud.gate0.pan, false);
    if (loud.door1.g > 0) more.door(loud.door1.g, loud.door1.pan, true);
    if (loud.door0.g > 0) more.door(loud.door0.g, loud.door0.pan, false);
    /* (one you can hear: a pad's whoosh steps down under it, sound.ts whooshDuck) */
    if (Math.max(loud.gate1.g, loud.gate0.g, loud.door1.g, loud.door0.g) >= GATE.duckFrom) whooshDuck();
    for (const f of F.doors) {
      const open = doorOpenAt(Math.floor(o.tick), f.phase ?? 0);
      const was = this.doors.get(f.i);
      this.doors.set(f.i, open);
      if (was === undefined || was === open || this.fresh || (f.layer ?? 0) !== fl) continue;
      const w = where(f.cx, f.cy, 18);
      more.door(w.g, w.pan, open);
    }
    if (o.pads) {
      o.pads.forEach((p, i) => {
        if (this.pads[i] && !p.up && !this.fresh) {
          const w = where(p.x, p.y);
          more.pad(w.g, w.pan, p.big);
        }
        this.pads[i] = p.up;
      });
    }
  }

  /* ---------- contraptions ---------- */
  private contraptions(o: MapSoundIn, m: ParsedMap, dt: number, loop: (n: LoopName, l: number, pan?: number, p?: number) => void) {
    const list = contraptionsOf(m);
    const poses = o.ct;
    if (!poses || poses.length !== list.length) return;
    const me = o.balls.find((b) => b.id === o.you);
    const meFl = me?.fl ?? 0;
    let shove = 0, shovePan = 0;
    list.forEach((c, i) => {
      const p = poses[i];
      const fam = CT[c.kind].fam;
      const mem = this.cts.get(i);
      const nm: CtMem = { x: p.x, y: p.y, a: p.a, v: 0, w: 0, push: 0, tramp: 0 };
      if ((p.l ?? 0) !== meFl && (c.layer ?? 0) !== meFl) {
        this.cts.set(i, nm);
        return;
      }
      const w = where(p.x, p.y);
      if (mem) {
        const vx = (p.x - mem.x) / dt, vy = (p.y - mem.y) / dt;
        nm.v = Math.hypot(vx, vy);
        let da = p.a - mem.a;
        while (da > 180) da -= 360;
        while (da < -180) da += 360;
        nm.w = da / dt;
      }
      if (mem && w.g > 0 && !this.fresh) {
        if (fam === 'free' || fam === 'slide') {
          if (c.kind === 'tramp') {
            /* a trampoline: squashed, then let go */
            const d = Math.hypot(p.x - c.x, p.y - c.y);
            nm.tramp = Math.max(mem.tramp, d);
            if (mem.tramp > 0.12 && d < 0.04) {
              more.tramp(w.g, w.pan, mem.tramp / 0.6);
              nm.tramp = 0;
            }
          } else {
            /* a crate, block, anvil or pin: a knock when it's struck or stops dead; a scrape while it's shoved */
            const dv = Math.abs(nm.v - mem.v);
            const metal = c.mat === 'metal' || c.look === 'anvil';
            if (dv > 2.2 && dt < 0.06) more.knock(w.g, w.pan, dv / 8, metal, `knock${i % 4}`);
            if (!m.gravity && nm.v > 0.6 && w.g * nm.v > shove) {
              shove = w.g * Math.min(1, nm.v / 4);
              shovePan = w.pan;
            }
          }
        } else if (fam === 'hinge') {
          const wa = Math.abs(nm.w), wb = Math.abs(mem.w);
          if (c.kind === 'catapult' && wa > 300 && wb <= 300) more.catapult(w.g, w.pan);
          else if (wa > 50 && wb <= 50) more.creak(w.g, w.pan, Math.min(1, wa / 200), `creak${i % 3}`);
          /* hitting a stop: fast, then still */
          if ((c.kind === 'seesaw' || c.kind === 'catapult') && wb > 35 && wa < 6) more.thunk(w.g, w.pan, wb / 150);
        } else if (fam === 'drop' && p.drop) {
          const ph = p.drop[0];
          if (mem.drop !== undefined && ph !== mem.drop) {
            if (ph === 1) more.anvilDrop(w.g, w.pan);
            else if (mem.drop === 1) more.anvilSlam(w.g, w.pan);
          }
        } else if (fam === 'launch' && p.shots) {
          p.shots.forEach((s, k) => {
            const out = Number.isFinite(s[0]);
            const prev = mem.shots?.[k];
            if (!prev) return;
            const was = Number.isFinite(prev[0]);
            if (out && !was) more.launcher(w.g, w.pan);
            else if (!out && was) {
              const ww = where(prev[0], prev[1]);
              more.ballThud(ww.g, ww.pan);
            }
          });
        } else if (fam === 'bridge' && p.planks && me && me.flags & BF_ALIVE) {
          /* your ball on a rope bridge: a knock per plank crossed, creaks while you move */
          let best = -1, bd = 0.8;
          p.planks.forEach((q, k) => {
            const d = Math.hypot(me.x - q[0], me.y - q[1]);
            if (d < bd && (!m.gravity || me.y < q[1] + 0.1)) {
              bd = d;
              best = k;
            }
          });
          const sp = Math.hypot(me.vx, me.vy);
          const M = this.me;
          if (best >= 0) {
            if (M.plank >= 0 && best !== M.plank && sp > 1) more.plank(0.8, w.pan, sp / 8);
            const now = performance.now() / 1000;
            if (sp > 0.8 && now - M.creakAt > 0.55 - Math.min(0.3, sp * 0.03)) {
              M.creakAt = now;
              more.bridge(0.75, w.pan, 0.4 + sp / 12);
            }
          }
          M.plank = best;
        }
      }
      if (p.drop) nm.drop = p.drop[0];
      if (p.shots) nm.shots = p.shots.map((s) => [s[0], s[1]] as [number, number]);
      this.cts.set(i, nm);
    });
    if (shove > 0.05) loop('scrape', shove, shovePan, Math.min(1, shove));
    /* motors: a hum for the nearest one turning */
    const lx = o.cam.x, ly = o.cam.y;
    list.forEach((c, i) => {
      if (CT[c.kind].fam !== 'motor') return;
      const mem = this.cts.get(i);
      if (!mem || Math.abs(mem.w) < 2) return;
      const d = Math.hypot(c.x - lx, c.y - ly), r = REACH.motor!;
      if (d >= r) return;
      const k = 1 - d / r;
      loop('motor', k * k, where(c.x, c.y).pan, Math.min(1, Math.abs(mem.w) / 360));
    });
  }

  /* ---------- the events nothing else sounds ---------- */
  event(ev: GameEvent, o: { you: number; pos: (id: number) => { x: number; y: number } | undefined; drawn?: (id: number) => boolean }) {
    if (!sfxMoreOn()) return;
    const at = (x: number, y: number) => where(x, y);
    const ofBall = (id: number) => {
      if (id === o.you) return { g: 1, pan: 0 };
      const p = o.pos(id);
      return p ? at(p.x, p.y) : { g: 0.3, pan: 0 };
    };
    switch (ev.k) {
      case 'portal': {
        /* someone else's trip (yours: Play.tsx, full), in at the entrance and softer out at the exit (portalTrip.ts);
           only a ball on screen last frame, so a hidden one never sounds */
        if (ev.id === o.you || !this.m || (o.drawn && !o.drawn(ev.id))) break;
        const t = portalTrip(ev, this.m.features, o.pos(ev.id));
        if (!t) break;
        const h = portalHeard(t, where);
        more.portalIn(h.in.g, h.in.pan);
        more.portalOut(h.out.g, h.out.pan);
        break;
      }
      case 'oil':
        if (!ev.tr) {
          const w = ev.id === o.you ? { g: 1, pan: 0 } : at(ev.x + 0.5, ev.y + 0.5);
          more.oil(w.g, w.pan);
        }
        break;
      case 'tether': {
        const w = ev.a === o.you || ev.b === o.you ? { g: 1, pan: 0 } : ofBall(ev.a);
        if (ev.on) more.tetherOn(w.g, w.pan);
        else more.tetherOff(w.g, w.pan);
        break;
      }
      case 'swapMiss':
      case 'tetherMiss':
      case 'slingMiss':
      case 'spareMiss':
        if (ev.id === o.you) more.dud();
        break;
      case 'pop':
        if (ev.cause === 'fall') {
          const w = ofBall(ev.id);
          more.fall(w.g, w.pan);
        }
        break;
      case 'cp':
        if (ev.id === o.you) {
          if (ev.list.length > this.me.cps && this.me.cps >= 0) more.checkpoint(1);
          this.me.cps = ev.list.length;
        }
        break;
      case 'mode': {
        const w = ofBall(ev.id);
        if (ev.what === 'cp' && ev.id === o.you) more.checkpoint(1);
        else if (ev.what === 'lap' && ev.id === o.you) more.lap(1);
        else if (ev.what === 'finish') more.finish(ev.id === o.you ? 1 : 0.5);
        /* (a coin picked up, Reach the goal or Gold rush: a ding for yours, softer for someone else's nearby) */
        else if (ev.what === 'coin') {
          if (ev.id === o.you) more.coin(1);
          else if (w.g > 0.05) more.coin(w.g * 0.45, w.pan);
        }
        else if (ev.what === 'turn') more.zombie(w.g, w.pan);
        else if (ev.what === 'crash') more.crash(w.g, w.pan);
        else if (ev.what === 'round') more.round(0.8);
        break;
      }
    }
  }

  stop() {
    if (this.m) hushLoops(false);
    this.m = null;
    this.balls.clear();
    this.cts.clear();
    this.feats.clear();
    this.doors.clear();
    this.pads = [];
    this.arrows.clear();
    this.item = null;
    this.me.id = -1;
    this.me.cps = 0;
    this.fresh = true;
  }
}

export const mapSounds = new MapSounds();
