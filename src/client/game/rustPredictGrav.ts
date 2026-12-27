/* The Rust predictor on gravity maps (W9v; server-rs predict_grav.rs, room-wasm pred_grav*, pred_jump*): the room's own
   input plays the jumps there (the ground jump and its landings, the air jump, wall jumps and their jumps back, Nimble
   and Box movement, gravity zones and flips, swimming, the gravity powerups), so on such a map the page's world mirrors:
   - each ball's gravity powers (BallPower gp, jet, pounding: syncPower's from the snapshot), sent where the page
     changed them, read back after each step;
   - your own JumpState (client.ts this.jump, put back from jumpHist at each reconcile): sent where it differs from the
     predictor's last word, read back after each step, so jumpHist, the jump marker and the snapshot's gp word read it
     as before;
   - the first replayed step's footing (applyInput's groundHint, from the page's groundHist);
   - after each step every ball's footing both ways up and the side of a wall it touches (the page's world has no
     contacts while Rust predicts: groundHist and the rolling sound, client.ts touchingNow, read these), and the gravity
     powerups' moments (physics.ts gpDone).
   Other balls step with no JumpState, as in the TypeScript predictor (RP_OTHERS_JUMP false; room-wasm/README.md W9v has
   the measurement that chose it). A module without these calls, or a top-down map, does nothing here. */
import type { BodyLike as Body, PageWorldLike as World } from '../../shared/simData/bodyLike';
import type { ParsedMap } from '../../shared/map';
import { isBigBall } from '../../shared/constants';
import { floorOfBody, powerOf, radiusOf, type GpFx } from '../../shared/simData/ballState';
import { predGp } from '../../shared/simData/worldLists';
import type { JumpState } from '../../shared/simData/physics';
import { onObjRail, piecesOf } from '../../shared/simData/pieces';

const othersJump = (): number => Number((globalThis as { __TB_RP_OTHERS_JUMP?: boolean | number }).__TB_RP_OTHERS_JUMP ?? false);

interface PredGravExports {
  memory: WebAssembly.Memory;
  room_buf(n: number): number;
  room_out(): number;
  pred_grav?(id: number, gp: number, jet: number, pounding: number): void;
  pred_jump?(id: number): void;
  pred_ground_hint?(id: number, on: number, down: number, up: number, side: number): void;
  pred_grav_mode?(othersJump: number): void;
  pred_jump_rewind?(tick: number): void;
  pred_grav_rows?(): number;
  pred_grav_row?(): number;
  pred_grav_fx?(): number;
}

/* a gravity row (predict_grav.rs GRAV_ROW): id, gp, jet, pounding, on something that isn't a ball with gravity down and
   up, a wall's side, the balls it stands on down and up (a bit each, by the rows' order), then the JumpState's numbers
   (26 with grav-jumps' `an`; a module before it has 25, and `nj` is what this one has) */
const G_JUMP = 9, JUMP = 26, ROW_MIN = G_JUMP + 25, HAD = 8;
const FX: GpFx['k'][] = ['air', 'wall', 'jet', 'pound'];
const NO_FOOT: [boolean, boolean, number] = [false, false, 0];

export class PredGrav {
  /* (the module has the calls) */
  readonly can: boolean;
  /* (and this map is a gravity map: RsPred.open) */
  on = false;
  private row: number;
  private nj: number;
  /* each ball's gp, jet, pounding as last sent or read, then its footing after the last step (down, up, side) */
  private had = new Map<number, Float64Array>();
  /* (the last step's rows' ball ids in order, and the balls: a ball stood on counts while its body is still in) */
  private order: number[] = [];
  private balls: Map<number, { body: Body }> | null = null;
  private rows = new Float64Array(64);
  private u8 = new Uint8Array(0);
  /* your JumpState as last sent or read, whose it is, and whether a hint is set in the predictor */
  private jumpHad = new Float64Array(JUMP).fill(NaN);
  private jumpOf = -1;
  private hinted = false;
  private send = new Float64Array(JUMP);

  constructor(private x: PredGravExports) {
    this.row = x.pred_grav_row?.() ?? 0;
    this.nj = Math.min(JUMP, this.row - G_JUMP);
    this.can = !!x.pred_grav && !!x.pred_jump && this.row >= ROW_MIN;
  }
  use(gravity: boolean) {
    this.on = this.can && gravity;
    if (this.on) this.x.pred_grav_mode!(othersJump());
  }

  /* a ball's gravity powers as the page's world has them, where they changed since the predictor's last word */
  push(id: number, body: Body, before?: () => void) {
    if (!this.on) return;
    let h = this.had.get(id);
    if (!h) this.had.set(id, (h = new Float64Array(HAD)));
    const pw = powerOf(body), gp = pw.gp ?? 0, jet = pw.jet ?? 0, pd = pw.pounding ?? 0;
    if (gp !== h[0] || jet !== h[1] || pd !== h[2]) {
      /* (the step's ball records go in first: rustPredict.ts step) */
      before?.();
      this.x.pred_grav!(id, gp, jet, pd);
      h[0] = gp;
      h[1] = jet;
      h[2] = pd;
    }
  }
  remove(id: number) {
    this.had.delete(id);
  }
  /* before a step: your JumpState where it differs from the predictor's last word, and this step's footing (applyInput's
     groundHint: the first step after a reconcile, from what the page saw after the step before), or none */
  own(you: number, j: JumpState, hint: readonly [boolean, boolean, number?] | undefined) {
    if (!this.on) return;
    const s = this.send, h = this.jumpHad;
    s[0] = j.cooldown;
    s[1] = j.air ? 1 : 0;
    s[2] = j.up ? 1 : 0;
    s[3] = j.rising ? 1 : 0;
    s[4] = j.gripping ? 1 : 0;
    s[5] = j.coyote ?? 0;
    s[6] = j.buf ?? 0;
    s[7] = j.tri ?? 0;
    s[8] = j.dn ? 1 : 0;
    s[9] = j.ws ?? 0;
    s[10] = j.wt ?? 0;
    s[11] = j.bw ?? 0;
    s[12] = j.bt ?? 0;
    s[13] = j.bl ?? 0;
    s[14] = j.rw ?? 0;
    s[15] = j.rt ?? 0;
    s[16] = j.rl ?? 0;
    s[17] = j.rd ?? 0;
    s[18] = j.rk ?? 0;
    s[19] = j.rs ?? 0;
    s[20] = j.coy ?? 0;
    s[21] = j.jb ?? 0;
    s[22] = j.lw ?? 0;
    s[23] = j.af ?? 0;
    s[24] = j.gn ? 1 : 0;
    s[25] = j.an ?? 0;
    const nj = this.nj;
    let diff = you !== this.jumpOf;
    for (let k = 0; k < nj && !diff; k++) if (s[k] !== h[k]) diff = true;
    if (diff) {
      const at = this.x.room_buf(nj * 8);
      new Uint8Array(this.x.memory.buffer, at, nj * 8).set(new Uint8Array(s.buffer, 0, nj * 8));
      this.x.pred_jump!(you);
      h.set(s);
      this.jumpOf = you;
    }
    if (hint || this.hinted) this.x.pred_ground_hint?.(you, hint ? 1 : 0, hint?.[0] ? 1 : 0, hint?.[1] ? 1 : 0, hint?.[2] ?? 0);
    this.hinted = !!hint;
  }
  /* a reconcile at the server's tick `tick` (RP_OTHERS_JUMP: the other balls' jump states as they were after it) */
  rewind(tick: number) {
    if (this.on && othersJump()) this.x.pred_jump_rewind?.(tick);
  }

  /* after a step: every ball's gravity powers and footing, your JumpState back into `j`, the step's gravity moments
     into the page's world (gpDone) */
  take(balls: Map<number, { body: Body }>, world: World | null, you: number, j: JumpState | null) {
    if (!this.on) return;
    const n = this.x.pred_grav_rows!();
    if (this.u8.buffer !== this.x.memory.buffer) this.u8 = new Uint8Array(this.x.memory.buffer);
    if (this.rows.length < n) this.rows = new Float64Array(n * 2);
    const r = this.rows, R = this.row;
    new Uint8Array(r.buffer, 0, n * 8).set(this.u8.subarray(this.x.room_out(), this.x.room_out() + n * 8));
    this.balls = balls;
    this.order.length = 0;
    for (let o = 0; o + R <= n; o += R) {
      const id = r[o], body = balls.get(id)?.body;
      let h = this.had.get(id);
      this.order.push(id);
      if (!body) continue;
      /* (tsoff-6: a mars ball's or a mode's big ball's row, after the players': its footing alone, for touching(); it has
         no power here, and none is made for it) */
      if (isBigBall(id)) {
        if (!h) this.had.set(id, (h = new Float64Array(HAD)));
        for (let k = 0; k < HAD; k++) h[k] = r[o + 1 + k];
        continue;
      }
      if (!h) continue;
      const pw = powerOf(body);
      if ((pw.gp ?? 0) !== r[o + 1]) pw.gp = r[o + 1];
      if ((pw.jet ?? 0) !== r[o + 2]) pw.jet = r[o + 2];
      if ((pw.pounding ?? 0) !== r[o + 3]) pw.pounding = r[o + 3];
      for (let k = 0; k < HAD; k++) h[k] = r[o + 1 + k];
      if (id === you && j && id === this.jumpOf) {
        const q = o + G_JUMP;
        j.cooldown = r[q];
        j.air = r[q + 1] === 1;
        j.up = r[q + 2] === 1;
        j.rising = r[q + 3] === 1;
        j.gripping = r[q + 4] === 1;
        j.coyote = r[q + 5];
        j.buf = r[q + 6];
        j.tri = r[q + 7];
        j.dn = r[q + 8] === 1;
        j.ws = r[q + 9];
        j.wt = r[q + 10];
        j.bw = r[q + 11];
        j.bt = r[q + 12];
        j.bl = r[q + 13];
        j.rw = r[q + 14];
        j.rt = r[q + 15];
        j.rl = r[q + 16];
        j.rd = r[q + 17];
        j.rk = r[q + 18];
        j.rs = r[q + 19];
        j.coy = r[q + 20];
        j.jb = r[q + 21];
        j.lw = r[q + 22];
        j.af = r[q + 23];
        j.gn = r[q + 24] !== 0;
        if (this.nj > 25) j.an = r[q + 25];
        for (let k = 0; k < this.nj; k++) this.jumpHad[k] = r[q + k];
      }
    }
    if (!world) return;
    const m = this.x.pred_grav_fx?.() ?? 0;
    let fx: GpFx[] = NO_FX;
    if (m) {
      if (this.u8.buffer !== this.x.memory.buffer) this.u8 = new Uint8Array(this.x.memory.buffer);
      const f = new Float64Array(m);
      new Uint8Array(f.buffer).set(this.u8.subarray(this.x.room_out(), this.x.room_out() + m * 8));
      fx = [];
      for (let o = 0; o + 4 <= m; o += 4) fx.push({ k: FX[f[o + 1]], id: f[o], x: f[o + 2], y: f[o + 3] });
    }
    predGp(world, fx);
  }
  /* a ball's footing after the last step, as the page's groundHist keeps yours: on the ground with gravity down, up,
     and the side of a wall it touches */
  footing(id: number): [boolean, boolean, number] {
    const h = this.had.get(id);
    return h ? [h[3] === 1 || this.onBall(h[6]), h[4] === 1 || this.onBall(h[7]), h[5]] : NO_FOOT;
  }
  /* is one of these balls (a bit each, by the rows' order) still in the page's world */
  private onBall(mask: number): boolean {
    for (let k = 0; mask >= 1; k++, mask = Math.floor(mask / 2)) if (mask % 2 >= 1 && this.balls?.get(this.order[k])?.body.isActive()) return true;
    return false;
  }
  /* game/rollContact.ts bodyTouching on the predictor's contacts */
  touching(id: number, body: Body, map: ParsedMap): boolean {
    const h = this.had.get(id);
    if (h && (h[3] === 1 || h[4] === 1 || h[5] !== 0 || this.onBall(h[6]) || this.onBall(h[7]))) return true;
    const ob = piecesOf(map)?.ob;
    if (!ob?.rail.length) return false;
    const q = body.getPosition();
    return onObjRail(ob, q.x, q.y, radiusOf(body), floorOfBody(body));
  }
}
const NO_FX: GpFx[] = [];
