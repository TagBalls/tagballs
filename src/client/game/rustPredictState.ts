/* The Rust predictor's world state beyond the balls (W9; game/rustPredict.ts calls it before each step, server-rs
   predict_state.rs takes it): what the page's world has that the room keeps in its own books, sent where it changed.
   - Button walls: each one's feature state as the page has it (bindFeatures: the snapshot's and events' feats; none
     yet: the wall's first state). Timed doors need nothing: the room's step follows the clock as setDoors does.
   - The hazards pack: each hazard feature's state (s, u) as the page's trap world reads it (trapWorld.ts
     bindTrapState: the server's word with your own ball's footsteps on top; none yet: the state a game starts it in), for
     the moving walls, floors and crushers and the crumbling floors the room's step moves. */
import type { PageWorldLike as World } from '../../shared/simData/bodyLike';
import { featStateOf } from '../../shared/simData/worldLists';
import { trapWorldOf } from '../../shared/simData/trapWorld';

interface StateExports {
  memory: WebAssembly.Memory;
  room_buf(n: number): number;
  room_out(): number;
  pred_bwalls(): number;
  pred_bwall_states(): void;
  pred_hazards(): number;
  pred_hazard_states(): void;
}
/* a list of feature indices from the module (u32s at room_out) */
function featList(x: StateExports, n: number): number[] {
  const v = new DataView(x.memory.buffer, x.room_out(), n), out: number[] = [];
  for (let o = 0; o + 4 <= n; o += 4) out.push(v.getUint32(o, true));
  return out;
}

export class PredState {
  /* the button walls' features, in the predictor's order, and their states as last sent */
  private bw: number[];
  private bwSent: Float64Array;
  private bwNow: Float64Array;
  constructor(private x: StateExports) {
    this.bw = featList(x, x.pred_bwalls());
    this.bwSent = new Float64Array(this.bw.length).fill(-2);
    this.bwNow = new Float64Array(this.bw.length);
    this.hz = featList(x, x.pred_hazards());
    this.hzSent = new Float64Array(this.hz.length * 2).fill(-2);
    this.hzNow = new Float64Array(this.hz.length * 2);
  }
  /* the hazards' features, and their states (s, u each) as last sent */
  private hz: number[];
  private hzSent: Float64Array;
  private hzNow: Float64Array;
  private send(v: Float64Array) {
    const n = v.length * 8, at = this.x.room_buf(n);
    new Uint8Array(this.x.memory.buffer, at, n).set(new Uint8Array(v.buffer, 0, n));
  }
  private pushHazards(world: World, before: () => void) {
    const st = trapWorldOf(world)?.state;
    let diff = false;
    for (let k = 0; k < this.hz.length; k++) {
      const s = st?.(this.hz[k]);
      const a = s ? s.s : -1, b = s ? s.u : 0;
      this.hzNow[2 * k] = a;
      this.hzNow[2 * k + 1] = b;
      if (a !== this.hzSent[2 * k] || b !== this.hzSent[2 * k + 1]) diff = true;
    }
    if (!diff) return;
    before();
    this.send(this.hzNow);
    this.x.pred_hazard_states();
    this.hzSent.set(this.hzNow);
  }
  /* before the step: what changed, sent (`before` puts the step's balls in first, the page's order) */
  push(world: World, before: () => void) {
    if (this.hz.length) this.pushHazards(world, before);
    if (!this.bw.length) return;
    const st = featStateOf(world);
    let diff = false;
    for (let k = 0; k < this.bw.length; k++) {
      const s = st?.(this.bw[k]);
      const v = s === undefined ? -1 : s;
      this.bwNow[k] = v;
      if (v !== this.bwSent[k]) diff = true;
    }
    if (!diff) return;
    before();
    this.send(this.bwNow);
    this.x.pred_bwall_states();
    this.bwSent.set(this.bwNow);
  }
}
