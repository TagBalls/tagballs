/* Boostball's big ball on the Rust predictor (tsoff-6d; server-rs boostball.rs "the page's predictor"). The page makes
   the big ball and keeps its height as ever: the mode's own code sets it at each snapshot and steps it after each step
   (minis/groupH.ts reconcile and afterStep: shared bbStep on the page's bodies, whose moves reach the predictor as any
   change the page makes). The physics' step is the predictor's, and installBoostball's two listeners with it: its
   pre-solve reads the big ball's height and its post-solve gives it its climb. So before each step the big ball's
   height and drag go in where the page changed them, and after it the height comes back. Since pred-h the page never
   steps the height itself: the room's bbStep after each step (step below), or, with no Rust predictor playing, the
   height from each snapshot (minis/groupH.ts reconcile). */
import type { BodyLike } from '../../shared/simData/bodyLike';
import { bbAirOf } from '../../shared/simData/boostball';
/* (the page's bodies: its world's records, client/game/pageWorld.ts) */
type Body = BodyLike;

interface PredBbExports {
  memory: WebAssembly.Memory;
  room_out(): number;
  pred_bb_on?(): number;
  pred_bb?(z: number, vz: number, damping: number): void;
  pred_bb_out?(): number;
  pred_bb_sf?(sf: number): void;
  pred_bb_step?(): number;
  /* (score-blast: a module from before it has none; `on` is bits since blast-air: 1 the shockwave, 2 its lift) */
  pred_bb_goal?(on: number, goal: number): void;
}
/* pred_bb_step's answer (predict_obj.rs bb_step): the big ball's z, vz, sf, drag, x, y, angle, vx, vy, the count of
   balls its hits moved (and a goal's shockwave, score-blast), then id, x, y, vx, vy, z, vz each */
const BB_HEAD = 10, BB_HIT = 7;

export class PredBb {
  /* the big ball's id once the predictor says it is Boostball's (-1: none) */
  private id = -1;
  /* its height and drag as last sent or read */
  private z = NaN;
  private vz = NaN;
  private damp = NaN;
  constructor(private x: PredBbExports) {}

  /* a mode's big ball was made (rustPredict.ts big) */
  made(id: number) {
    if (this.x.pred_bb_on?.()) this.id = id;
  }
  remove(id: number) {
    if (id !== this.id) return;
    this.id = -1;
    this.z = this.vz = this.damp = NaN;
  }
  /* (score-blast) at each snapshot: the room throws everyone out from the net on a goal (RoomInfo.sb), and up too
     (blast-air, RoomInfo.ba; a server before it says none: along the floor only), and the goal's tick the mode data has
     (0: none); the step below then pushes the balls where the room's shockwave goes off. Their heights come back on
     the predictor's next step (rustPredictMaps.ts take), as any flight's */
  goal(on: boolean, goal: number, air = false) {
    if (this.id >= 0) this.x.pred_bb_goal?.((on ? 1 : 0) | (on && air ? 2 : 0), goal);
  }
  /* before a step: the height and the drag, where they changed since the predictor's last word */
  push(balls: Map<number, { body: Body }>, before?: () => void) {
    const body = this.id < 0 ? undefined : balls.get(this.id)?.body;
    if (!body) return;
    const a = bbAirOf(body), d = body.getLinearDamping();
    if (Object.is(a.z, this.z) && Object.is(a.vz, this.vz) && d === this.damp) return;
    /* (the step's ball records go in first: rustPredict.ts step) */
    before?.();
    this.x.pred_bb!(a.z, a.vz, d);
    /* (pred-rs: an arena's surface flag too, once the room steps the height: step) */
    if (this.stepped) this.x.pred_bb_sf?.(a.sf ?? 0);
    this.z = a.z;
    this.vz = a.vz;
    this.damp = d;
  }
  /* (pred-rs) the room's bbStep after a step, in place of the page's (minis/groupH.ts afterStep): the big ball's
     height, drag, place and speed and the balls its hits moved come back, and the page's bodies and heights are set
     to them as its own bbStep set them (so nothing of it is new to the predictor at the next step). False: not played
     here (no big ball of Boostball's, or a module without it): nothing steps the height (it follows the snapshots) */
  private stepped = false;
  private pt = { x: 0, y: 0 };
  step(puck: { body: Body; air: { z: number; vz: number; sf?: number } }, balls: Map<number, { body: Body; air?: { z: number; vz: number } }>): boolean {
    if (this.id < 0 || !this.x.pred_bb_step || balls.get(this.id)?.body !== puck.body) return false;
    const a = bbAirOf(puck.body);
    /* (the first time: the surface flag as the page has it; from then on the room's own) */
    if (!this.stepped) this.x.pred_bb_sf?.(a.sf ?? 0);
    this.stepped = true;
    const n = this.x.pred_bb_step();
    if (n < BB_HEAD) return false;
    const f = new Float64Array(this.x.memory.buffer.slice(this.x.room_out(), this.x.room_out() + n * 8));
    a.z = this.z = f[0];
    a.vz = this.vz = f[1];
    a.sf = f[2];
    const set = (b: Body, x: number, y: number, ang: number, vx: number, vy: number) => {
      const p = b.getPosition(), v = b.getLinearVelocity();
      if (p.x !== x || p.y !== y) {
        this.pt.x = x;
        this.pt.y = y;
        b.setTransform(this.pt as never, ang);
      }
      if (v.x !== vx || v.y !== vy) {
        this.pt.x = vx;
        this.pt.y = vy;
        b.setLinearVelocity(this.pt as never);
      }
    };
    if (puck.body.getLinearDamping() !== f[3]) puck.body.setLinearDamping(f[3]);
    this.damp = f[3];
    set(puck.body, f[4], f[5], f[6], f[7], f[8]);
    for (let k = 0, at = BB_HEAD; k < f[9] && at + BB_HIT <= n; k++, at += BB_HIT) {
      const b = balls.get(f[at]);
      if (!b || Number.isNaN(f[at + 6])) continue;
      set(b.body, f[at + 1], f[at + 2], b.body.getAngle(), f[at + 3], f[at + 4]);
      if (b.air && b.air.z > 0) {
        b.air.z = f[at + 5];
        b.air.vz = f[at + 6];
      }
    }
    return true;
  }
  /* after a step: the height as the step left it (the post-solve's climb) */
  take(balls: Map<number, { body: Body }>) {
    const body = this.id < 0 ? undefined : balls.get(this.id)?.body;
    if (!body) return;
    this.x.pred_bb_out!();
    const f = new Float64Array(this.x.memory.buffer.slice(this.x.room_out(), this.x.room_out() + 16));
    const a = bbAirOf(body);
    a.z = this.z = f[0];
    a.vz = this.vz = f[1];
  }
}
