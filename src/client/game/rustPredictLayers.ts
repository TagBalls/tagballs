/* The Rust predictor on maps with floors, and a gravity map's loops' lanes (W9v; server-rs predict_layers.rs, room-wasm
   pred_layer*): each ball's layer (layers.ts BallPower.layer: the floor it is on in bits 0 to 2, a loop's lane in bits 3
   and 4). The room's own step plays the floors (each ball meets only its floor's walls, pieces and balls; stairs take it
   up and down, stairsAfter) and the lanes; the page's part is the number: whatever it sets (syncPower from a snapshot,
   a portal's trip, a pop) goes to the predictor before its next step, where it differs from the predictor's last word,
   and the predictor's comes back after each step. A module without these calls, or a top-down map with one floor, does
   nothing here. */
import type { BodyLike as Body } from '../../shared/simData/bodyLike';
import { powerOf } from '../../shared/simData/ballState';

interface PredLayersExports {
  memory: WebAssembly.Memory;
  room_out(): number;
  pred_layer?(id: number, layer: number): void;
  pred_layer_rows?(): number;
}

export class PredLayers {
  readonly can: boolean;
  /* (this map has floors, or is a gravity map: RsPred.open) */
  on = false;
  private had = new Map<number, number>();
  private rows = new Float64Array(32);
  private u8 = new Uint8Array(0);

  constructor(private x: PredLayersExports) {
    this.can = !!x.pred_layer && !!x.pred_layer_rows;
  }
  use(on: boolean) {
    this.on = this.can && on;
  }
  push(id: number, body: Body, before?: () => void) {
    if (!this.on) return;
    const l = powerOf(body).layer;
    if (l !== (this.had.get(id) ?? 0)) {
      /* (the step's ball records go in first: rustPredict.ts step) */
      before?.();
      this.x.pred_layer!(id, l);
      this.had.set(id, l);
    }
  }
  remove(id: number) {
    this.had.delete(id);
  }
  /* after a step: every ball's layer set to the predictor's */
  take(balls: Map<number, { body: Body }>) {
    if (!this.on) return;
    const n = this.x.pred_layer_rows!();
    if (!n) return;
    if (this.u8.buffer !== this.x.memory.buffer) this.u8 = new Uint8Array(this.x.memory.buffer);
    if (this.rows.length < n) this.rows = new Float64Array(n * 2);
    const at = this.x.room_out(), r = this.rows;
    new Uint8Array(r.buffer, 0, n * 8).set(this.u8.subarray(at, at + n * 8));
    for (let o = 0; o + 2 <= n; o += 2) {
      const id = r[o], body = balls.get(id)?.body;
      if (!body) continue;
      const pw = powerOf(body);
      if (pw.layer !== r[o + 1]) pw.layer = r[o + 1];
      this.had.set(id, r[o + 1]);
    }
  }
}
