/* The page's side objects on the Rust predictor (pred-rs, batch 12; server-rs predict_obj.rs, room-wasm pred_obj.rs):
   the loose egg or disc (game/eggPredict.ts), Volleyball's ball (minis/groupF.ts) and Boostball's big ball's height
   (minis/groupH.ts with game/rustPredictBb.ts). Since pred-h the only way: the page makes no world for them.
   The egg's and the volleyball's worlds are the module's own (one instance of it for the two, apart from the
   predictor's: they fly whether or not the Rust predictor plays the balls). The page keeps a record of each (ObjBody)
   that the drawing and the catch guess read: before each tick the record goes in (only what the page changed reaches
   Box2D there), after it the record is set to the row that comes back.
   With no world in the module (RsObj.open 'later' or null, or a panic since) the object follows the server: put where
   each snapshot has it, nothing flown ahead (eggPredict.ts, groupF.ts say how it is drawn). */
import type { ParsedMap } from '../../shared/map';
import { PHYS, TIMING } from '../../shared/constants';
import { powerupsFor } from '../../shared/rules';
import { planckSlop } from '../../shared/simData/geom';
import { gameWorldOptions, type WorldOptions } from '../../shared/simData/worldOptions';
import { PHYS_FIX } from '../../shared/physFixLive';
import { rpKindsNow, rpPairsNow } from '../../shared/rustSimLive';
import { roomRsFailed, roomRsModule } from '../../server/rsRoomSource';
import { instanceNow, instanceReady } from '../../server/wasmInstance';

interface ObjExports {
  memory: WebAssembly.Memory;
  room_buf(n: number): number;
  room_out(): number;
  pred_egg_open?(): number;
  pred_egg_close(): void;
  pred_egg_set(on: number, x: number, y: number, a: number, vx: number, vy: number, w: number): void;
  pred_egg_go(n: number, since: number, hit: number): number;
  pred_egg_row(): number;
  pred_egg_throw(x: number, y: number, dx: number, dy: number): number;
  pred_volley_open(): number;
  pred_volley_close(): void;
  pred_volley_set(on: number, x: number, y: number, a: number, vx: number, vy: number, w: number, g: number): void;
  pred_volley_go(tick: number, balls: number, last: number, waiting: number): number;
  pred_volley_row(): number;
  pred_obj_freeze(on: number): void;
}

/* an egg row (predict_obj.rs EGG_ROW): on, x, y, angle, vx, vy, w, landed, since, hit, touches begun, then two of them:
   has a point, x, y */
export const E_X = 1, E_Y = 2, E_A = 3, E_VX = 4, E_VY = 5, E_W = 6, E_SINCE = 8, E_HIT = 9, E_BEGUN = 10, E_PT = 11;
/* a volley row (VOLLEY_ROW): on, x, y, angle, vx, vy, w, its share of gravity, who hit it */
const V_G = 7, V_WHO = 8;

const enc = new TextEncoder();
const dec = new TextDecoder();

/* the world the page made for a side object before pred-h: createWorld(map) with the default numbers and no rules, its
   options the game's (simData/worldOptions.ts: what that world kept in `opt`) */
function objBase(map: ParsedMap, opt: WorldOptions): Record<string, unknown> {
  return {
    map: map.def, players: [], phys: PHYS, timing: TIMING, opt, planckSlop: planckSlop(), thresh: opt.restitutionThreshold, init: {}, seed: 1, seed0: 1,
    puKinds: powerupsFor(undefined, !!map.gravity, map.def.powerups), timeLimitMin: 10, capLimit: 3, mercy: 0, fillTo: 0, physFix: PHYS_FIX, settings: {},
    isPrivate: false, tick: 0, features: map.features, t0: 0, defaultEmotes: [], humanOnly: true, predPairs: rpPairsNow(), predKinds: rpKindsNow(),
  };
}

export class RsObj {
  panic = '';
  private eggRow: number;
  private volleyRow: number;
  private constructor(private x: ObjExports, readonly kind: 'egg' | 'volley') {
    this.eggRow = x.pred_egg_row();
    this.volleyRow = x.pred_volley_row();
  }

  /* the object's world for this map. 'later': the module isn't in yet (server/rsRoomSource.ts: its fetch and compile,
     which a map may open before: the page's first game) or no instance of it is ready on this thread
     (server/wasmInstance.ts: only for a module over Blink's 8 MiB line, WASM_SPARES; room_rs.wasm is under it, so an
     instance is made at once from the moment the module is in): ask again at the next snapshot (the world keeps
     nothing but the body, which every tick sets). null, for the rest of the map: the module failed to load (a retry's module opens the next map, as the Rust predictor's: client.ts rpLate), the module has no
     pred_egg_open (an older one), the map has no such object or the open failed. Either way the object follows the
     server meanwhile. */
  static open(kind: 'egg' | 'volley', map: ParsedMap): RsObj | 'later' | null {
    const mod = roomRsModule();
    /* (tests: __TB_RP_OBJ_LATER, the module never ready) */
    if ((globalThis as { __TB_RP_OBJ_LATER?: boolean }).__TB_RP_OBJ_LATER) return ((RsObj.why = 'module not in'), 'later');
    if (!mod || !instanceReady(mod)) return ((RsObj.why = 'module not in'), roomRsFailed() ? null : 'later');
    let o: RsObj | undefined;
    try {
      const imports: Record<string, Record<string, (...a: number[]) => number | void>> = {};
      for (const i of WebAssembly.Module.imports(mod)) {
        if (i.kind !== 'function') continue;
        (imports[i.module] ??= {})[i.name] = i.module === 'env' ? (p: number, n: number) => void (o && (o.panic = dec.decode(new Uint8Array(o.x.memory.buffer, p, n)))) : i.module === 'wasi_snapshot_preview1' && i.name.startsWith('fd_') ? () => 8 : () => 52;
      }
      const x = instanceNow(mod, imports as WebAssembly.Imports).exports as unknown as ObjExports;
      if (!x.pred_egg_open) return null;
      o = new RsObj(x, kind);
      const d = enc.encode(JSON.stringify({ map: map.def, base: objBase(map, gameWorldOptions()) }));
      /* (the buffer first: it may grow the memory) */
      const at = x.room_buf(d.length);
      new Uint8Array(x.memory.buffer, at, d.length).set(d);
      const r = kind === 'egg' ? x.pred_egg_open() : x.pred_volley_open();
      if (r < 0) RsObj.why = `refused ${r}`;
      return r >= 0 ? o : null;
    } catch (e) {
      RsObj.why = `failed: ${o?.panic || (e as Error).message}`;
      return null;
    }
  }
  /* (why the last open gave none, for tests) */
  static why = '';
  close() {
    try {
      if (this.kind === 'egg') this.x.pred_egg_close();
      else this.x.pred_volley_close();
    } catch { /* dead after a panic */ }
  }
  private out(n: number): Float64Array {
    const at = this.x.room_out();
    if (!n) return new Float64Array(0);
    return new Float64Array(this.x.memory.buffer.slice(at, at + n * 8));
  }
  /* the page turned the object off (body.setActive(false): caught, held, gone from the snapshot). Told at once, not at
     the next tick: a body switched off drops its touches there and then, so one switched on again where it was
     begins them anew (the egg's wall hit: a disc that lands) */
  off() {
    if (this.kind === 'egg') this.x.pred_egg_set(0, 0, 0, 0, 0, 0, 0);
    else this.x.pred_volley_set(0, 0, 0, 0, 0, 0, 0, 0);
  }
  /* (tests' control: the world stops stepping) */
  freeze(on: boolean) {
    this.x.pred_obj_freeze(on ? 1 : 0);
  }

  /* the egg flown n ticks from the body as the page has it; the body is set to the last row. `since`: the throw's ticks
     in the air (-1: no flight), `hit`: it has hit a wall. The rows (eggRow numbers each) */
  eggGo(body: ObjBody, n: number, since: number, hit: boolean): Float64Array {
    const p = body.getPosition(), v = body.getLinearVelocity(), on = body.isActive();
    this.x.pred_egg_set(on ? 1 : 0, p.x, p.y, body.getAngle(), v.x, v.y, body.getAngularVelocity());
    const rows = this.out(this.x.pred_egg_go(n, since, hit ? 1 : 0));
    const at = rows.length - this.eggRow;
    if (at >= 0) take(body, rows, at);
    return rows;
  }
  get eggRowLen() {
    return this.eggRow;
  }
  /* where a throw from `c` along the unit `d` starts (shared/eggball.ts eggThrowStart) */
  eggThrow(c: { x: number; y: number }, d: [number, number]): [number, number] {
    const o = this.out(this.x.pred_egg_throw(c.x, c.y, d[0], d[1]));
    return [o[0], o[1]];
  }

  /* Volleyball's ball one tick from the body as the page has it; the body is set to the row. Returns who hit it (0:
     nobody); `last` takes the hit */
  volleyGo(body: ObjBody, tick: number, balls: readonly { id: number; x: number; y: number; vx: number; vy: number; r: number; alive: boolean }[], last: Map<number, number>, waiting: boolean): number {
    const p = body.getPosition(), v = body.getLinearVelocity();
    this.x.pred_volley_set(body.isActive() ? 1 : 0, p.x, p.y, body.getAngle(), v.x, v.y, body.getAngularVelocity(), body.getGravityScale());
    const n = balls.length * 7 + last.size * 2;
    const f = new Float64Array(n);
    let k = 0;
    for (const b of balls) {
      f[k++] = b.id; f[k++] = b.x; f[k++] = b.y; f[k++] = b.vx; f[k++] = b.vy; f[k++] = b.r; f[k++] = b.alive ? 1 : 0;
    }
    for (const [id, t] of last) {
      f[k++] = id; f[k++] = t;
    }
    const at = this.x.room_buf(n * 8);
    new Uint8Array(this.x.memory.buffer, at, n * 8).set(new Uint8Array(f.buffer));
    const row = this.out(this.x.pred_volley_go(tick, balls.length, last.size, waiting ? 1 : 0));
    take(body, row, 0);
    if (body.getGravityScale() !== row[V_G]) body.setGravityScale(row[V_G]);
    const who = row[V_WHO];
    if (who) last.set(who, tick);
    return who;
  }
}

/* the page's body set to a row's first seven numbers: on, x, y, angle, vx, vy, w */
const pt = { x: 0, y: 0 };
function take(body: ObjBody, r: Float64Array, at: number) {
  const on = r[at] !== 0;
  if (body.isActive() !== on) body.setActive(on);
  pt.x = r[at + E_X];
  pt.y = r[at + E_Y];
  body.setTransform(pt as never, r[at + E_A]);
  pt.x = r[at + E_VX];
  pt.y = r[at + E_VY];
  body.setLinearVelocity(pt as never);
  body.setAngularVelocity(r[at + E_W]);
}

type V = { x: number; y: number };
/* A side object's record on the page (pred-h): the body the page made in its own world before, less the world. It keeps
   b2/world.ts B3Body's rules for a dynamic body that never steps, so every number read is the one B3Body gave: a set to
   the place, speed or spin it has already is a no-op (it keeps its own zero's sign), the vectors are handed out by
   reference and changed in place. Made as shared/eggball.ts createEgg and shared/minis/volley.ts createVolley made the
   body: at rest at (0, 0), in play, with their gravity scale (the module's world has the rest of the body). */
export class ObjBody {
  private pos = { x: 0, y: 0 };
  private vel = { x: 0, y: 0 };
  private angle = 0;
  private w = 0;
  private active = true;
  constructor(private gravityScale = 1) {}
  getPosition() { return this.pos; }
  getLinearVelocity() { return this.vel; }
  getAngle() { return this.angle; }
  getAngularVelocity() { return this.w; }
  getGravityScale() { return this.gravityScale; }
  isActive() { return this.active; }
  setActive(on: boolean) { this.active = on; }
  setTransform(p: V, angle: number) {
    if (p.x === this.pos.x && p.y === this.pos.y && angle === this.angle) return;
    this.pos.x = p.x;
    this.pos.y = p.y;
    this.angle = angle;
  }
  setLinearVelocity(v: V) {
    if (v.x === this.vel.x && v.y === this.vel.y) return;
    this.vel.x = v.x;
    this.vel.y = v.y;
  }
  setAngularVelocity(w: number) {
    if (w === this.w) return;
    this.w = w;
  }
  setGravityScale(g: number) { this.gravityScale = g; }
}
