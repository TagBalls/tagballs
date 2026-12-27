/* The data in abilities.ts that the page draws with, the editor checks with and map publish cleans with
, moved here unchanged. It imports no sim code (no Box2D, no physics step, no room);
   abilities.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import { DT } from '../constants';
import { GRAPPLE_METER_RUN } from '../grappleMeterLive';
import type { Hook } from './physics';
import { ABIL, KEY_AB1, KEY_AB2, KEY_AB3, sameCfg, type AbCfg } from '../abilitySets';
import type { Phys } from '../rules';
import { abilityWorlds, worldBallBounce } from './worldLists';
import { powerOf } from './ballState';
import { fitBall } from './fit';
import type { BodyLike, WorldLike } from './bodyLike';
/* (abilitySets.ts: ABIL and the ability keys, as abilities.ts has them) */
export * from '../abilitySets';

/* ---------- per-ball state ---------- */
export interface AbState {
  /* ability keys held last tick */
  k: number;
  /* Grapple: the rope out */
  hook: Hook | null;
  /* Heavy: on now */
  hv: boolean;
  /* Thrusters: heading (rad, 0 up, + tilted right) and its turn rate, fuel, which fired this tick (1 left, 2 right) */
  th: number;
  tw: number;
  fuel: number;
  thr: number;
  /* Arrows: ticks drawn, ticks of rest left */
  chg: number;
  cd: number;
  /* Arrows with hit points (shared/arrowAim.ts, AbCfg.arrowFx 'damage'): damage taken, and ticks since the last hit or
     heal (one comes back every ARROW_HP.regen). The server's; prediction takes damage from the arrows block. */
  dmg?: number;
  heal?: number;
  /* Grapple's meter (shared/grappleMeterLive.ts): ticks of rope left, ticks before a new rope after a snap, and flags
     (GM_EMPTY: ran dry, no rope until it's back to ABIL.grapple.rearm; GM_RELEASE: no rope until the key is let go) */
  gm: number;
  gl: number;
  gf: number;
}
export const GM_EMPTY = 1;
/* No new rope now: a snap's wait, or the meter ran dry and hasn't refilled to `rearm` yet */
const grappleLocked = (s: AbState | undefined) => !!s && (s.gl > 0 || (s.gf & GM_EMPTY) !== 0);
/* The HUD and the rope show red: no rope to be had (the wait or a dry meter, or stunned or frozen solid) */
export const grappleDown = (s: AbState | undefined, stunned: boolean) => GRAPPLE_METER_RUN.on && (stunned || grappleLocked(s));

/* ---------- arrows ---------- */
/* n: the server's number (prediction's own shots are negative until the server's list has them); id: who shot it;
   at: the tick it left (it's at x, y then, going vx, vy, falling at g); end: the tick it stops (stuck in a wall at
   ex, ey, or dropped); k: its knockback; hit: the tick it hit ball v */
export interface Arrow { n: number; id: number; team: number; x: number; y: number; vx: number; vy: number; g: number; at: number; end: number; ex: number; ey: number; l: number; k: number; hit?: number; v?: number }

/* where an arrow is `t` ticks after it left (fractions too, for drawing), and how fast it's going */
export function arrowAt(a: Arrow, tick: number): { x: number; y: number; vx: number; vy: number; flying: boolean } {
  const n = tick - a.at;
  if (n >= a.end - a.at) {
    const m = a.end - a.at, s = m * DT;
    return { x: a.ex, y: a.ey, vx: a.vx, vy: a.vy + a.g * s, flying: false };
  }
  const s = Math.max(0, n) * DT;
  return { x: a.x + a.vx * s, y: a.y + a.vy * s + 0.5 * a.g * s * s, vx: a.vx, vy: a.vy + a.g * s, flying: n > 0 };
}
/* an angle (radians, screen: +y down) as the input's aim code */
export const aimCode = (rad: number) => 1 + (((Math.round((rad / (Math.PI * 2)) * 4096) % 4096) + 4096) % 4096);
export const aimRad = (code: number) => ((code - 1) / 4096) * Math.PI * 2;

/* per-ball state, an arrow's longest flight and the snapshot's ability block (pure: moved from abilities.ts, delete-patch-a2) */
export const newAb = (): AbState => ({ k: 0, hook: null, hv: false, th: 0, tw: 0, fuel: ABIL.thrust.fuel, thr: 0, chg: 0, cd: 0, gm: ABIL.grapple.meter, gl: 0, gf: 0 });
interface ArrowHit { n: number; by: number; id: number; x: number; y: number }
/* GameState.arrows: each arrow as numbers */
type ArrowWire = number[];
export function readAbBlock(b: Uint8Array | undefined): Map<number, AbState> {
  const out = new Map<number, AbState>();
  if (!b?.length) return out;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = v.getUint8(0);
  let o = 1;
  for (let i = 0; i < n && o + 2 <= b.byteLength; i++) {
    const id = v.getUint8(o), m = v.getUint8(o + 1);
    o += 2;
    const s = newAb();
    s.k = (m & 1 ? KEY_AB1 : 0) | (m & 2 ? KEY_AB2 : 0) | (m & 64 ? KEY_AB3 : 0);
    if (m & 4) {
      s.th = v.getFloat32(o, true);
      s.tw = v.getFloat32(o + 4, true);
      o += 8;
    }
    if (m & 8) {
      s.hook = { x: v.getFloat32(o, true), y: v.getFloat32(o + 4, true), len: v.getFloat32(o + 8, true), end: Number.MAX_SAFE_INTEGER };
      o += 12;
    }
    if (m & 16) {
      s.chg = v.getUint8(o);
      s.cd = v.getUint8(o + 1);
      o += 2;
    }
    /* (bit 128, thrust-feel-3: the room's fuel is half a unit under the byte; server-rs abilities.rs fuel_half) */
    if (m & 32) s.fuel = v.getUint8(o++) - (m & 128 ? 0.5 : 0);
    out.set(id, s);
  }
  /* Grapple's meters */
  if (o < b.byteLength) {
    const g = v.getUint8(o++);
    for (let i = 0; i < g && o + 4 <= b.byteLength; i++, o += 4) {
      const id = v.getUint8(o);
      let s = out.get(id);
      if (!s) out.set(id, (s = newAb()));
      s.gm = v.getUint8(o + 1);
      s.gl = v.getUint8(o + 2);
      s.gf = v.getUint8(o + 3);
    }
  }
  /* fuel-wide: a row's fuel over 255 (a room from before never sends it: the byte's 255 stands) */
  if (o < b.byteLength) {
    const w = v.getUint8(o++);
    for (let i = 0; i < w && o + 2 <= b.byteLength; i++, o += 2) {
      const s = out.get(v.getUint8(o));
      if (s && s.fuel === 255) s.fuel = 255 + v.getUint8(o + 1) / 2;
    }
  }
  return out;
}

/* ---------- a world's abilities: the record and what the page reads and writes of it ----------
   Moved from abilities.ts unchanged, less the contact listener its maker adds there (Grapple's snap: the engine's own
   worlds; the page's records never emit a contact). abilities.ts keeps the same names: the readers re-exported, the
   writers wrapped so an engine world's record is still made with its listener. */
interface AbWorld {
  cfg: AbCfg | null;
  arrows: Arrow[];
  n: number;
  dirty: boolean;
  hits: ArrowHit[];
}
const abWorlds = new WeakMap<WorldLike, AbWorld>();
const abStore = (world: WorldLike) => {
  let w = abWorlds.get(world);
  if (!w) abWorlds.set(world, (w = { cfg: null, arrows: [], n: 0, dirty: false, hits: [] }));
  return w;
};
/* the room and prediction set the game's abilities (null: none) */
export function setAbilities(world: WorldLike, cfg: AbCfg | null) {
  const w = abStore(world);
  if (cfg) abilityWorlds.add(world);
  else abilityWorlds.delete(world);
  if (cfg?.bump) worldBallBounce.set(world, cfg.bump);
  else worldBallBounce.delete(world);
  if (sameCfg(w.cfg, cfg)) return;
  w.cfg = cfg;
  if (!cfg) {
    w.arrows = [];
    w.dirty = true;
  }
}
export const abCfgOf = (world: WorldLike) => abWorlds.get(world)?.cfg ?? null;
export const arrowsOf = (world: WorldLike): readonly Arrow[] => abWorlds.get(world)?.arrows ?? [];
/* (the Rust predictor, game/rustPredictModes.ts) the page's count of its own shots, and the arrows a Rust step left */
export const arrowCount = (world: WorldLike) => abWorlds.get(world)?.n ?? 0;
export function predArrows(world: WorldLike, arrows: Arrow[], n: number) {
  const w = abStore(world);
  w.arrows = arrows;
  w.n = n;
}
/* one arrow from GameState.arrows (null: not one; the replay viewer reads them too, client/game/replayAbil.ts) */
export const arrowFromWire = (r: ArrowWire): Arrow | null =>
  Array.isArray(r) && r.length >= 14 && r.every((v) => typeof v === 'number' && Number.isFinite(v))
    ? { n: r[0], id: r[1], team: r[2], x: r[3], y: r[4], vx: r[5], vy: r[6], g: r[7], at: r[8], end: r[9], ex: r[10], ey: r[11], l: r[12], k: r[13], ...(r.length >= 16 ? { hit: r[14], v: r[15] } : {}) }
    : null;
/* Prediction: the server's arrows at this snapshot, plus your own shots it hasn't listed yet; hits after the
   snapshot's tick are undone (the replay finds them again) */
export function setArrows(world: WorldLike, list: readonly ArrowWire[] | undefined, snapTick: number) {
  const w = abStore(world);
  const theirs = (list ?? []).map(arrowFromWire).filter((a): a is Arrow => !!a);
  const mine = w.arrows.filter((a) => a.n < 0 && a.at > snapTick - 90 && !theirs.some((t) => t.id === a.id && t.at === a.at));
  w.arrows = [...theirs, ...mine].map((a) => (a.hit !== undefined && a.hit > snapTick ? { ...a, hit: undefined, v: undefined } : { ...a }));
  w.hits = [];
}

/* Prediction: every ball's state from the snapshot's block (heavy follows its key and the game's slot). `fit`: the
   page's refit (simData/fit.ts); abilities.ts passes the engine's own */
export function applyAbBlock<B extends BodyLike>(world: WorldLike, byId: ReadonlyMap<number, AbState>, bodies: Iterable<[number, B]>, fit: (body: B, phys?: Phys) => void = fitBall) {
  const cfg = abCfgOf(world);
  for (const [id, body] of bodies) {
    const pw = powerOf(body);
    if (!cfg) {
      if (pw.ab) {
        const hv = pw.ab.hv;
        pw.ab = undefined;
        if (hv) fit(body, undefined);
      }
      continue;
    }
    const s = byId.get(id) ?? newAb();
    s.hv = !!(cfg.slot.heavy && s.k & cfg.slot.heavy) && (!cfg.meter || Math.min(s.fuel, cfg.meter) > 0);
    const was = pw.ab?.hv ?? false;
    pw.ab = s;
    if (was !== s.hv) fit(body, cfg.phys);
  }
}
