import { KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, PHYS, TEAM_BLUE, TEAM_RED } from '../../shared/constants';
import { isDiagChar, isSolidChar, type ParsedMap } from '../../shared/map';
import { powerupsFor, timingFor } from '../../shared/rules';
import { PHYS_FIX } from '../../shared/physFixLive';
import { instanceNow } from '../../server/wasmInstance';

interface ArenaBall { id: number; team: 1 | 2; carrying: boolean; dead: number; role: 'atk' | 'def'; wobble: number }
interface ArenaPart { x: number; y: number; vx: number; vy: number; life: number; color: string }
interface P2 { x: number; y: number }

/* the balls' world: the Rust room's predictor here, a TypeScript reference in the test; the same calls */
interface ArenaWorld {
  readonly kind: 'ts' | 'rs';
  add(id: number, team: 1 | 2, x: number, y: number): void;
  pos(id: number): P2;
  vel(id: number): P2;
  /* back at a spawn, still (its spin kept, as setTransform and setLinearVelocity leave it), then enabled */
  respawn(id: number, x: number, y: number): void;
  disable(id: number): void;
  input(id: number, keys: number): void;
  /* one tick; the ball pairs whose touch began in it, lower id first */
  step(): [number, number][];
  close(): void;
}

interface PredX {
  memory: WebAssembly.Memory;
  room_buf(n: number): number;
  room_out(): number;
  pred_open(): number;
  pred_unfit(): number;
  pred_close(): void;
  pred_ball(id: number, team: number): void;
  pred_set(id: number, on: number, x: number, y: number, a: number, vx: number, vy: number, w: number): void;
  pred_keys(id: number, keys: number, bits: number): void;
  pred_row(): number;
  pred_step(tick: number, phase: number): number;
  pred_rows(): number;
  pred_touches(): number;
  room_base(): number;
}
/* (room.rs PHASE_PLAYING; pred_keys' team from bit 8: rustPredict.ts PRED_TEAM_SHIFT) */
const PLAYING = 1, TEAM_SHIFT = 8;

/* the predictor's base for a map, as client.ts rpBase makes it for a public game with nobody's rules; the world's
   options, Box2D's slop and the bounce threshold from the room's own base for the map (`world`: room_base's, the same
   numbers b2/world.ts defaultB3Options(1 / 60) and planckSlop give on every built-in map) */
function demoBase(def: { powerups?: readonly string[] }, world: { opt: unknown; planckSlop: unknown; thresh: unknown }): Record<string, unknown> {
  return {
    map: def, players: [], phys: PHYS, timing: timingFor(undefined), opt: world.opt, planckSlop: world.planckSlop, thresh: world.thresh,
    init: {}, seed: 1, seed0: 1, puKinds: powerupsFor(undefined, false, def.powerups), timeLimitMin: 10, capLimit: 3, mercy: 0, fillTo: 0, physFix: PHYS_FIX, settings: {},
    isPrivate: false, tick: 0, features: [], t0: 0, defaultEmotes: [], humanOnly: true,
  };
}

class RsWorld implements ArenaWorld {
  readonly kind = 'rs';
  private x!: PredX;
  private f64!: Float64Array;
  private row = 0;
  private tick = 0;
  /* each ball's row after the last step (or as last set): id, enabled, x, y, angle, vx, vy, w */
  private at = new Map<number, Float64Array>();
  private keys = new Map<number, number>();
  private team = new Map<number, number>();
  /* the ball pairs touching after the last step (a * 256 + b, a < b) */
  private touching = new Set<number>();
  panic = '';

  /* the predictor for this map, or why it can't move the demo's balls */
  static open(mod: WebAssembly.Module, def: { powerups?: readonly string[] }, map: ParsedMap): RsWorld | string {
    const w = new RsWorld();
    try {
      const imports: Record<string, Record<string, (...a: number[]) => number | void>> = {};
      const dec = new TextDecoder();
      for (const i of WebAssembly.Module.imports(mod)) {
        if (i.kind !== 'function') continue;
        const m = (imports[i.module] ??= {});
        m[i.name] = i.module === 'env' ? (p: number, n: number) => void (w.panic = dec.decode(new Uint8Array(w.x.memory.buffer, p, n))) : i.module === 'wasi_snapshot_preview1' && i.name.startsWith('fd_') ? () => 8 : () => 52;
      }
      w.x = instanceNow(mod, imports as WebAssembly.Imports).exports as unknown as PredX;
      w.row = w.x.pred_row();
      const put = (o: unknown) => {
        const d = new TextEncoder().encode(JSON.stringify(o));
        const at = w.x.room_buf(d.length);
        new Uint8Array(w.x.memory.buffer, at, d.length).set(d);
      };
      /* (the room's base for this map as a public game: server-rs base.rs game, room-wasm room_base) */
      put({ map: def, isPrivate: false, name: 'Demo', id: 'demo', code: null, region: '', seed: 1, t0: 0 });
      const nb = typeof w.x.room_base === 'function' ? w.x.room_base() : 0;
      if (!nb) return 'no base';
      const rb = JSON.parse(dec.decode(new Uint8Array(w.x.memory.buffer, w.x.room_out(), nb))) as { opt: unknown; planckSlop: unknown; thresh: unknown };
      put({ map: def, base: { ...demoBase(def, rb), features: map.features } });
      if (w.x.pred_open() !== 0) return 'refused';
      const n = w.x.pred_unfit();
      const why = dec.decode(new Uint8Array(w.x.memory.buffer, w.x.room_out(), n));
      if (why) {
        w.x.pred_close();
        return why;
      }
      w.f64 = new Float64Array(w.x.memory.buffer);
    } catch (e) {
      return `failed: ${(e as Error).message}${w.panic ? `: ${w.panic}` : ''}`;
    }
    return w;
  }
  private set(id: number, on: number, x: number, y: number, a: number, vx: number, vy: number, wv: number) {
    this.x.pred_set(id, on, x, y, a, vx, vy, wv);
    const r = this.at.get(id)!;
    r[1] = on; r[2] = x; r[3] = y; r[4] = a; r[5] = vx; r[6] = vy; r[7] = wv;
  }
  add(id: number, team: 1 | 2, x: number, y: number) {
    /* (made at 0, 0 disabled, as the page's predictor makes a ball: moved there, then enabled) */
    this.x.pred_ball(id, team);
    const r = new Float64Array(8);
    r[0] = id;
    this.at.set(id, r);
    this.team.set(id, team);
    this.set(id, 0, x, y, 0, 0, 0, 0);
    this.set(id, 1, x, y, 0, 0, 0, 0);
  }
  pos(id: number) { const r = this.at.get(id)!; return { x: r[2], y: r[3] }; }
  vel(id: number) { const r = this.at.get(id)!; return { x: r[5], y: r[6] }; }
  respawn(id: number, x: number, y: number) {
    const r = this.at.get(id)!;
    this.set(id, 0, x, y, 0, 0, 0, r[7]);
    this.set(id, 1, x, y, 0, 0, 0, r[7]);
  }
  disable(id: number) {
    const r = this.at.get(id)!;
    this.set(id, 0, r[2], r[3], r[4], r[5], r[6], r[7]);
  }
  input(id: number, keys: number) { this.keys.set(id, keys); }
  step() {
    for (const id of this.at.keys()) this.x.pred_keys(id, this.keys.get(id) ?? 0, this.team.get(id)! << TEAM_SHIFT);
    this.keys.clear();
    const n = this.x.pred_step(++this.tick, PLAYING);
    if (this.f64.buffer !== this.x.memory.buffer) this.f64 = new Float64Array(this.x.memory.buffer);
    const o0 = this.x.pred_rows() >> 3;
    for (let k = 0; k < n; k++) {
      const o = o0 + k * this.row, r = this.at.get(this.f64[o]);
      if (r) for (let j = 1; j < 8; j++) r[j] = this.f64[o + j];
    }
    /* the touch lists: per ball its id, a count, then the balls it touches */
    const t = this.x.pred_touches(), u8 = new Uint8Array(this.x.memory.buffer, this.x.room_out(), t);
    const now = new Set<number>();
    for (let o = 0; o + 1 < t; ) {
      const a = u8[o], c = u8[o + 1];
      for (let k = 0; k < c; k++) {
        const b = u8[o + 2 + k];
        if (this.at.has(a) && this.at.has(b)) now.add(a < b ? a * 256 + b : b * 256 + a);
      }
      o += 2 + c;
    }
    const begun: [number, number][] = [];
    for (const p of now) if (!this.touching.has(p)) begun.push([p >> 8, p & 255]);
    this.touching = now;
    return begun.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  }
  close() {
    try { this.x.pred_close(); } catch { /* dead after a panic */ }
  }
}

export class ArenaSim {
  readonly balls: ArenaBall[] = [];
  parts: ArenaPart[] = [];
  readonly flags: Record<1 | 2, { x: number; y: number; cx: number; cy: number }>;
  private fields: Record<1 | 2, Int32Array>;
  private constructor(readonly map: ParsedMap, readonly world: ArenaWorld) {
    const fl = (team: 1 | 2) => map.flags.find((f) => f.team === team)!;
    const f = (this.flags = { 1: fl(TEAM_RED), 2: fl(TEAM_BLUE) });
    this.fields = { 1: this.field(f[1].x, f[1].y), 2: this.field(f[2].x, f[2].y) };
    for (const team of [TEAM_RED, TEAM_BLUE] as (1 | 2)[]) {
      for (let i = 0; i < 3; i++) {
        const p = this.spawnAt(team);
        const id = this.balls.length + 1;
        world.add(id, team, p.x, p.y);
        this.balls.push({ id, team, carrying: false, dead: 0, role: i === 0 ? 'def' : 'atk', wobble: Math.random() * 10 });
      }
    }
  }
  /* the demo on the Rust room's predictor, or null and why not (the predictor refused the map, or failed) */
  static make(map: ParsedMap, mod: WebAssembly.Module): { sim: ArenaSim | null; why: string } {
    const w = RsWorld.open(mod, map.def, map);
    return typeof w === 'string' ? { sim: null, why: w } : { sim: new ArenaSim(map, w), why: '' };
  }
  /* (tests) the demo on another world given the same calls: scripts/rs-arena-demo-test.ts's TypeScript reference */
  static on(map: ParsedMap, world: ArenaWorld): ArenaSim {
    return new ArenaSim(map, world);
  }

  private passable(x: number, y: number) {
    const m = this.map, c = m.grid[y]?.[x];
    if (c === undefined || isSolidChar(c) || isDiagChar(c)) return false;
    return !(m.byCell[y * m.w + x] ?? []).some((i) => m.features[i].type === 'spike');
  }
  /* distance fields toward each flag */
  private field(tx: number, ty: number) {
    const m = this.map, d = new Int32Array(m.w * m.h).fill(1e9);
    const q = [ty * m.w + tx];
    d[q[0]] = 0;
    for (let i = 0; i < q.length; i++) {
      const k = q[i], x = k % m.w, y = (k / m.w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (!this.passable(nx, ny)) continue;
        const nk = ny * m.w + nx;
        if (d[nk] <= d[k] + 1) continue;
        d[nk] = d[k] + 1;
        q.push(nk);
      }
    }
    return d;
  }
  private spawnAt(team: 1 | 2) {
    const list = this.map.spawns[team];
    const s = list[Math.floor(Math.random() * list.length)] ?? this.flags[team];
    return { x: s.cx + (Math.random() - 0.5) * 0.2, y: s.cy + (Math.random() - 0.5) * 0.2 };
  }
  carrierOf(team: 1 | 2) { return this.balls.find((b) => b.carrying && b.team !== team); }
  pos(b: ArenaBall) { return this.world.pos(b.id); }
  private burst(x: number, y: number, color: string, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 2 + Math.random() * 5;
      this.parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.6 + Math.random() * 0.4, color });
    }
  }
  private pop(b: ArenaBall) {
    const p = this.world.pos(b.id);
    this.burst(p.x, p.y, b.team === TEAM_RED ? '#ff4d6d' : '#3fa7ff', 18);
    b.carrying = false;
    b.dead = 90;
    this.world.disable(b.id);
  }
  private keysToward(b: ArenaBall, tx: number, ty: number) {
    const p = this.world.pos(b.id), v = this.world.vel(b.id);
    let dx = tx - p.x, dy = ty - p.y;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d;
    dy /= d;
    const ex = dx * PHYS.maxSpeed - v.x, ey = dy * PHYS.maxSpeed - v.y;
    let k = 0;
    if (ex > 0.6) k |= KEY_RIGHT; else if (ex < -0.6) k |= KEY_LEFT;
    if (ey > 0.6) k |= KEY_DOWN; else if (ey < -0.6) k |= KEY_UP;
    return k;
  }
  /* Walks the distance field a few cells downhill (diagonals only when both side cells are open) and aims there. */
  private followField(b: ArenaBall, f: Int32Array) {
    const p = this.world.pos(b.id), w = this.map.w;
    let x = Math.floor(p.x), y = Math.floor(p.y);
    for (let n = 0; n < 2; n++) {
      let bx = x, by = y, bd = f[y * w + x] ?? 1e9;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (!this.passable(nx, ny)) continue;
        if (dx && dy && (!this.passable(x + dx, y) || !this.passable(x, y + dy))) continue;
        const nd = f[ny * w + nx] + (dx && dy ? 0.4 : 0);
        if (nd < bd) { bd = nd; bx = nx; by = ny; }
      }
      if (bx === x && by === y) break;
      x = bx;
      y = by;
    }
    return { x: x + 0.5, y: y + 0.5 };
  }

  /* one tick at 60 Hz */
  step() {
    const { balls, fields, map } = this;
    for (const b of balls) {
      if (b.dead > 0) {
        if (--b.dead === 0) {
          const p = this.spawnAt(b.team);
          this.world.respawn(b.id, p.x, p.y);
        }
        continue;
      }
      const enemy: 1 | 2 = b.team === TEAM_RED ? TEAM_BLUE : TEAM_RED;
      const p = this.world.pos(b.id);
      let target: P2;
      const chase = this.carrierOf(b.team);
      if (b.carrying) target = this.followField(b, fields[b.team]);
      else if (chase && (b.role === 'def' || Math.hypot(this.pos(chase).x - p.x, this.pos(chase).y - p.y) < 8)) {
        const c = this.pos(chase);
        target = Math.hypot(c.x - p.x, c.y - p.y) < 5 ? { x: c.x, y: c.y } : this.followField(b, fields[b.team]);
      } else if (b.role === 'def') target = this.followField(b, fields[b.team]);
      else target = this.carrierOf(enemy) ? this.followField(b, fields[b.team]) : this.followField(b, fields[enemy]);
      b.wobble += 0.02;
      target = { x: target.x + Math.sin(b.wobble) * 0.12, y: target.y + Math.cos(b.wobble * 1.3) * 0.12 };
      this.world.input(b.id, this.keysToward(b, target.x, target.y));
    }
    const begun = this.world.step();
    /* (an enemy's touch pops a carrier, after the step's other work, as the demo's contact listener always did) */
    for (const [ia, ib] of begun) {
      const a = balls[ia - 1], b = balls[ib - 1];
      if (!a || !b || a.team === b.team) continue;
      queueMicrotask(() => {
        if (a.carrying) this.pop(a);
        if (b.carrying) this.pop(b);
      });
    }
    for (const b of balls) {
      if (b.dead) continue;
      const p = this.world.pos(b.id);
      const enemy: 1 | 2 = b.team === TEAM_RED ? TEAM_BLUE : TEAM_RED;
      for (const i of map.byCell[Math.floor(p.y) * map.w + Math.floor(p.x)] ?? []) {
        if (map.features[i].type === 'spike') this.pop(b);
      }
      const ef = this.flags[enemy], of = this.flags[b.team];
      if (!b.carrying && Math.hypot(p.x - ef.cx, p.y - ef.cy) < 0.8 && !balls.some((o) => o.carrying && o.team === b.team)) {
        b.carrying = true;
      }
      if (b.carrying && Math.hypot(p.x - of.cx, p.y - of.cy) < 0.8 && !this.carrierOf(b.team)) {
        b.carrying = false;
        this.burst(of.cx, of.cy, '#ffd23f', 30);
        this.burst(of.cx, of.cy, b.team === TEAM_RED ? '#ff4d6d' : '#3fa7ff', 30);
      }
    }
  }
  close() { this.world.close(); }
}
