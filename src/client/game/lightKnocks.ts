import { DT, isMarsId } from '../../shared/constants';
import { ALLOC_FRAME } from '../../shared/clientPerfLive';

/* the four ways off a ball to a wall: axis (0 x, 1 y) and side (clientPerfLive.ts ALLOC_FRAME: one table, not four new
   lists a ball an update) */
const SIDES = [[0, 1], [0, -1], [1, 1], [1, -1]] as const;

const KNOCK = { ball: 0.8, wall: 1.2, slack: 0.06, gapMs: 220, wallGapMs: 120 };

export interface KnockBall {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  /* the floor it's on (multi-layer maps) and whether it's in the air: only balls on the same floor, on it, meet */
  layer: number;
  air: boolean;
}
export interface Knock {
  x: number;
  y: number;
  strength: number;
  /* 'ball', or the wall tile it hit (tx, ty) */
  kind: 'ball' | 'wall';
  tx?: number;
  ty?: number;
  /* the ball that hit the wall (the boing's rate limit, sound.ts) */
  id?: number;
  /* a mars ball was in it (constants.ts MARS_ID0): a heavy thud, not a marble's clank */
  big?: boolean;
}

export class LightKnocks {
  private prev = new Map<number, KnockBall>();
  private prevTick = 0;
  private at = new Map<string, number>();

  clear() {
    this.prev.clear();
    this.at.clear();
  }

  /* The update at `tick` (its balls, alive ones only); `solid` says whether a tile is a wall; `now` in ms; `except`: a
     ball whose knocks are found elsewhere (yours, by prediction, in Classic and Instant: shared/knocksLive.ts). */
  take(tick: number, balls: KnockBall[], solid: ((tx: number, ty: number) => boolean) | null, now: number, except = -1): Knock[] {
    const out: Knock[] = [];
    const prev = this.prev, gap = Math.max(1, tick - this.prevTick);
    /* (a long gap, say a stalled feed: nothing to compare) */
    if (prev.size && gap <= 6) {
      for (let i = 0; i < balls.length; i++) {
        const a = balls[i], pa = prev.get(a.id);
        if (!pa) continue;
        for (let j = i + 1; j < balls.length; j++) {
          const b = balls[j], pb = prev.get(b.id);
          if (!pb || a.layer !== b.layer || a.air || b.air || a.id === except || b.id === except) continue;
          const R = a.r + b.r;
          const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
          if (d > R + KNOCK.slack) continue;
          const pdx = pb.x - pa.x, pdy = pb.y - pa.y, pd = Math.hypot(pdx, pdy) || 1;
          /* how fast they were closing in the update before, along the line between them then */
          const closing = ((pa.vx - pb.vx) * pdx + (pa.vy - pb.vy) * pdy) / pd;
          if (closing < KNOCK.ball) continue;
          /* and they bounced: closing at under half that now (balls that pass through each other, mini-games' rule,
             keep their speeds) */
          const after = ((a.vx - b.vx) * dx + (a.vy - b.vy) * dy) / (d || 1);
          if (after > closing * 0.5) continue;
          const key = a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`;
          if (now - (this.at.get(key) ?? -1e9) < KNOCK.gapMs) continue;
          this.at.set(key, now);
          out.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, strength: Math.min(1, closing / 9), kind: 'ball', ...(isMarsId(a.id) || isMarsId(b.id) ? { big: true } : {}) });
        }
        /* a plain wall: the speed into a solid tile beside the ball turned back */
        if (solid && !a.air && a.id !== except) {
          /* (by index, not for...of with each pair unpacked: an iterator, its results and an unpacking iterator for
             each way, a ball an update, in the optimized code; the same four ways in the same order) */
          const sides = ALLOC_FRAME ? SIDES : ([[0, 1], [0, -1], [1, 1], [1, -1]] as const);
          for (let si = 0; si < sides.length; si++) {
            const axis = sides[si][0], sgn = sides[si][1];
            const into = (axis ? pa.vy : pa.vx) * sgn, now1 = (axis ? a.vy : a.vx) * sgn;
            if (into < KNOCK.wall || now1 > into * 0.25) continue;
            /* the tile just past the ball's edge that way, from where it is now (it bounced off it) */
            const ex = axis ? a.x : a.x + sgn * (a.r + 0.15 + into * DT * gap), ey = axis ? a.y + sgn * (a.r + 0.15 + into * DT * gap) : a.y;
            const tx = Math.floor(ex), ty = Math.floor(ey);
            if (!solid(tx, ty)) continue;
            const key = `w:${a.id}`;
            if (now - (this.at.get(key) ?? -1e9) < KNOCK.wallGapMs) continue;
            this.at.set(key, now);
            out.push({ x: axis ? a.x : a.x + sgn * a.r, y: axis ? a.y + sgn * a.r : a.y, strength: Math.min(1, into / 8), kind: 'wall', tx, ty, id: a.id, ...(isMarsId(a.id) ? { big: true } : {}) });
            break;
          }
        }
      }
    }
    if (this.at.size > 400) this.at.clear();
    /* (ALLOC_FRAME: the one map refilled, without a list of pairs and a new map an update) */
    if (ALLOC_FRAME) {
      prev.clear();
      for (let i = 0; i < balls.length; i++) prev.set(balls[i].id, balls[i]);
    } else this.prev = new Map(balls.map((b) => [b.id, b]));
    this.prevTick = tick;
    return out;
  }
}
