/* The game kinds the Rust predictor (game/rustPredict.ts, server-rs predict.rs) plays past public capture the flag and
   neutral flag (room-wasm-9g): custom games (RUST_PREDICT_CUSTOM) with their abilities, and the modes Knockout,
   Infection, Light trails and Race (Reach the goal and hold-time wins are flag maps already), and 16 mini-games.
   Eggball, Frisbee, Rally and Hockey: game/rustPredictEgg.ts (room-wasm-9e). The other mini-games keep the TypeScript
   predictor: their own parts aren't in it yet.
   The modes' rules in the input are the page's: each step, each ball's answers from the mode's client code (ClientMode
   hold, coast, speedScale, and whether drive does anything) go to the predictor with its keys, where the room's own
   hooks take them (server-rs predict_modes.rs), as client.ts stepAll's loop asks them of the same code. */
import type { BodyLike as Body, PageWorldLike as World } from '../../shared/simData/bodyLike';
import type { MapDef } from '../../shared/map';
import { abCfgOf, arrowCount, arrowsOf, newAb, predArrows, type AbState, type Arrow } from '../../shared/simData/abilities';
import { fitBall } from '../../shared/simData/fit';
import { powerOf } from '../../shared/simData/ballState';
import type { ClientMode } from './modes';
import type { PredBall, RsPred } from './rustPredict';

/* pred_keys' bits (predict_modes.rs): the ball holds still, its keys don't steer, the mode drives it, its abilities
   fire anew (your own ball) */
const PRED_HOLD = 8;
const PRED_COAST = 16;
const PRED_DRIVE = 32;
const PRED_FIRE = 64;

/* the modes the Rust predictor plays, and the mini-games (predict_modes.rs unfit, MINIS: those whose rules in the input
   are the mode's answers alone; each proven on its map, scripts/rs-pred-kinds.ts) */
const MODES: ReadonlySet<string> = new Set(['ctf', 'nf', 'knock', 'infect', 'trails', 'race', 'mini']);
const MINIS: ReadonlySet<string> = new Set(['keepaway', 'koth', 'knockout', 'dodge', 'memory', 'freeze', 'gold', 'joust', 'jugg', 'gungame', 'chairs', 'arrows', 'deatharrows', 'paint', 'tilt', 'wisp', 'hockey']);
/* client.ts rpGate's mode check */
export const rpModeOk = (def: MapDef, on: readonly string[] = NONE) => (MODES.has(def.mode ?? 'ctf') || on.includes(def.mode ?? 'ctf')) && (def.mode !== 'mini' || MINIS.has(def.mini ?? '') || on.includes(`mini:${def.mini ?? ''}`));
const NONE: readonly string[] = [];

/* a ball's mode answers for the step on tick `tick` as stepAll's loop asks them (its place before the input for coast),
   as pred_keys' bits; its top speed share and aim sent to the predictor where they changed. `mine`: your own ball (its
   abilities fire, with `aim`: stepAll's abFire and mods.aim) */
export function rpModeBits(mode: ClientMode | null, rp: RsPred | null, id: number, body: Body, tick: number, mine: boolean, aim: number): number {
  /* (rp null: the bits alone, nothing sent; the late module's log that asked so went with the TypeScript predictor,
     pred-out) */
  rp?.aim(id, aim);
  if (!mode) return mine ? PRED_FIRE : 0;
  rp?.scale(id, mode.speedScale?.(id, tick));
  let bits = mine ? PRED_FIRE : 0;
  if (mode.hold?.(id, tick)) bits |= PRED_HOLD;
  if (mode.coast) {
    const p = body.getPosition();
    if (mode.coast(id, p.x, p.y, tick)) bits |= PRED_COAST;
  }
  if (mode.driveOn?.(id, tick)) bits |= PRED_DRIVE;
  return bits;
}

/* The abilities both ways (a custom game's rule, or the map's own: Knockout's Grapple, Heavy and Arrows): before each
   Rust step, each ball's AbState where the page changed it (a snapshot's block, applyAbBlock; a blast's snap, abKnock)
   and the world's arrows when its list changed (setArrows); after it, every ball's AbState as the step left it (Heavy's
   fixture refit where it came on or off, as abilityInput's fitBall) and the arrows when the step changed them (your
   shot, a hit, one gone). The page's own ball fires (PRED_FIRE) with its aim (the input's, as stepAll's mods.aim). */
const AB = 19, ARROW = 16;
interface AbExports {
  memory: WebAssembly.Memory;
  room_buf(n: number): number;
  room_out(): number;
  pred_ab(): void;
  pred_abs(): number;
  pred_arrows(): void;
  pred_arrows_out(): number;
}
export class PredAbilities {
  /* each ball's AbState as the predictor last had it (AB numbers), by id */
  private had = new Map<number, Float64Array>();
  private cur = new Float64Array(AB);
  private arrSent: readonly Arrow[] | null = null;
  private nSent = -1;
  private buf = new Float64Array(64);
  constructor(private x: AbExports) {}

  private send(n: number) {
    const at = this.x.room_buf(n * 8);
    new Uint8Array(this.x.memory.buffer, at, n * 8).set(new Uint8Array(this.buf.buffer, 0, n * 8));
  }
  private room(n: number) {
    if (this.buf.length < n) this.buf = new Float64Array(n * 2);
    return this.buf;
  }
  private read(n: number) {
    const b = this.room(n);
    new Uint8Array(b.buffer, 0, n * 8).set(new Uint8Array(this.x.memory.buffer, this.x.room_out(), n * 8));
    return b;
  }

  before(world: World, balls: Map<number, PredBall>) {
    const list = arrowsOf(world), n = arrowCount(world);
    if (list !== this.arrSent || n !== this.nSent) {
      const b = this.room(1 + list.length * ARROW);
      b[0] = n;
      let k = 1;
      for (const a of list) {
        b[k++] = a.n;
        b[k++] = a.id;
        b[k++] = a.team;
        b[k++] = a.x;
        b[k++] = a.y;
        b[k++] = a.vx;
        b[k++] = a.vy;
        b[k++] = a.g;
        b[k++] = a.at;
        b[k++] = a.end;
        b[k++] = a.ex;
        b[k++] = a.ey;
        b[k++] = a.l;
        b[k++] = a.k;
        b[k++] = a.hit ?? -1;
        b[k++] = a.v ?? 0;
      }
      this.send(k);
      this.x.pred_arrows();
      this.arrSent = list;
      this.nSent = n;
    }
    for (const [id, pb] of balls) {
      const c = abNums(id, powerOf(pb.body).ab, this.cur);
      let h = this.had.get(id);
      if (!h) this.had.set(id, (h = new Float64Array(AB).fill(NaN)));
      if (sameNums(c, h)) continue;
      h.set(c);
      this.room(AB).set(c);
      this.send(AB);
      this.x.pred_ab();
    }
  }

  after(world: World, balls: Map<number, PredBall>) {
    const cfg = abCfgOf(world);
    const n = this.x.pred_abs();
    const f = this.read(n);
    for (let o = 0; o + AB <= n; o += AB) {
      const id = f[o], pb = balls.get(id);
      if (!pb) continue;
      const h = this.had.get(id) ?? new Float64Array(AB);
      this.had.set(id, h);
      let same = true;
      for (let j = 0; j < AB; j++) if (!Object.is(h[j], f[o + j])) same = false;
      if (same) continue;
      for (let j = 0; j < AB; j++) h[j] = f[o + j];
      const pw = powerOf(pb.body), hv = !!pw.ab?.hv;
      pw.ab = abFrom(h, pw.ab);
      if (!!pw.ab?.hv !== hv) fitBall(pb.body, cfg?.phys);
    }
    const m = this.x.pred_arrows_out();
    if (m > 0) {
      const g = this.read(m), out: Arrow[] = [];
      for (let k = 1; k + ARROW <= m; k += ARROW) out.push({ n: g[k], id: g[k + 1], team: g[k + 2], x: g[k + 3], y: g[k + 4], vx: g[k + 5], vy: g[k + 6], g: g[k + 7], at: g[k + 8], end: g[k + 9], ex: g[k + 10], ey: g[k + 11], l: g[k + 12], k: g[k + 13], ...(g[k + 14] >= 0 ? { hit: g[k + 14], v: g[k + 15] } : {}) });
      predArrows(world, out, g[0]);
      this.arrSent = out;
      this.nSent = g[0];
    }
  }
}
/* an AbState as the predictor's numbers (predict_modes.rs AB) */
function abNums(id: number, s: AbState | undefined, o: Float64Array) {
  o.fill(0);
  o[0] = id;
  if (!s) return o;
  o[1] = 1;
  o[2] = s.k;
  if (s.hook) {
    o[3] = 1;
    o[4] = s.hook.x;
    o[5] = s.hook.y;
    o[6] = s.hook.len;
  }
  o[7] = s.hv ? 1 : 0;
  o[8] = s.th;
  o[9] = s.tw;
  o[10] = s.fuel;
  o[11] = s.thr;
  o[12] = s.chg;
  o[13] = s.cd;
  o[14] = s.dmg ?? -1;
  o[15] = s.heal ?? -1;
  o[16] = s.gm;
  o[17] = s.gl;
  o[18] = s.gf;
  return o;
}
const sameNums = (a: Float64Array, b: Float64Array) => {
  for (let j = 0; j < a.length; j++) if (!Object.is(a[j], b[j])) return false;
  return true;
};
/* the predictor's numbers into the ball's AbState (the one it has, kept) */
function abFrom(h: Float64Array, s: AbState | undefined): AbState | undefined {
  if (!h[1]) return undefined;
  const o = s ?? newAb();
  o.k = h[2];
  o.hook = h[3] ? (o.hook && o.hook.x === h[4] && o.hook.y === h[5] && o.hook.len === h[6] ? o.hook : { x: h[4], y: h[5], len: h[6], end: Number.MAX_SAFE_INTEGER }) : null;
  o.hv = h[7] === 1;
  o.th = h[8];
  o.tw = h[9];
  o.fuel = h[10];
  o.thr = h[11];
  o.chg = h[12];
  o.cd = h[13];
  if (h[14] >= 0) {
    o.dmg = h[14];
    o.heal = h[15];
  } else {
    delete o.dmg;
    delete o.heal;
  }
  o.gm = h[16];
  o.gl = h[17];
  o.gf = h[18];
  return o;
}
