/* Eggball in the browser: the loose egg flown forward to the present, like your own ball. It flies in the Rust room's
 module, in a small world of its own (walls and spike posts only, the same shapes as the server's: game/rustPredictObj.ts
 RsObj), so the egg bounces exactly as it will there and the main prediction never has to know about it; the page keeps
 a record of it (ObjBody) for the drawing. Also guesses a catch the moment a ball reaches it, and shows your own throw
 straight away. With no world in the module (not in yet, failed, a panic) the egg follows the server (pred-h): no
 TypeScript world is made for it. */
import type { ParsedMap } from '../../shared/map';
import type { Engine } from '../../shared/simData/physicsEngine';
import { BF_ALIVE, type BallSnap, type GameState } from '../../shared/protocol';
import { EGG, EGG_ID, HOOP, discGrabbable, eggOrDisc, selfCatchOk } from '../../shared/simData/eggball';
import { Vec2 } from '../../shared/simData/geom';
import { MINI_BY_ID } from '../../shared/minis';
import { TICK_RATE } from '../../shared/constants';
import { EGG_FLIGHT } from '../../shared/eggFlightLive';
import { E_BEGUN, E_HIT, E_PT, E_SINCE, E_VX, E_VY, E_X, E_Y, ObjBody, RsObj } from './rustPredictObj';
import { AIM_TICKS, aimFrom, type AimPath } from './eggUi';

type Pos = { x: number; y: number };
/* the prediction's balls, as client.ts keeps them (what the catch guess reads) */
type Balls = Map<number, { alive: boolean; body: { isActive(): boolean; getPosition(): Pos } }>;
/* what's drawn this frame, for a pass's drawn flight (view): the time, the game's state, you, and where a ball is drawn */
/* (tick: the newest snapshot's, the room's own clock as this page has heard it) */
/* a pass drawn in flight (EggPredictor view) */
type EggFlight = { kind: 'path' | 'lerp'; from: Pos; at: number; ms: number; tick?: number; frames: number };
type EggDrawn = { now: number; state: GameState; you: number; pos: (id: number) => Pos | undefined; tick?: number };

export class EggPredictor {
  /* the egg as the page has it: the record the drawing reads, set from the module's rows or the snapshots */
  private body: ObjBody | null = null;
  /* (pred-rs: the egg's world in the Rust room's module, game/rustPredictObj.ts. None (not in yet; failed, refused or a
     panic: for the rest of the map): the egg follows the server, put where each snapshot has it and left there, no
     flight ahead, no throw of your own shown early; the catch guess still reads places; drawn between its last two
     snapshots (view)) */
  rs: RsObj | null = null;
  /* (the module not in yet at the map's start: asked again at each snapshot) */
  private rsLater: (() => RsObj | 'later' | null) | null = null;
  private rsOpen() {
    const o = this.rsLater?.() ?? null;
    if (o !== 'later') this.rsLater = null;
    this.rs = o === 'later' ? null : o;
  }
  private prev: Pos = { x: 0, y: 0 };
  private cur: Pos = { x: 0, y: 0 };
  /* a ball we guess caught it (shown holding it until the server says) */
  caughtBy = 0;
  private caughtAt = 0;
  /* your own throw, shown before the server's egg arrives */
  private mine: { at: number; id: number; ticks: number } | null = null;
  /* the throw in the air: who threw it, ticks since, whether it has hit a wall since and whether it has been out of
     their reach (either way they may catch it from then on) */
  private flight: { id: number; since: number; hit: boolean; clear: boolean } | null = null;
  /* a hard wall hit: where, the wall's outward normal, how hard (tiles/s). Set by the game page to draw a splat. */
  onSplat: ((x: number, y: number, nx: number, ny: number, speed: number) => void) | null = null;
  /* recent splats, so re-flying the egg from a snapshot doesn't splat the same hit twice */
  private splatted: { x: number; y: number; at: number }[] = [];
  /* Frisbee (shared/eggball.ts DISC): a disc, not an egg. A throw dies on a wall; only `side` may pick up a loose one */
  private disc = false;
  private hoop = false;
  side = 0;
  teamOf: ((id: number) => number) | null = null;
  /* Eggball: the ticks a throw flies before its thrower may catch it, as the room says (RoomInfo.sp, egg-self-pass);
     0: a room from before it, where they may once it has been out of their reach or come back off a wall */
  selfPass = 0;

  /* (`_engine`: what client.ts still passes, unused since the egg's world is the module's) */
  setMap(map: ParsedMap, _engine?: Engine) {
    this.rs?.close();
    this.rs = null;
    this.rsLater = null;
    this.body = null;
    this.mine = null;
    this.caughtBy = 0;
    this.flight = null;
    this.vis = this.drawnIn = this.path = null;
    this.visOn = false;
    this.flownThrow = -1;
    this.loose = { from: -1, to: -1 };
    this.disc = map.def.mode === 'disc';
    /* (Basketball, a mini-game with the egg: it falls slowly, shared/eggball.ts HOOP) */
    const hoop = map.def.mode === 'mini' && !!map.def.mini && MINI_BY_ID[map.def.mini]?.egg === 'hoop';
    this.hoop = hoop;
    if (map.def.mode !== 'egg' && !this.disc && !hoop) return;
    /* (shared/eggball.ts createEgg's body as a record: its gravity scale; the module's world has its shape and drag) */
    this.body = new ObjBody(hoop ? HOOP.gravity : 1);
    this.body.setActive(false);
    this.rsLater = () => RsObj.open('egg', map);
    this.rsOpen();
  }
  /* (a panic in the module, the call threw: the egg follows the server for the rest of the map) */
  private rsDrop(e: unknown) {
    RsObj.why = `failed: ${this.rs?.panic || (e as Error).message}`;
    this.rs?.close();
    this.rs = null;
    this.rsLater = null;
  }

  /* n ticks of the egg's flight on the Rust room's module: each tick its world's step, the landing rule and the
     flight's count; the rows' touches give the splats, each with the egg as it went into its tick */
  private fly(n: number) {
    const body = this.body!;
    if (!this.rs || n <= 0) return;
    const p = body.getPosition(), v = body.getLinearVelocity();
    let was = { x: p.x, y: p.y, vx: v.x, vy: v.y };
    const f = this.flight;
    let rows: Float64Array;
    try {
      rows = this.rs.eggGo(body, n, f ? f.since : -1, !!f?.hit);
    } catch (e) {
      return this.rsDrop(e);
    }
    const L = this.rs.eggRowLen;
    for (let at = 0; at + L <= rows.length; at += L) {
      for (let k = 0; k < Math.min(2, rows[at + E_BEGUN]); k++) this.splat(rows[at + E_PT + 3 * k] ? { x: rows[at + E_PT + 3 * k + 1], y: rows[at + E_PT + 3 * k + 2] } : undefined, was, was);
      was = { x: rows[at + E_X], y: rows[at + E_Y], vx: rows[at + E_VX], vy: rows[at + E_VY] };
    }
    const at = rows.length - L;
    if (f && at >= 0) {
      if (rows[at + E_SINCE] < 0) this.flight = null;
      else {
        f.since = rows[at + E_SINCE];
        f.hit = rows[at + E_HIT] !== 0;
      }
    }
  }

  /* a hard wall hit's splat: the touch's point, the egg's place and speed going into the tick */
  private splat(pt: Pos | undefined, e: Pos, vel: { vx: number; vy: number }) {
    const v = { x: vel.vx, y: vel.vy };
    /* (a disc thrown into a wall lands right there) */
    if (this.disc) return;
    if (!pt) return;
    const l = Math.hypot(e.x - pt.x, e.y - pt.y);
    if (l < 1e-6) return;
    const nx = (e.x - pt.x) / l, ny = (e.y - pt.y) / l;
    const speed = -(v.x * nx + v.y * ny);
    if (speed < EGG.splatSpeed) return;
    const now = performance.now();
    this.splatted = this.splatted.filter((q) => now - q.at < 1200);
    if (this.splatted.some((q) => (q.x - pt.x) ** 2 + (q.y - pt.y) ** 2 < 0.7 * 0.7)) return;
    this.splatted.push({ x: pt.x, y: pt.y, at: now });
    this.onSplat?.(pt.x, pt.y, nx, ny, speed);
  }

  get active() {
    return !!this.body?.isActive();
  }

  /* A snapshot: the server's egg (or none: someone has it), then run it `ahead` ticks to the present. `thrown`: the
     last throw, when it's recent enough that its thrower may not be able to catch it yet (ticks since, at the snapshot) */
  /* (tick: the snapshot's, for how long the server had the egg loose: view) */
  sync(sb: BallSnap | undefined, ahead: number, balls: Balls, ping: number, thrown?: { id: number; since: number }, tick?: number) {
    const body = this.body;
    if (!body) return;
    if (this.rsLater) this.rsOpen();
    if (tick !== undefined && sb && sb.flags & BF_ALIVE) {
      if (this.loose.to < 0 || tick < this.loose.to || tick - this.loose.to > 3) this.loose = { from: tick, to: tick };
      else this.loose.to = tick;
    }
    /* (the room's own path for the egg, its last two snapshots, while it has it loose: a pass drawn in flight, view) */
    if (sb && sb.flags & BF_ALIVE) {
      const pt = { x: sb.x, y: sb.y, at: performance.now() };
      this.path = { prev: this.path?.cur ?? pt, cur: pt };
    } else this.path = null;
    const now = performance.now();
    const waiting = this.mine && now - this.mine.at < Math.max(ping, 40) + 250;
    if (!sb || !(sb.flags & BF_ALIVE)) {
      /* still ours on the server for a moment after we threw: keep flying the one we threw */
      if (waiting) return;
      this.mine = null;
      this.flight = null;
      body.setActive(false);
      this.rs?.off();
      this.caughtBy = 0;
      return;
    }
    this.mine = null;
    this.flight = thrown ? { id: thrown.id, since: thrown.since, hit: false, clear: false } : null;
    /* a catch we guessed that the server hasn't made (yet): keep showing it caught for a moment, then let it go */
    if (this.caughtBy && now - this.caughtAt < Math.max(ping, 40) + 200) return;
    this.caughtBy = 0;
    body.setActive(true);
    body.setTransform(Vec2(sb.x, sb.y), 0);
    body.setLinearVelocity(Vec2(sb.vx, sb.vy));
    body.setAngularVelocity(sb.w ?? 0);
    this.fly(Math.min(ahead, 30));
    const p = body.getPosition();
    this.cur = { x: p.x, y: p.y };
    this.prev = { ...this.cur };
    this.checkCatch(balls, this.skip(balls));
  }

  /* who can't catch it right now: the thrower, until it has flown the room's selfPass ticks (or, from an older room,
     until it has been out of their reach or come back off a wall) */
  private skip(balls: Balls) {
    const f = this.flight;
    /* (a disc's thrower never catches their own throw) */
    if (this.disc) return f ? f.id : -1;
    if (f && this.selfPass > 0) return f.since >= this.selfPass ? -1 : f.id;
    if (!f || f.clear || f.hit) return -1;
    const b = balls.get(f.id), e = this.body!.getPosition();
    const q = b?.alive && b.body.isActive() ? b.body.getPosition() : null;
    if (!q || (q.x - e.x) ** 2 + (q.y - e.y) ** 2 >= EGG.catchDist * EGG.catchDist) f.clear = true;
    return selfCatchOk(f.clear, f.hit) ? -1 : f.id;
  }

  /* One predicted tick. */
  step(balls: Balls, you: number) {
    const body = this.body;
    if (!body || !body.isActive()) return;
    this.prev = { ...this.cur };
    this.fly(1);
    const p = body.getPosition();
    this.cur = { x: p.x, y: p.y };
    if (this.mine) this.mine.ticks++;
    this.checkCatch(balls, this.skip(balls));
  }

  private checkCatch(balls: Balls, skip: number) {
    const body = this.body!;
    const e = body.getPosition();
    const R = eggOrDisc(this.disc).catchDist;
    for (const [id, b] of balls) {
      if (id === skip || !b.alive || !b.body.isActive()) continue;
      /* (a loose disc after a turnover: only the other team picks it up) */
      if (this.disc && !this.flight && this.teamOf && !discGrabbable({ side: this.side, holder: 0 }, this.teamOf(id))) continue;
      const q = b.body.getPosition();
      if ((q.x - e.x) ** 2 + (q.y - e.y) ** 2 < R * R) {
        this.caughtBy = id;
        this.caughtAt = performance.now();
        body.setActive(false);
        this.rs?.off();
        return;
      }
    }
  }

  /* You clicked to throw: show the egg leaving now, the way the server will throw it. */
  throwLocal(you: number, from: Pos, d: [number, number]) {
    const body = this.body;
    if (!body) return;
    /* (no world in the module: the server's egg shows the throw) */
    if (!this.rs) return;
    this.mine = { at: performance.now(), id: you, ticks: 0 };
    this.caughtBy = 0;
    this.vis = this.drawnIn = null;
    this.visOn = false;
    /* from the same spot as the server: in front of you, or the face of a wall you're against */
    let at: [number, number];
    try {
      at = this.rs.eggThrow(from, d);
    } catch (e) {
      /* (a panic: the server's egg shows the throw, as with no world in the module) */
      this.mine = null;
      return this.rsDrop(e);
    }
    const [x, y] = at;
    const P = eggOrDisc(this.disc);
    this.flight = { id: you, since: 0, hit: false, clear: !this.disc && Math.hypot(x - from.x, y - from.y) >= EGG.catchDist };
    body.setActive(true);
    body.setTransform(Vec2(x, y), 0);
    const sp = this.hoop ? HOOP.throwSpeed : P.throwSpeed;
    body.setLinearVelocity(Vec2(d[0] * sp, d[1] * sp));
    body.setAngularVelocity(0);
    this.cur = { x, y };
    this.prev = { ...this.cur };
  }

  view(alpha: number, d?: EggDrawn): BallSnap | null {
    const body = this.body;
    const live = !!body?.isActive();
    const v = live ? body!.getLinearVelocity() : { x: 0, y: 0 };
    /* (following the server, no world in the module: drawn as the room's own path is below, between its last two
       snapshots, a tick behind; a frame with no drawing context (tests) reads the record) */
    const fol = live && d && !this.rs && this.path ? this.path : null;
    const at = fol ? lerpPath(fol, d!.now) : live ? { x: this.prev.x + (this.cur.x - this.prev.x) * alpha, y: this.prev.y + (this.cur.y - this.prev.y) * alpha } : null;
    if (!d) return at ? { id: EGG_ID, flags: BF_ALIVE, ...at, vx: v.x, vy: v.y } : null;
    const e = d.state.egg;
    const held = this.holderNow(d.state, d.you);
    /* (where it's drawn now: loose, or on its holder) */
    const target = at ?? (held ? d.pos(held) : undefined);
    /* the egg left the hands it was last drawn in: someone else's throw this page hadn't flown yet (loose now, or caught
       already by another ball); never your own (drawn from your throw at once), a kickoff or a tackle (no new throw) */
    const was = this.drawnIn;
    const fresh = !!e && !!e.thrower && e.thrower === was?.id && e.thrownAt !== this.flownThrow;
    if (EGG_FLIGHT.on && was && was.id !== d.you && !this.mine && !this.vis && target && (live || (fresh && held && held !== was.id))) {
      /* While the room still has it loose: drawn along the room's own path (its snapshots), from just out of the
         thrower's hands to the catch, as long as the room had it in the air and no longer, a link's time late. Caught
         already in every snapshot this page heard (frames held up on a busy computer): flown from the hands to the
         catcher at the throw's speed, no longer than the room had it loose (by this page's clock or the room's,
         whichever is further on). A hand-off the room never had loose isn't flown. */
      const real = e && this.loose.from >= e.thrownAt - 1 ? ((this.loose.to - this.loose.from + 1) * 1000) / TICK_RATE : 0;
      const from = { x: was.x, y: was.y };
      if (this.path) this.vis = { kind: 'path', from, at: d.now, ms: EGG_FLIGHT.maxMs, tick: d.tick, frames: 0 };
      else if (real > 0) {
        const sp = this.hoop ? HOOP.throwSpeed : eggOrDisc(this.disc).throwSpeed;
        const ms = Math.min(real, EGG_FLIGHT.maxMs, Math.max(EGG_FLIGHT.minMs, (Math.hypot(target.x - from.x, target.y - from.y) * 1000) / sp));
        this.vis = { kind: 'lerp', from, at: d.now, ms: Math.max(EGG_FLIGHT.minMs, ms), tick: d.tick, frames: 0 };
      } else this.flownThrow = e?.thrownAt ?? -1;
    }
    if (e?.thrownAt !== undefined && (live || this.vis)) this.flownThrow = e.thrownAt;
    /* how far along a flown catch is: by this page's clock or by the room's (the snapshots' ticks since), whichever is
       further on, so a page that draws late never draws it in the air longer than the room had it */
    const prog = (x: EggFlight) => Math.min(1, Math.max((d.now - x.at) / x.ms, d.tick !== undefined && x.tick !== undefined ? ((d.tick - x.tick) * 1000) / TICK_RATE / x.ms : 0));
    /* (on: the room has it loose (a path), or the catch's flight isn't done; drawn in 2 frames at least, the last at its
       end, so a pass is never skipped between two late frames; a path past maxMs hands over to the egg as predicted) */
    const vis = this.vis && ((this.vis.kind === 'path' ? !!this.path && d.now - this.vis.at < this.vis.ms : prog(this.vis) < 1) || this.vis.frames < 2) ? this.vis : null;
    this.vis = vis;
    if (vis || live) this.drawnIn = null;
    else if (held) {
      const p = d.pos(held);
      this.drawnIn = p ? { id: held, x: p.x, y: p.y } : null;
    }
    /* (nobody holding it and none loose: the server's word that it left is on its way; the hands it was in are kept) */
    let pt: Pos | undefined;
    if (vis?.kind === 'path') {
      /* (between the room's last two snapshots of it, a tick behind; caught since: at the catcher) */
      if (this.path) pt = lerpPath(this.path, d.now);
      else pt = target;
    } else if (vis && target) {
      const k = prog(vis);
      pt = { x: vis.from.x + (target.x - vis.from.x) * k, y: vis.from.y + (target.y - vis.from.y) * k };
    }
    if (vis && pt) {
      vis.frames++;
      this.visOn = true;
      return { id: EGG_ID, flags: BF_ALIVE, x: pt.x, y: pt.y, vx: v.x, vy: v.y };
    }
    this.visOn = false;
    return at ? { id: EGG_ID, flags: BF_ALIVE, ...at, vx: v.x, vy: v.y } : null;
  }
  /* (eggFlightLive.ts) a pass drawn in flight (path: along the room's snapshots; lerp: a catch heard late, flown to the
     catcher), the ball last drawn holding the egg (and where), the last throw (its tick) drawn in flight, and the room's
     path for a loose egg (its last two snapshots, as they came) */
  private vis: EggFlight | null = null;
  private drawnIn: { id: number; x: number; y: number } | null = null;
  private flownThrow = -1;
  private path: { prev: Pos & { at: number }; cur: Pos & { at: number } } | null = null;
  /* a flight drawn in the last view (holder) */
  private visOn = false;
  /* the last stretch of snapshots that had the egg loose: first and last tick */
  private loose = { from: -1, to: -1 };

  /* who has it for the game: the server's holder, or the catch we're guessing; not you right after your own throw */
  private holderNow(state: GameState, you: number) {
    const h = state.egg?.holder ?? 0;
    if (h === you && this.mine) return 0;
    return h || this.caughtBy;
  }
  /* who to draw holding it: holderNow, but nobody while a pass is drawn in flight (view) */
  holder(state: GameState, you: number) {
    if (this.vis && this.visOn) return 0;
    return this.holderNow(state, you);
  }

  /* The aim line (eggUi.ts): a throw from `from` along the unit `d` flown in the module's egg world, the same start
     (eggThrow) and the same steps as a real one, on a scratch body; the world's egg is put back off after (it's off
     while you hold it). Eggball only; null with no world in the module or while the egg is loose. */
  aim(from: Pos, d: [number, number]): AimPath | null {
    if (!this.rs || this.disc || this.hoop || this.body?.isActive()) return null;
    try {
      const [x, y] = this.rs.eggThrow(from, d);
      const b = (this.aimBody ??= new ObjBody(1));
      b.setActive(true);
      b.setTransform(Vec2(x, y), 0);
      b.setLinearVelocity(Vec2(d[0] * EGG.throwSpeed, d[1] * EGG.throwSpeed));
      b.setAngularVelocity(0);
      const rows = this.rs.eggGo(b, AIM_TICKS, 0, false);
      this.rs.off();
      return aimFrom({ x, y }, rows, this.rs.eggRowLen, { x: E_X, y: E_Y, begun: E_BEGUN });
    } catch (e) {
      this.rsDrop(e);
      return null;
    }
  }
  private aimBody: ObjBody | null = null;
}

/* the egg between the room's last two snapshots of it, a tick behind (by when they came) */
function lerpPath(path: { prev: Pos; cur: Pos & { at: number } }, now: number): Pos {
  const { prev, cur } = path, u = Math.min(1, (now - cur.at) / (1000 / TICK_RATE));
  return { x: prev.x + (cur.x - prev.x) * u, y: prev.y + (cur.y - prev.y) * u };
}
