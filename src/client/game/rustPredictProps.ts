/* Props on the Rust predictor (tsoff-6b; server-rs predict_props.rs, room-wasm pred_props.rs): contraptions
   (shared/contraptions.ts) and the ball pit (shared/pitWorld.ts).
   The predictor's room makes the map's props as the page's world does and its step plays them. The page's world keeps
   every prop's body as a mirror, as it keeps the balls': whatever the page sets on a prop (a snapshot's props block,
   ctTakeBlock and ctResetToHeard in reconcile; a bomb's push) goes to the predictor before its next step, where it
   differs from the predictor's last word, and after each step every prop the step moved is set on the page's world
   (lazy: in the bodies' JavaScript copies), so the drawing (ctPredict.ts, dotPredict.ts), the replay skip
   (replaySkip.ts ctSlotStates) and the next reset read the same numbers as with the TypeScript predictor.
   The bodies go by number, in an order both sides make alike: each contraption's own body, its planks, its
   cannonballs, by contraption index; then the pit's balls. A body's row: enabled, x, y, angle, vx, vy, spin, its
   gravity scale, and a cannonball's tick (PROP_ROW). A contraption's row: glass's regrow tick, a wired motor's clock
   (rate, t0, m0), a dropper's phase and tick, its floor (LIVE_ROW). A module without these calls refuses props maps
   itself (predict.rs unfit), so nothing here runs on one. */
import type { BodyLike as Body, PageWorldLike as World } from '../../shared/simData/bodyLike';
import { SLOT_DOT, ctDotsStepped, ctWorldOf, type CtWorld, type Live } from '../../shared/simData/contraptions';
import { powerOf } from '../../shared/simData/ballState';
import type { Hook } from '../../shared/simData/physics';

/* a hook's word for the predictor: the crate it is on and where ('': on none) */
const hookKey = (h: Hook | null | undefined) => (h && h.ct !== undefined ? `${h.ct},${h.lx ?? 0},${h.ly ?? 0},${h.x},${h.y},${h.len},${h.end}` : '');

interface PredPropsExports {
  memory: WebAssembly.Memory;
  room_buf(n: number): number;
  room_out(): number;
  pred_props?(): number;
  pred_props_row?(): number;
  pred_props_set?(): void;
  pred_props_live?(): void;
  pred_props_rows?(): number;
  pred_hook_ct?(id: number, ct: number, lx: number, ly: number): void;
  pred_props_hooks?(): number;
}

const PROP_ROW = 9, LIVE_ROW = 7;

/* every prop body of a world, in the predictor's order: each contraption's own body, its planks, its cannonballs, by
   contraption index; then the pit's balls. `shot`: each cannonball's launcher and number beside it (else null) */
function propBodiesOf(cw: CtWorld | null, shot?: ([Live, number] | null)[]): Body[] {
  const out: Body[] = [];
  if (!cw) return out;
  for (const lv of cw.list) {
    if (lv.body) {
      out.push(lv.body);
      shot?.push(null);
    }
    for (const p of lv.planks ?? []) {
      out.push(p);
      shot?.push(null);
    }
    (lv.shots ?? []).forEach((s, k) => {
      out.push(s);
      shot?.push([lv, k]);
    });
  }
  for (const s of cw.slots) if (s.t === SLOT_DOT && s.b) {
    out.push(s.b);
    shot?.push(null);
  }
  return out;
}

export class PredProps {
  private cw: CtWorld | null = null;
  private world: World | null = null;
  /* the bodies in the predictor's order, each cannonball's launcher and number (else null) */
  private bodies: Body[] = [];
  private shot: ([Live, number] | null)[] = [];
  private dots = false;
  /* the map has crates (a Grapple hooks one: physics.ts hookCast), and each ball's hook on one as last sent either way */
  private crates = false;
  private hookSent = new Map<number, string>();
  /* each body's row and each contraption's as the predictor last had them or was last told */
  private had = new Float64Array(0);
  private hadL = new Float64Array(0);
  private send = new Float64Array(64);
  private rows = new Float64Array(64);
  private pt = { x: 0, y: 0 };
  /* (counts, for tests: rows sent to the predictor and taken from it) */
  sent = 0;
  taken = 0;
  constructor(private x: PredPropsExports) {}

  /* the page's world's props beside the predictor's: the same bodies in the same order, or it throws (client.ts then
     drops the predictor and the map follows the server: rpStep's catch) */
  private use(world: World) {
    this.world = world;
    const cw = (this.cw = ctWorldOf(world));
    this.shot = [];
    this.bodies = propBodiesOf(cw, this.shot);
    if (!cw) return;
    this.crates = cw.list.some((lv) => lv.c.kind === 'crate');
    this.dots = cw.slots.some((s) => s.t === SLOT_DOT && !!s.b);
    if (!this.x.pred_props || !this.x.pred_props_row) throw new Error("props: the module doesn't play them");
    const rw = this.x.pred_props_row();
    if ((rw & 255) !== PROP_ROW || ((rw >> 8) & 255) !== LIVE_ROW) throw new Error('props: the module has other rows');
    const n = this.x.pred_props(), nb = n & 0xffff, nl = n >>> 16;
    if (nb !== this.bodies.length || nl !== cw.list.length) throw new Error(`props: the predictor has ${nb} bodies and ${nl} contraptions, the page ${this.bodies.length} and ${cw.list.length}`);
    this.had = new Float64Array(nb * PROP_ROW);
    this.hadL = new Float64Array(nl * LIVE_ROW);
    const at = this.x.room_out();
    new Uint8Array(this.had.buffer).set(new Uint8Array(this.x.memory.buffer, at, nb * PROP_ROW * 8));
    new Uint8Array(this.hadL.buffer).set(new Uint8Array(this.x.memory.buffer, at + nb * PROP_ROW * 8, nl * LIVE_ROW * 8));
  }
  private room(n: number) {
    if (this.send.length < n) {
      const s = new Float64Array(n * 2);
      s.set(this.send);
      this.send = s;
    }
    return this.send;
  }
  private put(n: number) {
    const at = this.x.room_buf(n * 8);
    new Uint8Array(this.x.memory.buffer, at, n * 8).set(new Uint8Array(this.send.buffer, 0, n * 8));
  }

  /* before a step: every prop the page changed since the predictor's last word (`before`: the step's balls go in
     first, the page's order) */
  push(world: World, before: () => void, balls: Map<number, { body: Body }>) {
    if (world !== this.world) this.use(world);
    const cw = this.cw;
    if (!cw) return;
    /* (a hook on a crate, as the game state gave it: after the ball's own hook went in with its record) */
    if (this.crates) for (const [id, b] of balls) {
      const hk = powerOf(b.body).hook, key = hookKey(hk);
      if (key === (this.hookSent.get(id) ?? '')) continue;
      before();
      this.x.pred_hook_ct!(id, hk?.ct ?? -1, hk?.lx ?? 0, hk?.ly ?? 0);
      this.hookSent.set(id, key);
    }
    const h = this.had;
    let n = 0;
    for (let i = 0, o = 0; i < this.bodies.length; i++, o += PROP_ROW) {
      const b = this.bodies[i], p = b.getPosition(), v = b.getLinearVelocity(), sh = this.shot[i];
      const on = b.isActive() ? 1 : 0, a = b.getAngle(), w = b.getAngularVelocity(), g = b.getGravityScale(), at = sh ? sh[0].shotAt![sh[1]] : 0;
      if (on === h[o] && p.x === h[o + 1] && p.y === h[o + 2] && a === h[o + 3] && v.x === h[o + 4] && v.y === h[o + 5] && w === h[o + 6] && g === h[o + 7] && at === h[o + 8]) continue;
      const s = this.room(n + 1 + PROP_ROW);
      s[n++] = i;
      s[n++] = h[o] = on;
      s[n++] = h[o + 1] = p.x;
      s[n++] = h[o + 2] = p.y;
      s[n++] = h[o + 3] = a;
      s[n++] = h[o + 4] = v.x;
      s[n++] = h[o + 5] = v.y;
      s[n++] = h[o + 6] = w;
      s[n++] = h[o + 7] = g;
      s[n++] = h[o + 8] = at;
      this.sent++;
    }
    if (n) {
      before();
      this.put(n);
      this.x.pred_props_set!();
    }
    const hl = this.hadL;
    n = 0;
    for (let i = 0, o = 0; i < cw.list.length; i++, o += LIVE_ROW) {
      const lv = cw.list[i], k = lv.clock;
      const until = lv.until ?? 0, rate = k ? k.rate : NaN, t0 = k ? k.t0 : 0, m0 = k ? k.m0 : 0, ph = lv.drop?.ph ?? 0, dt0 = lv.drop?.t0 ?? 0, l = lv.l ?? 0;
      if (until === hl[o] && Object.is(rate, hl[o + 1]) && t0 === hl[o + 2] && m0 === hl[o + 3] && ph === hl[o + 4] && dt0 === hl[o + 5] && l === hl[o + 6]) continue;
      const s = this.room(n + 1 + LIVE_ROW);
      s[n++] = i;
      s[n++] = hl[o] = until;
      s[n++] = hl[o + 1] = rate;
      s[n++] = hl[o + 2] = t0;
      s[n++] = hl[o + 3] = m0;
      s[n++] = hl[o + 4] = ph;
      s[n++] = hl[o + 5] = dt0;
      s[n++] = hl[o + 6] = l;
      this.sent++;
    }
    if (n) {
      before();
      this.put(n);
      this.x.pred_props_live!();
    }
  }

  /* after a step to tick t: what it changed, set on the page's world */
  take(t: number, balls: Map<number, { body: Body }>) {
    const cw = this.cw;
    if (!cw) return;
    if (this.crates) this.takeHooks(balls);
    const n = this.x.pred_props_rows!();
    if (this.rows.length < n) this.rows = new Float64Array(n * 2);
    const r = this.rows;
    new Uint8Array(r.buffer, 0, n * 8).set(new Uint8Array(this.x.memory.buffer, this.x.room_out(), n * 8));
    const h = this.had, pt = this.pt;
    let k = 0;
    for (let c = r[k++]; c > 0; c--, k += 1 + PROP_ROW) {
      const i = r[k], b = this.bodies[i], o = i * PROP_ROW, q = k + 1;
      const on = r[q] === 1;
      /* (a lazy world's order: enabled first if it is now, disabled last) */
      if (on) b.setActive(true);
      pt.x = r[q + 1];
      pt.y = r[q + 2];
      b.setTransform(pt, r[q + 3]);
      pt.x = r[q + 4];
      pt.y = r[q + 5];
      b.setLinearVelocity(pt);
      b.setAngularVelocity(r[q + 6]);
      if (b.getGravityScale() !== r[q + 7]) b.setGravityScale(r[q + 7]);
      if (!on) b.setActive(false);
      const sh = this.shot[i];
      if (sh) sh[0].shotAt![sh[1]] = r[q + 8];
      for (let j = 0; j < PROP_ROW; j++) h[o + j] = r[q + j];
      this.taken++;
    }
    const hl = this.hadL;
    for (let c = r[k++]; c > 0; c--, k += 1 + LIVE_ROW) {
      const i = r[k], lv = cw.list[i], o = i * LIVE_ROW, q = k + 1;
      if (lv.fam === 'glass') lv.until = r[q];
      if (lv.drop) {
        lv.drop.ph = r[q + 4];
        lv.drop.t0 = r[q + 5];
      }
      lv.l = r[q + 6];
      for (let j = 0; j < LIVE_ROW; j++) hl[o + j] = r[q + j];
      this.taken++;
    }
    /* (prediction's own dot states by tick, as pitAfter keeps them: pitWorld.ts) */
    if (this.dots && this.world) ctDotsStepped(this.world, t);
  }
  /* after a step: the hooks the step left on crates, onto the page's balls (a hook cast in the step: the crate and the
     point it caught; the ball's row gave the hook itself, rustPredict.ts) */
  private takeHooks(balls: Map<number, { body: Body }>) {
    const n = this.x.pred_props_hooks!();
    if (n) {
      if (this.rows.length < n) this.rows = new Float64Array(n * 2);
      const r = this.rows;
      new Uint8Array(r.buffer, 0, n * 8).set(new Uint8Array(this.x.memory.buffer, this.x.room_out(), n * 8));
      for (let o = 0; o + 4 <= n; o += 4) {
        const b = balls.get(r[o]);
        const hk = b ? powerOf(b.body).hook : null;
        if (!hk) continue;
        hk.ct = r[o + 1];
        hk.lx = r[o + 2];
        hk.ly = r[o + 3];
      }
    }
    for (const [id, b] of balls) {
      const key = hookKey(powerOf(b.body).hook);
      if (key || this.hookSent.has(id)) this.hookSent.set(id, key);
    }
  }
}
