/* The side predictors' parts the Rust predictor plays (room-wasm-9e; server-rs predict_side.rs, room-wasm pred_side.rs).
   Boost (shared/boost.ts): the room's input spends each ball's meter (boostStep after the input, in the air where it
   never runs out, an arena's keys), so the predictor's balls carry the page's meters: each ball's meter as the page's
   world has it (boostOf: the snapshot's boost block, a pad the page took, game/boostPredict.ts) goes to the predictor
   before its next step where it differs from the predictor's last word (with whether it boosted: a step that doesn't
   reach boostStep for a ball, in the air or the countdown, leaves the flag as it was, and the snapshot's setBoost clears
   it on the page), and after each step every ball's meter and
   whether it boosted come back onto the page's bodies, which the pads (boostPredict.ts afterAir), the drawing and the
   HUD read. A module without these calls does nothing here. */
import type { BodyLike as Body } from '../../shared/simData/bodyLike';
import { boostOf } from '../../shared/boost';

interface PredSideExports {
  memory: WebAssembly.Memory;
  room_out(): number;
  pred_boost_on?(): number;
  pred_boost?(id: number, m: number, on: number): void;
  pred_boost_rows?(): number;
}

/* a boost row (predict_side.rs BOOST_ROW): id, the meter, boosted (1/0) */
const BOOST_ROW = 3;
/* (a meter is 0 to 200 units: whether it boosted rides above them in `meter`) */
const BOOSTED = 1000;

export class PredSide {
  /* each ball's meter as last sent or read, by id (whether it boosted: + BOOSTED) */
  private meter = new Map<number, number>();
  private rows = new Float64Array(64);
  private u8 = new Uint8Array(0);
  /* the game has Boost (the predictor's room's rule, read once: a rules change drops the map to the TypeScript
     predictor, client.ts) */
  private boostOn: boolean | null = null;
  constructor(private x: PredSideExports) {}

  /* a ball's meter as the page's world has it, where it changed since the predictor's last word */
  push(id: number, body: Body, before?: () => void) {
    this.boostOn ??= !!this.x.pred_boost_on?.();
    if (!this.boostOn) return;
    const s = boostOf(body), m = s.m + (s.on ? BOOSTED : 0);
    if (this.meter.get(id) === m) return;
    /* (the step's ball records go in first: rustPredict.ts step) */
    before?.();
    this.x.pred_boost!(id, s.m, s.on ? 1 : 0);
    this.meter.set(id, m);
  }
  remove(id: number) {
    this.meter.delete(id);
  }
  /* after a step: every ball's meter and whether it boosted, from the predictor */
  take(balls: Map<number, { body: Body }>) {
    const n = this.boostOn ? this.x.pred_boost_rows!() : 0;
    if (!n) return;
    if (this.u8.buffer !== this.x.memory.buffer) this.u8 = new Uint8Array(this.x.memory.buffer);
    if (this.rows.length < n) this.rows = new Float64Array(n * 2);
    const at = this.x.room_out(), r = this.rows;
    new Uint8Array(r.buffer, 0, n * 8).set(this.u8.subarray(at, at + n * 8));
    for (let o = 0; o + BOOST_ROW <= n; o += BOOST_ROW) {
      const id = r[o], body = balls.get(id)?.body;
      if (!body) continue;
      const s = boostOf(body);
      s.m = r[o + 1];
      s.on = r[o + 2] === 1;
      this.meter.set(id, s.m + (s.on ? BOOSTED : 0));
    }
  }
}
