/* The hazards pack's sounds (shared/traps.ts; the voices are sound.ts hazardSfx), driven each frame from the same pure
 functions the art uses, at the same tick: a hazard's stage changing near the camera plays its sound once (a laser
 coming on, spikes peeking and shooting up, a crusher hitting home, a floor cracking, breaking and growing back), and
 the hum of the nearest live beam and the whirr of the nearest blade follow how close they are. No server events. */
import type { ParsedMap } from '../../shared/map';
import { crumbleStage, crusherOut, laserBeam, laserStage, posOf, sawAt, segDist2, trapStage, trapsOf, type StateFn } from '../../shared/traps';
import { hazardSfx } from './sound';
import { blockStage, spikeColor } from '../../shared/spikeBlocks';

/* how far (tiles) a one-shot carries, and the hum and whirr */
const HEAR = 16, HUM = 4, WHIRR = 5;

export class TrapSounds {
  private m: ParsedMap | null = null;
  private last = new Map<string, number>();
  private t = -1;

  /* t: the tick drawn (your ball's); cam: where you're looking; layer: the layer you're on */
  update(m: ParsedMap | null, t: number, st: StateFn | undefined, cam: { x: number; y: number }, layer = 0) {
    const ix = trapsOf(m);
    if (!ix || !m) {
      if (this.m) hazardSfx.hum(0, 0);
      this.m = null;
      return;
    }
    if (m !== this.m || t < this.t - 30) this.last.clear();
    const fresh = m !== this.m;
    this.m = m;
    this.t = t;
    const near = (x: number, y: number, r = HEAR) => Math.max(0, 1 - Math.hypot(x - cam.x, y - cam.y) / r);
    /* a stage change, once (not on the first frame of a map: everything would sound at once) */
    const step = (key: string, now: number, f: (prev: number, now: number) => void) => {
      const prev = this.last.get(key);
      this.last.set(key, now);
      if (!fresh && prev !== undefined && prev !== now) f(prev, now);
    };
    const views = m.layers ?? [m];
    let hum = 0, whirr = 0;
    for (const L of ix.lasers) {
      if (L.l !== layer) continue;
      const stage = laserStage(L, t, st);
      const [ex, ey] = posOf(L, t, st);
      if (near(ex, ey, 40) <= 0 && stage !== 2) continue;
      step(`l${L.n}`, stage, (p, n) => { if (n === 2 && p !== 2) hazardSfx.zap(near(ex, ey)); });
      if (stage !== 2) continue;
      const [x0, y0, x1, y1] = laserBeam(ix, views, L, t, st);
      hum = Math.max(hum, Math.max(0, 1 - Math.sqrt(segDist2(cam.x, cam.y, x0, y0, x1, y1)) / HUM));
    }
    for (const P of ix.traps) {
      if (P.l !== layer) continue;
      const [x, y] = posOf(P, t, st);
      const k = near(x, y);
      if (k <= 0) continue;
      step(`t${P.n}`, trapStage(P, t, st), (p, n) => {
        if (n === 1) hazardSfx.clink(k);
        else if (n === 2) hazardSfx.spikes(k);
      });
    }
    /* spike blocks (shared/spikeBlocks.ts): a click when the colors swap, and the nearest blue and green block's spikes
       coming out */
    const spk = ix.spk;
    if (spk && spk.feat >= 0) {
      step('sw', spikeColor(spk, t, st)[0], () => hazardSfx.clink(0.6));
      for (const col of [1, 2]) {
        let best = null as (typeof spk.blocks)[number] | null, bk = 0;
        for (const B of spk.blocks) {
          if (B.col !== col || B.l !== layer) continue;
          const k = near(B.x + 0.5, B.y + 0.5);
          if (k > bk) { bk = k; best = B; }
        }
        if (best) step(`sb${col}`, blockStage(spk, best, t, st), (p, n) => { if (n === 2 && p !== 2) hazardSfx.spikes(bk); });
      }
    }
    /* timed and wired yellow blocks: a tick as the nearest one starts to flicker, its spikes as they come out */
    if (spk?.moving) {
      let best = null as NonNullable<typeof spk>['blocks'][number] | null, bk = 0;
      for (const B of spk.blocks) {
        if (B.col || B.mode.k === 'out' || B.l !== layer) continue;
        const k = near(B.x + 0.5, B.y + 0.5);
        if (k > bk) { bk = k; best = B; }
      }
      if (best) step('sb0', blockStage(spk, best, t, st), (p, n) => { if (n === 1 && p !== 1) hazardSfx.clink(bk * 0.7); else if (n === 2 && p !== 2) hazardSfx.spikes(bk); });
    }
    for (const S of ix.saws) {
      if (S.l !== layer) continue;
      const [x, y] = sawAt(S, t, st);
      whirr = Math.max(whirr, near(x, y, WHIRR));
    }
    for (const M of ix.movers) {
      if (M.kind !== 'crusher' || M.l !== layer) continue;
      const k = near(M.x + M.ux * M.len, M.y + M.uy * M.len);
      if (k <= 0) continue;
      /* home (0), going out (1), all the way (2), coming back (3) */
      const o = crusherOut(M, t), o2 = crusherOut(M, t - 1);
      const phase = o >= 1 ? 2 : o <= 0 ? 0 : o > o2 ? 1 : 3;
      step(`c${M.n}`, phase, (p, n) => { if (n === 2 && p === 1) hazardSfx.slam(k); });
    }
    for (const C of ix.crumbles) {
      if (C.l !== layer) continue;
      const c0 = C.cells[0], x = (c0 % ix.w) + 0.5, y = Math.floor(c0 / ix.w) + 0.5;
      const k = near(x, y);
      if (k <= 0) continue;
      step(`f${C.n}`, crumbleStage(C, t, st), (p, n) => {
        if (n === 1) hazardSfx.crack(k);
        else if (n === 2 && p === 1) hazardSfx.crumble(k);
        else if (n === 0 && p >= 2) hazardSfx.regrow(k);
      });
    }
    hazardSfx.hum(hum, whirr);
  }
  stop() {
    if (this.m) hazardSfx.hum(0, 0);
    this.m = null;
    this.last.clear();
  }
}
