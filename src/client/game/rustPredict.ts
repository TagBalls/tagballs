/* The page's prediction stepped by the Rust room's code (W7 of one engine; switch shared/rustSimLive.ts RUST_PREDICT,
   off). The room's module (room_rs.wasm, server/rsRoomSource.ts) carries a predictor (server-rs predict.rs, room-wasm
   pred_*): a world of its own made as the page's is, stepped by the room's own step_move (each ball's input, the
   world's step, the power ticks, the air) in place of client.ts stepAll's applyInput loop, stepWorld and stepAir.
   The page's world stays, as a mirror: after each Rust step every ball's body is set to what the predictor's world says
   (place, speed, enabled, the power ticks its input reads), so everything else in client.ts (its guesses of pops, grabs,
   caps, pads and bombs, the replay skip, the drawing) reads the same numbers as before. Whatever the page changes on a
   body (a snapshot's place in reconcile, a guess's pop or push) is sent to the predictor before its next step, only
   where it differs from the predictor's own last word, so both worlds get the same Box2D calls. The tag guesses read
   the balls each ball touches from the predictor (pred_touches) instead of the page's world, which no longer steps.
   Games it doesn't play yet (RsPred.open says why) follow the server for the map (client.ts applyNet, RP_FOLLOW).
   W8, the powers: each ball's BallPower goes to the predictor where the page changed it (syncPower from a snapshot, its
   Space turn) and comes back after each step (Dash's and Blink's charges and rest, Oil's, oily, Heavy's ticks and
   whether it is on, the action key, Grapple's hooks and the hook out), and the world's own: the mines (setMines), the
   Sitter blocks (setSitters) and the oil the server told of (addOil); the step's oil laid, blinks and mines gone off go
   back into the page's world for the code after the step (physics.ts predAfter). */
import type { BallBodyLike, BodyLike as Body, PageWorldLike as World } from '../../shared/simData/bodyLike';
import { fitBall } from '../../shared/simData/fit';
import { powerOf, type BallPower } from '../../shared/simData/ballState';
import { predAfter, predMines, predStepped, predTouchVel, touchMetOf, slingsOf, tethersOf, tiltSwitchOf, type Blinked, type MineState, type SlingDue, type Slick } from '../../shared/simData/worldLists';
import type { TiltNow } from '../../shared/tiltSwitch';
import { sittersOf, type SitterState } from '../../shared/simData/sitter';
import { PHYS } from '../../shared/constants';
import { CAT_PUCK } from '../../shared/simData/air';
import { PredState } from './rustPredictState';
import { PredMaps } from './rustPredictMaps';
import { PredGrav } from './rustPredictGrav';
import { PredLayers } from './rustPredictLayers';
import { PredSide } from './rustPredictSide';
import { PredProps } from './rustPredictProps';
import { PredBb } from './rustPredictBb';
import { abCfgOf } from '../../shared/simData/abilities';
import { PredAbilities } from './rustPredictModes';
import { instanceNow } from '../../server/wasmInstance';
import type { Phys } from '../../shared/rules';

/* a ball as client.ts keeps it (LocalBall's part read here) */
export interface PredBall {
  body: Body;
}

interface PredExports {
  memory: WebAssembly.Memory;
  room_buf(n: number): number;
  room_out(): number;
  pred_open(): number;
  pred_unfit(): number;
  pred_kinds?(): number;
  pred_close(): void;
  /* (handover-01, the Jump 3D build only: the room's jump3d rule in the predictor; the ball's row with its height) */
  pred_jump3d?(on: number): void;
  pred_all3d?(mode: number): void;
  pred_j3_row?(id: number): number;
  pred_ball(id: number, team: number): void;
  pred_remove(id: number): void;
  pred_mars(id: number, r: number, density: number, friction: number, restitution: number, damping: number, angularDamping: number): void;
  /* (pred-b13: a ball at rest put to sleep, predict_sleep.rs; a module before it has neither) */
  pred_sleep?(id: number, on: number): void;
  pred_asleep?(id: number): number;
  pred_big(id: number, r: number, density: number, friction: number, restitution: number, damping: number, angularDamping: number, cat: number): void;
  pred_set(id: number, on: number, x: number, y: number, a: number, vx: number, vy: number, w: number): void;
  pred_keys(id: number, keys: number, bits: number): void;
  pred_subs?(n: number, full: number): void;
  pred_sub_keys?(id: number, k: number, keys: number): void;
  pred_sub_set?(id: number, k: number, x: number, y: number, vx: number, vy: number): void;
  pred_sub_rows?(): number;
  pred_sub_out?(): number;
  pred_power(id: number, stun: number, slow: number, frozen: number): void;
  pred_pw(id: number, act: number, dash: number, dashCd: number, blink: number, oil: number, oily: number, lock: number, hvy: number, flags: number, scale: number, density: number, accel: number, bounce: number, grapple: number): void;
  pred_hook(id: number, on: number, x: number, y: number, len: number, end: number): void;
  /* (Rocket and Spin dash: a module from before them has none) */
  pred_pw_sr?(id: number, fuel: number, chg: number, bits: number): void;
  pred_mines(): void;
  pred_sitters(friction: number, restitution: number): void;
  pred_oil(x: number, y: number, until: number, by: number, tr: number, t: number): void;
  pred_tethers(): void;
  /* (Builder run, predict_props.rs: a module before it has none) */
  pred_build_event?(): void;
  pred_build_unstick?(): void;
  pred_build_pieces?(): number;
  pred_slings(): void;
  pred_tilt(on: number, x: number, y: number, a: number, from: number, to: number, px: number, py: number, pa: number, pto: number): void;
  pred_ext(): number;
  pred_bwalls(): number;
  pred_bwall_states(): void;
  pred_hazards(): number;
  pred_hazard_states(): void;
  pred_scale(id: number, s: number): void;
  pred_fit(id: number, r: number, dens: number): void;
  pred_aim(id: number, aim: number): void;
  pred_ab(): void;
  pred_abs(): number;
  pred_arrows(): void;
  pred_arrows_out(): number;
  pred_row(): number;
  pred_contacts(): number;
  pred_met?(a: number, b: number): number;
  pred_step(tick: number, phase: number): number;
  pred_in(n: number): number;
  pred_in_rec(): number;
  pred_apply(n: number): void;
  pred_sets?(n: number): void;
  pred_go(n: number): number;
  pred_go_step(): number;
  pred_rows(): number;
  pred_touches(): number;
}

/* a row: id, enabled, x, y, angle, vx, vy, w, stun, slow, frozen, then a ball touch begun in the step and the ball's vx,
   vy, w, x, y as it began, then its power: act, dash, dashCd, blink, oil, oily, lock, hvy, hvOn, action, grapple, a hook
   out and its x, y, len, end (predict.rs ROW, 33) */
const R_PW = 17, R_HOOK = 28, ROW_MIN = 33;
/* (`had` holds a row, then the power the page only sends: scale, density, accel, bounce, magnet, repel; then the
   body's setActive count, world.ts B3Body.flips, as last sent) */
const H_SCALE = 33, H_FLIPS = 39, H_BIG = 40, HAD = 41;
/* a ball's record in the step's input (room-wasm pred_go: IN_REC numbers) and what goes in */
const IN_TOGGLE = 1, IN_SET = 2, IN_POWER = 4, IN_PW = 8, IN_HOOK = 16;
/* (no oil laid, no blinks: one empty list, never added to) */
const NONE = Object.freeze([]) as unknown as never[];
/* pred_pw's flags */
const PW_HV_ON = 1, PW_ACTION = 2, PW_MAGNET = 4, PW_REPEL = 8;
/* the room's phases (room.rs PHASE_*) */
export const PRED_PHASE: Record<string, number> = { countdown: 0, playing: 1, overtime: 2, ended: 3, warmup: 4 };
/* bits for pred_keys: carries a flag, Juke Juice, and the ball's team from bit 8 */
export const PRED_CARRY = 1;
export const PRED_GRIP = 2;
/* BallPower.carrier (the last snapshot's flag: a blink can't take it past a gate) */
export const PRED_CARRIER = 4;
/* a contact's numbers in RsPred.contacts */
export const CONTACT = 14;
export const PRED_TEAM_SHIFT = 8;
/* (batch 6 merge) predict.rs Pred::kinds: the predictor set that opened each kind of game */
export const PRED_K_W9 = 1, PRED_K_M = 2, PRED_K_V = 4;
/* (tsoff-6b) props: contraptions and the ball pit (predict.rs K_P) */
export const PRED_K_P = 32;

const dec = new TextDecoder();
const enc = new TextEncoder();
/* what the module imports: the panic's message, and the C's wasi libc's stdio and entropy (never used by the predictor) */
function importsOf(mod: WebAssembly.Module, panic: (p: number, n: number) => void): WebAssembly.Imports {
  const out: Record<string, Record<string, (...a: number[]) => number | void>> = {};
  for (const i of WebAssembly.Module.imports(mod)) {
    if (i.kind !== 'function') continue;
    const m = (out[i.module] ??= {});
    m[i.name] = i.module === 'env' ? panic : i.module === 'wasi_snapshot_preview1' && i.name.startsWith('fd_') ? () => 8 : () => 52;
  }
  return out as WebAssembly.Imports;
}

/* the page's world lazy or not (b2/world.ts B3World.setLazy; a planck world has none) */
export function lazyWorld(world: World | null, on: boolean) {
  (world as unknown as { setLazy?: (on: boolean) => void } | null)?.setLazy?.(on);
}

export class RsPred {
  panic = '';
  private x: PredExports;
  private f64: Float64Array;
  private row: number;
  private inRec: number;
  /* (W9) the world's state beyond the balls (game/rustPredictState.ts) */
  private st!: PredState;
  /* the world's own state as last sent: the mines' list and the Sitter blocks' (each replaced whole when it changes) */
  private minesSent: readonly MineState[] | null = null;
  private sitSent: readonly SitterState[] | null = null;
  private tethSent: readonly number[] | null = null;
  private slingSent: readonly SlingDue[] | null = null;
  private tiltSent: TiltNow | null = null;
  private send = new Float64Array(64);
  /* (counts, for tests: steps taken) */
  steps = 0;
  /* each ball's last word from the predictor (or the last change sent to it): a ROW-long slice by ball id */
  private had = new Map<number, Float64Array>();
  /* the touch lists after the last step: each ball's [start, end) into `touch` */
  private touch = new Uint8Array(256);
  private touchAt = new Map<number, number>();
  private touchEnd = new Map<number, number>();
  private touchFresh = false;
  /* one point for the body setters (they copy it) */
  private pt = { x: 0, y: 0 };
  /* the touching balls' userData as client.ts's contact loops read it, one per id */
  private uds = new Map<number, { kind: 'ball'; id: number }>();

  /* (the map kinds: ground, ramps, hops, flights; game/rustPredictMaps.ts) */
  readonly maps: PredMaps;
  /* (W9v: gravity maps, game/rustPredictGrav.ts; floors and lanes, game/rustPredictLayers.ts) */
  readonly grav: PredGrav;
  readonly layers: PredLayers;
  /* (the side predictors' parts: Boost's meters; game/rustPredictSide.ts) */
  readonly side: PredSide;
  /* (tsoff-6d: Boostball's big ball's height; game/rustPredictBb.ts) */
  readonly bb: PredBb;
  /* (tsoff-6b: contraptions and the ball pit; game/rustPredictProps.ts) */
  readonly props: PredProps;
  private constructor(mod: WebAssembly.Module) {
    this.x = instanceNow(mod, importsOf(mod, (p, n) => void (this.panic = dec.decode(new Uint8Array(this.x.memory.buffer, p, n))))).exports as unknown as PredExports;
    this.maps = new PredMaps(this.x);
    this.grav = new PredGrav(this.x);
    this.layers = new PredLayers(this.x);
    this.side = new PredSide(this.x);
    this.bb = new PredBb(this.x);
    this.props = new PredProps(this.x);
    this.f64 = new Float64Array(this.x.memory.buffer);
    this.row = this.x.pred_row();
    this.inRec = this.x.pred_in_rec();
    if (this.row < ROW_MIN) throw new Error(`the module's predictor row is ${this.row} numbers`);
  }

  /* the predictor for this map and game (`base`: room_open's base, see client.ts predBase), or why it can't play it */
  /* (onespace: the room plays every ball in Rapier 3D locked flat, room info `onespace`; a module without the engine:
     'onespace', the page says the room needs the new engine) */
  static open(mod: WebAssembly.Module, map: unknown, base: Record<string, unknown>, onespace = false): RsPred | string {
    let p: RsPred, made: RsPred | undefined;
    try {
      p = made = new RsPred(mod);
      /* (the mode is the instance's own static: said on every open, so a pooled instance never keeps another room's) */
      if (p.x.pred_all3d) p.x.pred_all3d(onespace ? 2 : 0);
      else if (onespace) {
        p.close();
        return 'onespace';
      }
      const d = enc.encode(JSON.stringify({ map, base }));
      const at = p.x.room_buf(d.length);
      new Uint8Array(p.x.memory.buffer, at, d.length).set(d);
      if (p.x.pred_open() !== 0) return 'refused';
      const n = p.x.pred_unfit();
      const why = dec.decode(new Uint8Array(p.x.memory.buffer, p.x.room_out(), n));
      if (why) {
        p.x.pred_close();
        return why;
      }
      p.st = new PredState(p.x);
      const m = map as { gravity?: number; layers?: unknown[] };
      p.grav.use(!!m.gravity);
      p.layers.use(!!m.gravity || !!m.layers?.length);
    } catch (e) {
      /* (a panic at the open: its message, not the trap's "unreachable"; tsoff-6) */
      return `failed: ${made?.panic || (e as Error).message}`;
    }
    return p;
  }

  /* (handover-01) the jump3d rule on or off in the predictor; false: on asked of a build without the engine */
  jump3d(on: boolean): boolean {
    if (!this.x.pred_jump3d) return !on;
    this.x.pred_jump3d(on ? 1 : 0);
    return true;
  }
  /* (handover-01) ball `id`'s height after the last step (the engine's flight, signed: under 0 on an edge fall; pred_j3_row's 9th f64), or null */
  j3Height(id: number): number | null {
    const n = this.x.pred_j3_row?.(id) ?? 0;
    return n >= 72 ? new Float64Array(this.x.memory.buffer.slice(this.x.room_out(), this.x.room_out() + 72))[8] : null;
  }
  /* (batch 6 merge) the kinds of game the predictor sets opened here (predict.rs Pred::kinds: PRED_K_*) */
  kinds(): number {
    return this.x.pred_kinds?.() ?? 0;
  }
  subs(n: number, full: boolean): boolean {
    if (n <= 1) return true;
    if (!this.x.pred_subs || !this.x.pred_sub_keys) return false;
    this.x.pred_subs(n, full ? 1 : 0);
    return true;
  }
  /* ball `id`'s keys for the next step's sub-steps 1 to n - 1 (`keys[k]`; sub-step 0's are the step's own keys) */
  subKeys(id: number, keys: readonly number[]) {
    for (let k = 1; k < keys.length; k++) this.x.pred_sub_keys?.(id, k, keys[k]);
  }
  /* another ball where a between-ticks message had it after the next step's sub-step k (tickTrial.ts subSets); false
     when this module can't (the others then wait for the full snapshot) */
  subSet(id: number, k: number, x: number, y: number, vx: number, vy: number): boolean {
    if (!this.x.pred_sub_set) return false;
    this.x.pred_sub_set(id, k, x, y, vx, vy);
    return true;
  }
    close() {
    try {
      this.x.pred_close();
    } catch { /* dead after a panic */ }
  }

  /* a ball the page made (ensureBall: at 0, 0, disabled); also its team, any time */
  ball(id: number, team: number) {
    this.x.pred_ball(id, team);
    if (!this.had.has(id)) {
      /* (a new ball's power in the predictor: physics.ts newPower's) */
      const h = new Float64Array(HAD);
      h[0] = id;
      h[H_SCALE] = h[H_SCALE + 1] = h[H_SCALE + 2] = 1;
      this.had.set(id, h);
    }
  }
  /* (W9) a mars ball the page made (ensureBall: physics.ts createPuck at 0, 0 with PHYS's numbers, then disabled): a big
     ball with no keys or power, set and stepped as the page's world has it (predict_state.rs) */
  mars(id: number) {
    if (this.had.has(id)) return;
    this.x.pred_mars(id, PHYS.puckRadius, PHYS.puckDensity, PHYS.puckFriction, PHYS.puckRestitution, PHYS.puckDamping, PHYS.angularDamping);
    const h = new Float64Array(HAD);
    h[0] = id;
    h[H_BIG] = 1;
    this.had.set(id, h);
  }
  /* (pred-b13) a ball the snapshots show at rest (game/rustPredictSleep.ts): asleep in the predictor from its next
     step, once that step's records are in, until a body touches it or a set changes it; or awake now */
  sleep(id: number, on: boolean) {
    this.x.pred_sleep?.(id, on ? 1 : 0);
  }
  /* (room-wasm-9e) a mode's big ball the page made (ensureBall: createPuck at 0, 0 with the mode's options, then
     disabled): set and stepped as a mars ball (predict_egg.rs) */
  big(id: number, o: { density?: number; damping?: number; radius?: number; restitution?: number; cat?: number } | undefined) {
    if (this.had.has(id)) return;
    this.x.pred_big(id, o?.radius ?? PHYS.puckRadius, o?.density ?? PHYS.puckDensity, PHYS.puckFriction, o?.restitution ?? PHYS.puckRestitution, o?.damping ?? PHYS.puckDamping, PHYS.angularDamping, o?.cat ?? CAT_PUCK);
    this.bb.made(id);
    const h = new Float64Array(HAD);
    h[0] = id;
    h[H_BIG] = 1;
    this.had.set(id, h);
  }
  remove(id: number) {
    this.x.pred_remove(id);
    this.had.delete(id);
    this.maps.remove(id);
    this.grav.remove(id);
    this.layers.remove(id);
    this.side.remove(id);
    this.fitSent.delete(id);
    this.srSent.delete(id);
    this.bb.remove(id);
  }

  /* (a ball's power as the record reads it: a test's control changes it) */
  private powerFor(body: Body): BallPower {
    return powerOf(body);
  }
  /* what the page changed on a ball since the predictor's last word, into its record of the step's input at `r` (IN_*
     says which parts go in; the predictor applies them in this order, as W8's calls one by one), and its keys and bits */
  private rec(f: Float64Array, r: number, id: number, body: Body, h: Float64Array, keys: number, bits: number) {
    let m = 0;
    f[r] = id;
    f[r + 1] = keys;
    f[r + 2] = bits;
    const on = body.isActive() ? 1 : 0;
    const p = body.getPosition(), v = body.getLinearVelocity();
    const a = body.getAngle(), w = body.getAngularVelocity();
    /* (disabled and enabled again, or the other way, since the last step: the predictor's body too, so its touches
       end and begin again as the page's world's would: Box2D's disable drops them) */
    const flips = (body as unknown as { flips?: number }).flips ?? 0;
    if (flips - h[H_FLIPS] >= 2 && on === h[1]) {
      /* (the toggle alone: the place and speeds as the predictor has them, so its setters do nothing more) */
      m |= IN_TOGGLE;
      h[1] = 1 - on;
    }
    h[H_FLIPS] = flips;
    if (on !== h[1] || p.x !== h[2] || p.y !== h[3] || a !== h[4] || v.x !== h[5] || v.y !== h[6] || w !== h[7]) {
      m |= IN_SET;
      f[r + 4] = h[1] = on;
      f[r + 5] = h[2] = p.x;
      f[r + 6] = h[3] = p.y;
      f[r + 7] = h[4] = a;
      f[r + 8] = h[5] = v.x;
      f[r + 9] = h[6] = v.y;
      f[r + 10] = h[7] = w;
    }
    /* (a big ball: its body alone) */
    if (h[H_BIG]) return void (f[r + 3] = m);
    const pw = this.powerFor(body);
    const stun = pw.stun, slow = pw.slow, frozen = pw.frozen;
    if (stun !== h[8] || slow !== h[9] || frozen !== h[10]) {
      m |= IN_POWER;
      f[r + 11] = h[8] = stun;
      f[r + 12] = h[9] = slow;
      f[r + 13] = h[10] = frozen;
    }
    /* Rocket's gauge and Spin dash's charge, as the snapshot gave them, when changed (spinrocket.rs pw_sr) */
    const sr = pw.sr ?? 0;
    if (sr !== (this.srSent.get(id) ?? 0)) {
      this.srSent.set(id, sr);
      this.x.pred_pw_sr?.(id, sr & 255, (sr >> 8) & 255, (sr >> 16) & 255);
    }
    /* the ball's BallPower, where the page changed it */
    const hvy = pw.hvy ?? 0, hvOn = pw.hvOn ? 1 : 0, action = pw.action ? 1 : 0, grapple = pw.grapple ?? 0;
    const mag = pw.magnet ? 1 : 0, rep = pw.repel ? 1 : 0;
    const o = R_PW, q = H_SCALE;
    if (pw.act !== h[o] || pw.dash !== h[o + 1] || pw.dashCd !== h[o + 2] || pw.blink !== h[o + 3] || pw.oil !== h[o + 4] || pw.oily !== h[o + 5] || pw.lock !== h[o + 6] || hvy !== h[o + 7] || hvOn !== h[o + 8] || action !== h[o + 9] || grapple !== h[o + 10] ||
      pw.scale !== h[q] || pw.density !== h[q + 1] || pw.accel !== h[q + 2] || pw.bounce !== h[q + 3] || mag !== h[q + 4] || rep !== h[q + 5]) {
      m |= IN_PW;
      f[r + 14] = h[o] = pw.act;
      f[r + 15] = h[o + 1] = pw.dash;
      f[r + 16] = h[o + 2] = pw.dashCd;
      f[r + 17] = h[o + 3] = pw.blink;
      f[r + 18] = h[o + 4] = pw.oil;
      f[r + 19] = h[o + 5] = pw.oily;
      f[r + 20] = h[o + 6] = pw.lock;
      f[r + 21] = h[o + 7] = hvy;
      h[o + 8] = hvOn;
      h[o + 9] = action;
      f[r + 22] = (hvOn ? PW_HV_ON : 0) | (action ? PW_ACTION : 0) | (mag ? PW_MAGNET : 0) | (rep ? PW_REPEL : 0);
      f[r + 23] = h[q] = pw.scale;
      f[r + 24] = h[q + 1] = pw.density;
      f[r + 25] = h[q + 2] = pw.accel;
      f[r + 26] = h[q + 3] = pw.bounce;
      f[r + 27] = h[o + 10] = grapple;
      h[q + 4] = mag;
      h[q + 5] = rep;
    }
    const hk = pw.hook, k = R_HOOK;
    if (hk ? !h[k] || hk.x !== h[k + 1] || hk.y !== h[k + 2] || hk.len !== h[k + 3] || hk.end !== h[k + 4] : h[k]) {
      m |= IN_HOOK;
      f[r + 28] = h[k] = hk ? 1 : 0;
      f[r + 29] = h[k + 1] = hk?.x ?? 0;
      f[r + 30] = h[k + 2] = hk?.y ?? 0;
      f[r + 31] = h[k + 3] = hk?.len ?? 0;
      f[r + 32] = h[k + 4] = hk?.end ?? 0;
    }
    f[r + 3] = m;
  }
  /* f64s into the module's buffer (copied as bytes: the buffer needn't be 8-aligned) */
  private sendF64(n: number) {
    const at = this.x.room_buf(n * 8);
    new Uint8Array(this.x.memory.buffer, at, n * 8).set(new Uint8Array(this.send.buffer, 0, n * 8));
  }
  private room(n: number) {
    if (this.send.length < n) this.send = new Float64Array(n * 2);
    return this.send;
  }
  /* the world's mines and Sitter blocks, when the page's lists changed (setMines, setSitters make new ones) */
  private pushWorld(world: World) {
    this.st.push(world, this.applyBalls);
    const mines = predMines(world);
    if (mines !== this.minesSent) {
      this.applyBalls();
      const b = this.room(mines.length * 8);
      let k = 0;
      for (const m of mines) {
        b[k++] = m.n;
        b[k++] = m.team;
        b[k++] = m.x;
        b[k++] = m.y;
        b[k++] = m.arm;
        b[k++] = m.die;
        b[k++] = m.l ?? 0;
        b[k++] = m.fired ?? -1;
      }
      this.sendF64(k);
      this.x.pred_mines();
      this.minesSent = mines;
    }
    const sit = sittersOf(world);
    /* (a world with no blocks gives a new empty list each time) */
    if (sit !== this.sitSent && (sit.length || this.sitSent?.length)) {
      this.applyBalls();
      const b = this.room(sit.length * 4);
      let k = 0;
      for (const s of sit) {
        b[k++] = s.n;
        b[k++] = s.x;
        b[k++] = s.y;
        b[k++] = s.die;
      }
      this.sendF64(k);
      this.x.pred_sitters(PHYS.wallFriction, PHYS.wallRestitution);
      this.sitSent = sit;
    }
    /* tethers, team slings and the floor's tilt as the game state has them (reconcile's setTethers, setSlings,
       setTiltSwitch) */
    const teth = tethersOf(world);
    if (teth !== this.tethSent && (teth.length || this.tethSent?.length)) {
      this.applyBalls();
      const at = this.x.room_buf(teth.length);
      const u = new Uint8Array(this.x.memory.buffer, at, teth.length);
      for (let k = 0; k < teth.length; k++) u[k] = teth[k];
      this.x.pred_tethers();
      this.tethSent = teth;
    }
    const sl = slingsOf(world);
    if (sl !== this.slingSent) {
      this.applyBalls();
      const b = this.room(sl.length * 4);
      let k = 0;
      for (const s of sl) {
        b[k++] = s.id;
        b[k++] = s.at;
        b[k++] = s.nx;
        b[k++] = s.ny;
      }
      this.sendF64(k);
      this.x.pred_slings();
      this.slingSent = sl;
    }
    const tl = tiltSwitchOf(world);
    if (tl !== this.tiltSent) {
      this.applyBalls();
      this.x.pred_tilt(tl ? 1 : 0, tl?.x ?? 0, tl?.y ?? 0, tl?.a ?? 0, tl?.from ?? 0, tl?.to ?? 0, tl?.px ?? 0, tl?.py ?? 0, tl?.pa ?? 0, tl?.pto ?? 0);
      this.tiltSent = tl;
    }
  }
  /* a ball's aim for the abilities (game/rustPredictModes.ts), sent where it changed */
  private aimSent = new Map<number, number>();
  aim(id: number, a: number) {
    if ((this.aimSent.get(id) ?? 0) === a) return;
    this.x.pred_aim(id, a);
    this.aimSent.set(id, a);
  }
  /* the abilities both ways, while the game has them (game/rustPredictModes.ts) */
  private abs: PredAbilities | null = null;
  /* a ball's top speed share as the page's mode gives it (game/rustPredictModes.ts; undefined: none), sent where it changed */
  private scaleSent = new Map<number, number>();
  scale(id: number, s: number | undefined) {
    const v = s ?? NaN;
    if (Object.is(this.scaleSent.get(id) ?? NaN, v)) return;
    this.x.pred_scale(id, v);
    this.scaleSent.set(id, v);
  }
  /* (tsoff-6d) a ball the page's mode fitted (ClientMode.syncBody: Dungeon's and Boss fight's foes, shared fitFoe): its
     fixture's radius and density, sent where they changed; the predictor makes its ball's fixture that with the ball's
     next record (server-rs predict_foes.rs) */
  private fitSent = new Map<number, number>();
  /* (Rocket and Spin dash: the packed row last given to the predictor, by ball) */
  private srSent = new Map<number, number>();
  fit(id: number, body: Body) {
    const f = body.getFixtureList();
    if (!f) return;
    const r = f.getShape().getRadius(), dens = f.getDensity(), was = this.fitSent.get(id);
    if (was === r * 4096 + dens) return;
    this.x.pred_fit(id, r, dens);
    this.fitSent.set(id, r * 4096 + dens);
  }
  /* Builder run (game/minis/builder.ts): a build event the page heard (the predictor makes, welds and removes the
     pieces as the room did), the balls passing through pieces now, and the pieces as its world has them (slot, kind,
     static, x, y, angle, each), null with a module from before it */
  buildEvent(ev: object) {
    if (!this.x.pred_build_event) return;
    const d = enc.encode(JSON.stringify(ev));
    const at = this.x.room_buf(d.length);
    new Uint8Array(this.x.memory.buffer, at, d.length).set(d);
    this.x.pred_build_event();
  }
  buildUnstick(ids: readonly number[]) {
    if (!this.x.pred_build_unstick) return;
    const at = this.x.room_buf(ids.length);
    new Uint8Array(this.x.memory.buffer, at, ids.length).set(ids);
    this.x.pred_build_unstick();
  }
  buildPieces(): Float64Array | null {
    if (!this.x.pred_build_pieces) return null;
    const n = this.x.pred_build_pieces();
    const out = new Float64Array(n);
    if (n) new Uint8Array(out.buffer).set(new Uint8Array(this.x.memory.buffer, this.x.room_out(), n * 8));
    return out;
  }
  /* oil the server told of (client.ts's 'oil' event, physics.ts addOil on the page's world) */
  oil(x: number, y: number, until: number, by: number, tr: boolean, t: number) {
    this.x.pred_oil(x, y, until, by, tr ? 1 : 0, t);
  }
  /* what else the step did, into the page's world (predAfter): the oil laid, the blinks, the mines gone off (the numbers
     after the rows, from `k`) */
  private takeExt(world: World, tick: number, e: Float64Array, k: number) {
    let laid: Slick[] = NONE;
    for (let c = e[k++]; c > 0; c--, k += 6) (laid === NONE ? (laid = []) : laid).push([e[k], e[k + 1], e[k + 2], e[k + 3], e[k + 4], e[k + 5]]);
    let blinked: Blinked[] = NONE;
    for (let c = e[k++]; c > 0; c--, k += 5) (blinked === NONE ? (blinked = []) : blinked).push({ id: e[k], x0: e[k + 1], y0: e[k + 2], x1: e[k + 3], y1: e[k + 4] });
    const fired = e[k++];
    if (fired > 0) {
      const mines = predMines(world);
      for (let c = 0; c < fired; c++) {
        const m = mines.find((x) => x.n === e[k + c]);
        if (m) m.fired = tick;
      }
    }
    predAfter(world, tick, laid, blinked);
  }

  /* the step's input in the module (pred_in: aligned f64s), `inCap` numbers long */
  private inAt = 0;
  private inCap = 0;
  /* (this step's balls: how many records, and whether they went in already: pred_apply before the world's state) */
  private inN = 0;
  private applied = false;
  /* (sets: the records go in with no keys and no step to follow) */
  private setsOnly = false;
  private applyBalls = () => {
    if (this.applied) return;
    if (this.setsOnly) this.x.pred_sets!(this.inN);
    else this.x.pred_apply(this.inN);
    this.applied = true;
  };
  private view() {
    if (this.f64.buffer !== this.x.memory.buffer) this.f64 = new Float64Array(this.x.memory.buffer);
    return this.f64;
  }
  /* one tick: each ball's keys and bits and what the page changed into the step's input, the world's state where it
     changed, the room's step_move in one call (pred_go), then every body set to the predictor's world (client.ts
     stepAll's input loop, stepWorld and stepAir in one). The page's world is lazy meanwhile (B3World.setLazy): the bodies
     are set in their JavaScript copies only. */
  step(world: World | null, tick: number, phase: number, balls: Map<number, PredBall>, keysOf: (id: number) => number, bitsOf: (id: number) => number, phys: Phys = PHYS) {
    this.inStep = true;
    const k = this.fill(world, tick, phase, balls, keysOf, bitsOf);
    if (world && abCfgOf(world)) {
      /* (W9g's abilities: after the balls' records, as W8's per-ball calls came before them; a Heavy refit makes new
         shapes) */
      this.applyBalls();
      (this.abs ??= new PredAbilities(this.x)).before(world, balls);
    }
    const n = this.applied ? this.x.pred_go_step() : this.x.pred_go(k);
    this.steps++;
    this.took(world, tick, balls, n, phys);
    this.inStep = false;
    /* (the set path: the step's own sets on the page's world are no page's sets; a new round) */
    (world as unknown as { setRound?: () => void } | null)?.setRound?.();
  }
  /* The set path (tsoff-6c; b2/world.ts B3World.setHook): what the page has set on its world so far, into the
     predictor's now, with no step: the page is about to set a body a second time before the next step, and its own
     world would have had both states, one after the other. The same records and the same order as a step's (the balls,
     their air, powers and layers, the world's lists, the props); no keys, no abilities' turn. `sent`: how many times
     (tests). A module without pred_sets: nothing (as before). */
  setsSent = 0;
  private inStep = false;
  sets(world: World | null, balls: Map<number, PredBall>) {
    if (this.inStep || !this.x.pred_sets || this.panic) return;
    this.setsOnly = true;
    try {
      const k = this.fill(world, 0, 0, balls, null, null);
      if (!this.applied) this.x.pred_sets(k);
    } finally {
      this.setsOnly = false;
    }
    this.setsSent++;
  }
  /* a step's input: each ball's record, then the world's state where the page changed it; how many records */
  private fill(world: World | null, tick: number, phase: number, balls: Map<number, PredBall>, keysOf: ((id: number) => number) | null, bitsOf: ((id: number) => number) | null): number {
    const need = 2 + balls.size * this.inRec;
    if (need > this.inCap) {
      this.inAt = this.x.pred_in(need) >> 3;
      this.inCap = need;
    }
    let f = this.view();
    const base = this.inAt;
    f[base] = tick;
    f[base + 1] = phase;
    let r = base + 2, k = 0;
    for (const id of balls.keys()) {
      const b = balls.get(id)!;
      const h = this.had.get(id);
      if (!h) continue;
      if (h[H_BIG] || !keysOf || !bitsOf) this.rec(f, r, id, b.body, h, 0, 0);
      else {
        const keys = keysOf(id) >>> 0, bits = bitsOf(id);
        /* (bitsOf may call the module (the mode's pred_scale): a fresh view if its memory grew) */
        if (f.buffer !== this.x.memory.buffer) f = this.view();
        this.rec(f, r, id, b.body, h, keys, bits);
      }
      r += this.inRec;
      k++;
    }
    this.inN = k;
    this.applied = false;
    /* (W9m, W9v: each ball's height, cannon state, gravity powers and layer where the page changed them, after the balls'
       records as W8's pred_air, pred_can, pred_grav and pred_layer came after the ball's set and power: a power's refit
       makes new shapes, which take the air's filter after it) */
    for (const id of balls.keys()) {
      const b = balls.get(id)!;
      const h = this.had.get(id);
      if (!h || h[H_BIG]) continue;
      this.maps.push(id, b.body, this.applyBalls);
      this.grav.push(id, b.body, this.applyBalls);
      this.layers.push(id, b.body, this.applyBalls);
      this.side.push(id, b.body, this.applyBalls);
    }
    this.bb.push(balls, this.applyBalls);
    if (world) this.pushWorld(world);
    /* (tsoff-6b: the props the page changed, a snapshot's block or a blast's push, after the balls' records) */
    if (world) this.props.push(world, this.applyBalls, balls);
    return k;
  }
  /* after pred_go: every body set to the predictor's world, and what else the step did */
  private took(world: World | null, tick: number, balls: Map<number, PredBall>, n: number, phys: Phys) {
    const f = this.view(), base = this.inAt;
    /* (the rows' place: pred_go leaves it in the input's first number) */
    const at = f[base] / 8, ROW = this.row;
    /* (the page's world counts the step as its own: physics.ts stepsOf) */
    if (world) predStepped(world);
    for (let k = 0; k < n; k++) {
      const o = at + k * ROW, id = f[o];
      const b = balls.get(id), h = this.had.get(id);
      if (!b || !h) continue;
      const body = b.body, on = f[o + 1];
      if (on !== h[1]) {
        body.setActive(on === 1);
        h[H_FLIPS] = (body as unknown as { flips?: number }).flips ?? 0;
      }
      const pt = this.pt;
      pt.x = f[o + 2];
      pt.y = f[o + 3];
      body.setTransform(pt, f[o + 4]);
      pt.x = f[o + 5];
      pt.y = f[o + 6];
      body.setLinearVelocity(pt);
      body.setAngularVelocity(f[o + 7]);
      if (h[H_BIG]) {
        for (let j = 1; j < 8; j++) h[j] = f[o + j];
        continue;
      }
      const pw = powerOf(body);
      pw.stun = f[o + 8];
      pw.slow = f[o + 9];
      pw.frozen = f[o + 10];
      if (f[o + 11] && world) predTouchVel(world, body, f[o + 12], f[o + 13], f[o + 14], f[o + 15], f[o + 16]);
      for (let j = 1; j < 11; j++) h[j] = f[o + j];
      /* its power as the step left it */
      const p = R_PW;
      pw.act = f[o + p];
      pw.dash = f[o + p + 1];
      pw.dashCd = f[o + p + 2];
      pw.blink = f[o + p + 3];
      pw.oil = f[o + p + 4];
      pw.oily = f[o + p + 5];
      pw.lock = f[o + p + 6];
      pw.hvy = f[o + p + 7];
      const hvWas = !!pw.hvOn;
      pw.hvOn = f[o + p + 8] === 1;
      pw.action = f[o + p + 9] === 1;
      pw.grapple = f[o + p + 10];
      const k2 = o + R_HOOK, hk = pw.hook;
      if (!f[k2]) pw.hook = null;
      else if (!hk || hk.x !== f[k2 + 1] || hk.y !== f[k2 + 2] || hk.len !== f[k2 + 3] || hk.end !== f[k2 + 4]) pw.hook = { x: f[k2 + 1], y: f[k2 + 2], len: f[k2 + 3], end: f[k2 + 4] };
      for (let j = R_PW; j < ROW_MIN; j++) h[j] = f[o + j];
      /* (Heavy on or off: the page's fixture made to match, as applyInput's fitBall, so its mass and radius read right) */
      if (pw.hvOn !== hvWas) fitBall(body, phys);
    }
    /* (tag-met: the pair's meeting as the predictor's room keeps it, read when a tag is guessed: met) */
    if (world && !touchMetOf.has(world)) touchMetOf.set(world, (a, b) => this.met(a, b));
    this.maps.take(balls);
    this.layers.take(balls);
    this.side.take(balls);
    this.bb.take(balls);
    if (world) this.props.take(tick, balls);
    if (world && this.abs && abCfgOf(world)) this.abs.after(world, balls);
    /* (the takes' and abs.after's calls may grow the module's memory: a fresh view for the numbers after the rows) */
    if (world) this.takeExt(world, tick, this.view(), at + n * ROW);
    this.touchFresh = false;
  }

  /* tag-met: two balls' notes as the touch between them began last, while they have not come apart (predict.rs met,
     pred_met), as the page's touch notes; none from a module before it or for balls with no meeting */
  met(a: BallBodyLike, b: BallBodyLike) {
    const ia = (a.getUserData() as { id?: number } | null)?.id, ib = (b.getUserData() as { id?: number } | null)?.id;
    if (ia === undefined || ib === undefined || !this.x.pred_met) return undefined;
    const n = this.x.pred_met(ia, ib);
    if (n !== 10) return undefined;
    const v = new Float64Array(this.x.memory.buffer.slice(this.x.room_out(), this.x.room_out() + 80));
    const note = (o: number) => ({ n: 0, x: v[o], y: v[o + 1], w: v[o + 2], px: v[o + 3], py: v[o + 4] });
    return [note(0), note(5)] as [ReturnType<typeof note>, ReturnType<typeof note>];
  }
  /* the world's touching contacts with a ball in them after the last step, newest first (client.ts clanks): CONTACT
     numbers each (predict.rs contacts: each side's kind, 0 a ball, 1 a wall or Sitter block, 2 anything else, and its
     ball id; the normal from the first to the second; the point count and the first point; where a side that is neither
     ball nor wall is and its speed, 1 when a metal prop is in it), and how many numbers */
  contacts(): { list: Float64Array; n: number } {
    const n = this.x.pred_contacts();
    if (this.u8.buffer !== this.x.memory.buffer) this.u8 = new Uint8Array(this.x.memory.buffer);
    if (this.cts.length < n) this.cts = new Float64Array(n * 2);
    const at = this.x.room_out();
    new Uint8Array(this.cts.buffer, 0, n * 8).set(this.u8.subarray(at, at + n * 8));
    this.ctOut.list = this.cts;
    this.ctOut.n = n;
    return this.ctOut;
  }
  private cts = new Float64Array(64);
  private ctOut = { list: this.cts, n: 0 };

  /* the balls a ball touches after the last step, newest touch first, as userData objects (client.ts's tag guesses'
     loops), into `out` */
  touching(id: number, out: { kind: 'ball'; id: number }[]) {
    out.length = 0;
    if (!this.touchFresh) this.readTouches();
    const s = this.touchAt.get(id), e = this.touchEnd.get(id);
    if (s === undefined || e === undefined) return out;
    for (let k = s; k < e; k++) {
      const oid = this.touch[k];
      let ud = this.uds.get(oid);
      if (!ud) this.uds.set(oid, (ud = { kind: 'ball', id: oid }));
      out.push(ud);
    }
    return out;
  }
  private u8 = new Uint8Array(0);
  private readTouches() {
    const n = this.x.pred_touches();
    if (this.touch.length < n) this.touch = new Uint8Array(n * 2);
    if (this.u8.buffer !== this.x.memory.buffer) this.u8 = new Uint8Array(this.x.memory.buffer);
    /* (copied a byte at a time: no view made per step) */
    const at = this.x.room_out();
    for (let k = 0; k < n; k++) this.touch[k] = this.u8[at + k];
    this.touchAt.clear();
    this.touchEnd.clear();
    for (let o = 0; o + 1 < n; ) {
      const id = this.touch[o], c = this.touch[o + 1];
      this.touchAt.set(id, o + 2);
      this.touchEnd.set(id, o + 2 + c);
      o += 2 + c;
    }
    this.touchFresh = true;
  }
}
