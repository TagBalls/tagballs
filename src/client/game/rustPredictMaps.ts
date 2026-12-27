/* The Rust predictor's map kinds (W9m; server-rs predict_maps.rs, room-wasm pred_air*): ramps, kickers and terrain,
   Jump's hops and every flight are played by the room's own step (groundBefore, the hop, the flight after the step), so
   on such a map the page's world mirrors one more part of each ball: its height (air.ts Air: z, the climb, an arena's
   surface flag), whether its fixture is in the air's collision group, its drag and the Jump key as held. Whatever the
   page changes there (reconcile's setFlying and land from the snapshot's air, an arena's block and shellDamping) goes to
   the predictor before its next step, only where it differs from the predictor's last word; after each step the
   predictor's go back onto the page's bodies, with what the step did for your ball's sounds (client.ts onAir: a launch
   off a ramp, a landing and its fall, a hop). A module without these calls, or a map with no ground, does nothing here. */
import type { BodyLike as Body } from '../../shared/simData/bodyLike';
import { CAT_AIR, CAT_BALL, CAT_WALL, airOf, type Air } from '../../shared/air';
import { airborne, powerOf } from '../../shared/simData/ballState';
import { DT, PHYS } from '../../shared/constants';

interface PredMapsExports {
  memory: WebAssembly.Memory;
  room_out(): number;
  pred_air?(id: number, z: number, vz: number, sf: number, up: number, damping: number, jumpKey: number, aj: number): void;
  pred_air_rows?(): number;
  pred_air_row?(): number;
  pred_can?(id: number, can: number, aim: number, chg: number, cin: number, rest: number, from: number, cturn: number, ck0: number): void;
  pred_can_rows?(): number;
  pred_can_row?(): number;
  pred_can_aim?(n: number, aim: number): void;
}

/* an air row (predict_maps.rs AIR_ROW): id, z, vz, sf, up, damping, jump key, what (1 a launch, 2 a landing), the climb
   going into the flight, hopped, then (a module with 11) the air jumps its 3D engine flight has used */
const A_LAUNCH = 1, A_LAND = 2;
/* (`had`: z, vz, sf, up, damping, jump key, as last sent or read, then the air jumps used as last read) */
const HAD = 7;

/* a cannon row (predict_maps.rs CAN_ROW): id, can, aim, chg, cin, rest, from, cturn, ck0, then the cannon and charge
   after the inputs; `canHad` keeps the first eight as last sent or read, then those two */
const CAN_HAD = 10;

/* what a step did for a ball's sounds (client.ts onAir) */
interface AirSound { what: 'launch' | 'land' | null; was: boolean; fall: number; hop: boolean }

/* setFlying's filter without its drag (the drag is mirrored as it is) */
function setUp(body: Body, up: boolean) {
  for (let f = body.getFixtureList(); f; f = f.getNext()) f.setFilterData({ groupIndex: 0, categoryBits: up ? CAT_AIR : CAT_BALL, maskBits: up ? CAT_WALL | CAT_AIR : 0xffff });
}

export class PredMaps {
  readonly on: boolean;
  private row: number;
  private had = new Map<number, Float64Array>();
  private rows = new Float64Array(64);
  private u8 = new Uint8Array(0);
  /* each ball's sounds from the last step, by id */
  private sounds = new Map<number, AirSound>();
  /* j3aj: the air jumps each ball's flight has used as the last snapshot said (protocol.ts BallSnap.aj), for the next push */
  private told = new Map<number, number>();
  /* cannons (pieces.ts PieceState's cannon part) */
  private canOn: boolean;
  private canRow: number;
  private canHad = new Map<number, Float64Array>();
  /* cannon-keep: each cannon's kept aim as last told to the predictor */
  private aimHad = new Map<number, number>();

  constructor(private x: PredMapsExports) {
    this.row = x.pred_air_row?.() ?? 0;
    this.on = !!x.pred_air && this.row >= 10;
    this.canRow = x.pred_can_row?.() ?? 0;
    this.canOn = !!x.pred_can && this.canRow >= 11;
  }

  /* the snapshot's word on a ball's air jumps used (BallSnap.aj; undefined: an old server or no BF_AIR, the guess stays) */
  tell(id: number, aj: number | undefined) {
    if (aj === undefined) this.told.delete(id);
    else this.told.set(id, aj);
  }
  /* a ball's height as the page's world has it, where it changed since the predictor's last word */
  push(id: number, body: Body, before?: () => void) {
    if (this.canOn) this.pushCan(id, body, before);
    if (!this.on) return;
    const air = airOf(body);
    if (!air) return;
    let h = this.had.get(id);
    if (!h) {
      h = new Float64Array(HAD);
      /* (a new ball's drag: sent once whatever it is) */
      h[4] = NaN;
      this.had.set(id, h);
    }
    const z = air.z, vz = air.vz, sf = air.sf ?? 0, up = airborne(body) ? 1 : 0, d = body.getLinearDamping(), jk = powerOf(body).jumpKey ? 1 : 0;
    /* (the server's word once, at the step after its snapshot; -1: none) */
    const aj = this.told.get(id) ?? -1;
    this.told.delete(id);
    if (z !== h[0] || vz !== h[1] || sf !== h[2] || up !== h[3] || d !== h[4] || jk !== h[5] || (aj >= 0 && aj !== h[6])) {
      /* (the step's ball records go in first: rustPredict.ts step) */
      before?.();
      this.x.pred_air!(id, z, vz, sf, up, d, jk, aj);
      if (aj >= 0) h[6] = aj;
      h[0] = z;
      h[1] = vz;
      h[2] = sf;
      h[3] = up;
      h[4] = d;
      h[5] = jk;
    }
  }
  /* cannon-keep: each cannon's kept aim from a snapshot (a cannon not in its block on its first aim), told to the predictor
     where it changed since the last snapshot, so a ball it takes in starts there */
  aims(kept: ReadonlyMap<number, number>, cannons: readonly { n: number; aim0: number }[]) {
    if (!this.x.pred_can_aim) return;
    for (const c of cannons) {
      const a = kept.get(c.n) ?? c.aim0;
      if (this.aimHad.get(c.n) === a) continue;
      this.aimHad.set(c.n, a);
      this.x.pred_can_aim(c.n, a);
    }
  }
  remove(id: number) {
    this.had.delete(id);
    this.told.delete(id);
    this.canHad.delete(id);
  }
  /* a ball's cannon state, where the page changed it (syncPower, a pop) */
  private pushCan(id: number, body: Body, before?: () => void) {
    let h = this.canHad.get(id);
    if (!h) this.canHad.set(id, (h = new Float64Array(CAN_HAD)));
    const s = powerOf(body);
    if (s.can !== h[0] || s.aim !== h[1] || s.chg !== h[2] || s.cin !== h[3] || s.rest !== h[4] || s.from !== h[5] || s.cturn !== h[6] || s.ck0 !== h[7]) {
      /* (the step's ball records go in first: rustPredict.ts step) */
      before?.();
      this.x.pred_can!(id, s.can, s.aim, s.chg, s.cin, s.rest, s.from, s.cturn, s.ck0);
      h[0] = s.can;
      h[1] = s.aim;
      h[2] = s.chg;
      h[3] = s.cin;
      h[4] = s.rest;
      h[5] = s.from;
      h[6] = s.cturn;
      h[7] = s.ck0;
    }
  }
  /* after a step on a map with cannons: every ball's cannon state set to the predictor's (gravity off inside, as
     syncPower and the room set it) */
  private takeCan(balls: Map<number, { body: Body }>) {
    const n = this.x.pred_can_rows!();
    if (!n) return;
    if (this.u8.buffer !== this.x.memory.buffer) this.u8 = new Uint8Array(this.x.memory.buffer);
    if (this.rows.length < n) this.rows = new Float64Array(n * 2);
    const at = this.x.room_out(), r = this.rows, R = this.canRow;
    new Uint8Array(r.buffer, 0, n * 8).set(this.u8.subarray(at, at + n * 8));
    for (let o = 0; o + R <= n; o += R) {
      const id = r[o], body = balls.get(id)?.body, h = this.canHad.get(id);
      if (!body || !h) continue;
      const s = powerOf(body);
      s.can = r[o + 1];
      s.aim = r[o + 2];
      s.chg = r[o + 3];
      s.cin = r[o + 4];
      s.rest = r[o + 5];
      s.from = r[o + 6];
      s.cturn = r[o + 7];
      s.ck0 = r[o + 8];
      const gs = s.can ? 0 : 1;
      if (body.getGravityScale() !== gs) body.setGravityScale(gs);
      for (let j = 0; j < CAN_HAD; j++) h[j] = r[o + 1 + j];
    }
  }
  /* a ball's cannon and charge after the last step's inputs, before its world step (client.ts stepAll's canWas and
     chgWas for your cannon's sounds), or undefined */
  canWasOf(id: number) {
    return this.canHad.get(id)?.[8];
  }
  chgWasOf(id: number) {
    return this.canHad.get(id)?.[9];
  }

  /* after a step: every ball's height, collision group, drag and Jump key set to the predictor's, and its sounds noted */
  take(balls: Map<number, { body: Body }>) {
    this.sounds.clear();
    if (this.canOn) this.takeCan(balls);
    if (!this.on) return;
    const n = this.x.pred_air_rows!();
    if (!n) return;
    if (this.u8.buffer !== this.x.memory.buffer) this.u8 = new Uint8Array(this.x.memory.buffer);
    if (this.rows.length < n) this.rows = new Float64Array(n * 2);
    const at = this.x.room_out(), r = this.rows, R = this.row;
    new Uint8Array(r.buffer, 0, n * 8).set(this.u8.subarray(at, at + n * 8));
    for (let o = 0; o + R <= n; o += R) {
      const id = r[o], body = balls.get(id)?.body, h = this.had.get(id);
      if (!body || !h) continue;
      const air: Air | undefined = airOf(body);
      if (!air) continue;
      air.z = r[o + 1];
      air.vz = r[o + 2];
      if ((air.sf ?? 0) !== r[o + 3]) air.sf = r[o + 3];
      const up = r[o + 4] === 1;
      if (airborne(body) !== up) setUp(body, up);
      if (body.getLinearDamping() !== r[o + 5]) body.setLinearDamping(r[o + 5]);
      const pw = powerOf(body), jk = r[o + 6] === 1;
      if (!!pw.jumpKey !== jk) pw.jumpKey = jk;
      for (let j = 0; j < 6; j++) h[j] = r[o + 1 + j];
      if (R >= 11) h[6] = r[o + 10];
      const w = r[o + 7], hop = r[o + 9] === 1;
      if (w || hop) this.sounds.set(id, { what: w === A_LAUNCH ? 'launch' : w === A_LAND ? 'land' : null, was: true, fall: Math.max(0, -r[o + 8] + PHYS.airGravity * DT), hop });
    }
  }
  /* what the last step did for a ball's sounds, or undefined */
  sound(id: number): AirSound | undefined {
    return this.sounds.get(id);
  }
}

/* your ball's sounds from the last step (client.ts stepAll: a hop sounds like a ramp's launch; then stepAir's) */
export function rpAirSounds(maps: PredMaps, you: number, onAir: ((what: 'launch' | 'land', wasFlying: boolean, fall: number) => void) | null) {
  const s = maps.sound(you);
  if (!s || !onAir) return;
  if (s.hop) onAir('launch', false, 0);
  if (s.what) onAir(s.what, s.was, s.fall);
}
