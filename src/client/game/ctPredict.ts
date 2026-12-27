/* Contraptions in prediction (shared/contraptions.ts): what the client draws of them, and how it blends corrections.

 The world (client.ts) holds every contraption's body. At each snapshot client.ts resets the props to the server's
 last word (ctTakeBlock, ctResetToHeard) before it replays your inputs, exactly as it resets balls; here we keep each
 contraption's drawn path (its pose at the last two steps) and, when a snapshot moves it, an offset that keeps the
 drawn prop where it was and eases out over BLEND_MS, as a ball's correction does. Motors are drawn straight off their
 clock at the drawn tick, so they never need one (a wired motor's clock changing does, once). */
import type { PageWorldLike as World } from '../../shared/simData/bodyLike';
import { DT } from '../../shared/constants';
import { ctMotorDeg, ctPoses, ctWorldOf, partsOf, bodyOf, poseShift, reachOf, type CtPose, type CtWorld } from '../../shared/simData/contraptions';
import { DotTrack } from './dotPredict';

/* how fast a prop's correction eases out (ms), as other balls' (client.ts blendMs.others) */
const BLEND_MS = 40;
/* a correction this big (tiles) shows at once */
const BLEND_MAX = 4;
interface Err { x: number; y: number; a: number }

export class CtPredict {
  private world: World | null = null;
  private cw: CtWorld | null = null;
  private prev: CtPose[] = [];
  private cur: CtPose[] = [];
  private err: Err[] = [];
  /* a bridge's planks' offsets, plank by plank */
  private perr: Err[][] = [];
  private wasBroken: boolean[] = [];
  private reach: number[] = [];
  /* the tick (label) the world was last at */
  private at = 0;
  /* every correction a snapshot made to a prop (tiles at its far edge), by family (tests and the Network panel) */
  /* (null, not kept, until a test sets it to [], as DotTrack.corr) */
  corr: { fam: string; kind: string; d: number }[] | null = null;
  /* glass: breaks the server made (as heard), and snapshots that found prediction with it the other way */
  glass = { breaks: 0, flips: 0 };
  /* small synced bodies (ctSyncBodies dots: ball-pit balls), drawn and blended the same way (dotPredict.ts) */
  readonly dots = new DotTrack();

  setWorld(world: World | null) {
    this.world = world;
    this.cw = ctWorldOf(world);
    this.prev = [];
    this.cur = [];
    this.err = [];
    this.perr = [];
    this.reach = this.cw ? this.cw.list.map((l) => (l.fam === 'bridge' ? 1 : reachOf(partsOf(bodyOf(l.c))))) : [];
    this.dots.setWorld(this.cw);
  }
  /* (a world whose bodies another system syncs this way, contraptions.ts ctSyncBodies, may get its slots after setWorld) */
  get active() {
    if (!this.cw && this.world) {
      this.cw = ctWorldOf(this.world);
      if (this.cw) this.dots.setWorld(this.cw);
    }
    return !!this.cw;
  }
  /* the world's poses at its tick `t` (motors off their clock) */
  private read(t: number): CtPose[] {
    const p = ctPoses(this.world!);
    for (const lv of this.cw!.list) if (lv.fam === 'motor') p[lv.i] = { x: lv.hx, y: lv.hy, a: ctMotorDeg(this.cw!, lv.i, t) };
    return p;
  }
  /* one step of the local world done, to tick t */
  stepped(t: number) {
    if (!this.cw) return;
    this.dots.stepped();
    this.prev = this.cur.length ? this.cur : this.read(t - 1);
    this.cur = this.read(t);
    this.at = t;
  }
  /* what's drawn now (alpha: how far into the step from prev to cur) */
  private drawnAt(alpha: number): CtPose[] {
    return this.cur.map((c, i) => {
      const p = this.prev[i] ?? c, e = this.err[i];
      const out = lerpPose(p, c, alpha, e);
      const pe = this.perr[i];
      if (pe && out.planks) out.planks = out.planks.map((q, k) => (pe[k] ? [q[0] + pe[k].x, q[1] + pe[k].y, q[2] + pe[k].a, q[3]] : q));
      return out;
    });
  }
  /* A snapshot reset the props and the inputs were replayed: the world is at tick t now. Keep the drawn props where
     they were (an offset that eases out) and count the correction. */
  /* (alphaWas: how far into the old step it was drawn, when that isn't alpha: Light netcode, lightNet.ts, draws the
     props rolled on past their last word, alpha 1 + the ticks since) */
  reconciled(t: number, alpha: number, alphaWas = alpha) {
    if (!this.cw) return;
    this.dots.reconciled(alpha);
    const had = this.cur.length > 0;
    const drawn = had ? this.drawnAt(alphaWas) : null;
    const was = this.cur, wasAt = this.at;
    const now = this.read(t);
    this.at = t;
    /* the new path into this tick runs back along each prop's own speed (as client.ts does for balls) */
    const before = this.backStep(now);
    this.prev = before;
    this.cur = now;
    if (!drawn) return;
    for (let i = 0; i < now.length; i++) {
      const lv = this.cw.list[i];
      if (lv.fam === 'glass') {
        /* (a wrong guess only when it's the same tick: a snapshot that moved the world on a few ticks may just have
           carried it past a break or a regrow) */
        if (wasAt === t && !!was[i].broken !== !!now[i].broken) this.glass.flips++;
        if (now[i].broken && !this.wasBroken[i]) this.glass.breaks++;
        this.wasBroken[i] = !!now[i].broken;
        continue;
      }
      const raw = lerpPose(before[i], now[i], alpha);
      const d = poseShift(was[i], now[i], this.reach[i]);
      /* (counted only at the same tick: a snapshot that moved the world on a few ticks moved props too, rightly) */
      if (lv.fam !== 'motor' && wasAt === t && this.corr && this.corr.length < 50000) this.corr.push({ fam: lv.fam, kind: lv.c.kind, d });
      if (now[i].planks) {
        /* a bridge: each plank keeps its drawn place and eases over */
        this.perr[i] = now[i].planks!.map((q, k) => {
          const dq = drawn[i].planks?.[k], rq = raw.planks![k];
          if (!dq) return { x: 0, y: 0, a: 0 };
          let da = dq[2] - rq[2];
          da -= 360 * Math.round(da / 360);
          const e = { x: dq[0] - rq[0], y: dq[1] - rq[1], a: da };
          return Math.hypot(e.x, e.y) > BLEND_MAX ? { x: 0, y: 0, a: 0 } : e;
        });
        continue;
      }
      let da = drawn[i].a - raw.a;
      da -= 360 * Math.round(da / 360);
      const e = { x: drawn[i].x - raw.x, y: drawn[i].y - raw.y, a: da };
      this.err[i] = Math.hypot(e.x, e.y) + Math.abs(e.a * Math.PI / 180) * this.reach[i] > BLEND_MAX ? { x: 0, y: 0, a: 0 } : e;
    }
  }
  /* each pose a step back along its own speed (motors off their clock) */
  private backStep(now: CtPose[]): CtPose[] {
    const cw = this.cw!;
    return now.map((p, i) => {
      const lv = cw.list[i];
      if (lv.fam === 'motor') return { x: lv.hx, y: lv.hy, a: ctMotorDeg(cw, i, this.at - 1) };
      if (p.planks) {
        /* each plank back along its own speed */
        return { ...p, planks: p.planks.map((q, k) => {
          const pb = lv.planks![k], v = pb.getLinearVelocity(), w = pb.getAngularVelocity();
          return [q[0] - v.x * DT, q[1] - v.y * DT, q[2] - (w * DT * 180) / Math.PI, q[3]] as [number, number, number, number];
        }) };
      }
      const b = lv.body;
      if (!b || lv.fam === 'glass') return p;
      const v = b.getLinearVelocity(), w = b.getAngularVelocity();
      return { ...p, x: p.x - v.x * DT, y: p.y - v.y * DT, a: p.a - (w * DT * 180) / Math.PI };
    });
  }
  /* the tick the world was last at */
  get tick() {
    return this.at;
  }
  /* corrections ease out */
  blend(dtMs: number) {
    this.dots.blend(dtMs);
    const k = Math.exp(-Math.min(dtMs, 1000) / BLEND_MS);
    for (const e of [...this.err, ...this.perr.flat()]) {
      if (!e) continue;
      e.x *= k;
      e.y *= k;
      e.a *= k;
      if (Math.abs(e.x) + Math.abs(e.y) + Math.abs(e.a) < 1e-5) e.x = e.y = e.a = 0;
    }
  }
  /* The poses to draw: at `alpha` into the last step, motors exactly at the drawn tick. */
  view(alpha: number): CtPose[] | undefined {
    if (!this.cw) return undefined;
    if (!this.cur.length) this.cur = this.read(this.at);
    const out = this.drawnAt(alpha);
    const t = this.at - 1 + alpha;
    for (const lv of this.cw.list) if (lv.fam === 'motor') out[lv.i] = { x: lv.hx, y: lv.hy, a: ctMotorDeg(this.cw, lv.i, t) + (this.err[lv.i]?.a ?? 0) };
    return out;
  }
  /* a snapshot the replay skip took as matching (client.ts skipped): every prop stands where the server has it, a
     correction of nothing, counted as the full path counts one at the same tick (tests, the Network panel) */
  noCorrection(t: number) {
    if (!this.cw || !this.corr || this.at !== t || this.corr.length >= 50000) return;
    for (const lv of this.cw.list) if (lv.fam !== 'motor' && lv.fam !== 'glass') this.corr.push({ fam: lv.fam, kind: lv.c.kind, d: 0 });
  }
  /* corrections so far, in px (40 a tile), for a family or all: average, 95th percentile, largest, count */
  stats(fam?: string, kind?: string) {
    const l = (this.corr ?? []).filter((c) => (!fam || c.fam === fam) && (!kind || c.kind === kind)).map((c) => c.d * 40).sort((a, b) => a - b);
    if (!l.length) return { avg: 0, p95: 0, max: 0, n: 0, over4: 0 };
    return { avg: l.reduce((s, v) => s + v, 0) / l.length, p95: l[Math.floor(l.length * 0.95)], max: l[l.length - 1], n: l.length, over4: l.filter((v) => v > 4).length };
  }
}

function lerpPose(p: CtPose, c: CtPose, k: number, e?: Err): CtPose {
  let da = c.a - p.a;
  da -= 360 * Math.round(da / 360);
  const out: CtPose = { x: p.x + (c.x - p.x) * k + (e?.x ?? 0), y: p.y + (c.y - p.y) * k + (e?.y ?? 0), a: p.a + da * k + (e?.a ?? 0) };
  if (c.broken) out.broken = true;
  /* (an anvil dropper's phase, a launcher's cannonballs: as the world has them now) */
  if (c.drop) out.drop = c.drop;
  if (c.shots) out.shots = c.shots.map((q, i) => {
    const r = p.shots?.[i];
    return r && r[0] === r[0] && q[0] === q[0] ? [r[0] + (q[0] - r[0]) * k, r[1] + (q[1] - r[1]) * k] : q;
  });
  if (c.l) out.l = c.l;
  if (c.planks) {
    out.planks = c.planks.map((q, i) => {
      const r = p.planks?.[i] ?? q;
      let d = q[2] - r[2];
      d -= 360 * Math.round(d / 360);
      return [r[0] + (q[0] - r[0]) * k, r[1] + (q[1] - r[1]) * k, r[2] + d * k, q[3]];
    });
  }
  return out;
}
