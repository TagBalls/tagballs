
/* (blendBall) a ball that moved further than this between two snapshots (tiles) jumped: a portal, a respawn */
const BLEND_JUMP = 3;
/* the snapshots the gap is read over */
const GAP_OVER = 8;

/* the median gap in ticks between the last GAP_OVER snapshots; 1 with fewer than two */
export function snapGap(snaps: readonly { tick: number }[]): number {
  const n = snaps.length;
  if (n < 2) return 1;
  const g: number[] = [];
  for (let i = Math.max(1, n - GAP_OVER); i < n; i++) g.push(snaps[i].tick - snaps[i - 1].tick);
  g.sort((a, b) => a - b);
  return Math.max(1, g[g.length >> 1]);
}

/* on for a watching page whose snapshots come every second tick or slower */
export const blendOn = (watching: boolean, gap: number) => watching && gap >= 2;

/* the tick drawn: the newest the clock expects, less one snapshot interval */
export const blendTick = (newest: number, gap: number) => newest - gap;

/* the two snapshots either side of tick `rt` and how far between them (0 to 1). Before the oldest: the oldest; past the
   newest (a late snapshot): the newest as it is, never run on */
export function blendPair<S extends { tick: number }>(snaps: readonly S[], rt: number): { a: S; b: S; t: number } | null {
  const n = snaps.length;
  if (!n) return null;
  const last = snaps[n - 1];
  if (rt >= last.tick) return { a: last, b: last, t: 0 };
  if (rt <= snaps[0].tick) return { a: snaps[0], b: snaps[0], t: 0 };
  let i = n - 2;
  while (i > 0 && snaps[i].tick > rt) i--;
  const a = snaps[i], b = snaps[i + 1], span = b.tick - a.tick;
  return { a, b, t: span > 0 ? Math.max(0, Math.min(1, (rt - a.tick) / span)) : 1 };
}

interface BlendBall {
  x: number;
  y: number;
  z?: number;
  flags: number;
}
/* where ball `sb` (newer) is drawn `t` of the way from `sa` (older; none: it just came), and which one to take the
   rest from: a jump or a pop or respawn between them (alive bit `alive` changed) shows the nearer one as it is */
export function blendBall<B extends BlendBall>(sa: B | undefined, sb: B, t: number, alive: number, out: { x: number; y: number; z: number; src: B | null }) {
  if (!sa || sa === sb) {
    out.x = sb.x;
    out.y = sb.y;
    out.z = sb.z ?? 0;
    out.src = null;
    return out;
  }
  const dx = sb.x - sa.x, dy = sb.y - sa.y;
  if (dx * dx + dy * dy > BLEND_JUMP * BLEND_JUMP || (sa.flags & alive) !== (sb.flags & alive)) {
    const s = t < 0.5 ? sa : sb;
    out.x = s.x;
    out.y = s.y;
    out.z = s.z ?? 0;
    out.src = s;
    return out;
  }
  out.x = sa.x + dx * t;
  out.y = sa.y + dy * t;
  out.z = (sa.z ?? 0) + ((sb.z ?? 0) - (sa.z ?? 0)) * t;
  out.src = null;
  return out;
}
