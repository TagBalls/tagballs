/* Light trails (shared/modes.ts): every ball leaves a trail that pops anyone who touches it (its own fresh end aside)
 for a few seconds. Shared by the room and the browser's prediction, so both build the very same trails.

 Sync, and why nothing extra goes on the wire: a trail is the ball's own positions, taken every TRAIL.every ticks from
 the start of the round, as f32 (Math.fround). The snapshot of that tick carries exactly those f32 positions, so the
 browser builds the same points from snapshots; between snapshots it adds its predicted ones and throws them away at
 the next. A browser that missed a snapshot asks for the points again (ClientMsg 'mode'). */

export const TRAIL = {
  /* a point every 3 ticks (20 a second) */
  every: 3,
  /* the trail's half width, in tiles: a ball pops when its edge comes this close to the line */
  half: 0.11,
  /* your own trail can't pop you within this much path behind your ball (tiles) */
  fresh: 1.4,
  /* two points further apart than this are a jump (a portal): the trail breaks there */
  jump: 1.6,
  /* ticks everyone holds still before a round's go, and the pause after a round */
  hold: 2 * 60,
  gap: 150,
  /* round pressure: this long into a round, trails stop fading (nothing laid from then on goes away), so the floor
     fills up and a round always ends */
  stay: 15 * 60,
} as const;

/* a round's trail life at tick t: the setting, plus every tick past TRAIL.stay into the round, so a point laid in the
   last `life` ticks before then, or later, never expires. Grows one tick a tick: a point that has gone stays gone. */
export const trailLifeAt = (st: { start: number; life: number }, t: number) => st.life + Math.max(0, t - st.start - TRAIL.stay);
/* trails have stopped fading */
export const trailsStay = (st: { start: number }, t: number) => t - st.start >= TRAIL.stay;

/* is tick t one whose points count: the round is on (or it ended on that very tick: the room takes that tick's points
   before it sees the round is over) */
export function trailsLive(st: { phase: 'go' | 'gap'; start: number; until: number }, t: number) {
  return st.phase === 'go' ? t >= st.start : t <= st.until - TRAIL.gap;
}

/* a point: where (f32), the tick it was taken, and whether the trail breaks just before it */
export interface TrailPt { x: number; y: number; t: number; brk: boolean }

/* is tick t a sampling tick of a round that started at `start` */
export const trailSampleTick = (t: number, start: number) => t >= start && (t - start) % TRAIL.every === 0;

/* one more point for this ball */
export function trailAdd(list: TrailPt[], x: number, y: number, t: number) {
  const fx = Math.fround(x), fy = Math.fround(y);
  const last = list[list.length - 1];
  list.push({ x: fx, y: fy, t, brk: !last || Math.hypot(fx - last.x, fy - last.y) > TRAIL.jump });
}

/* drop points that can no longer be part of a live segment (the segment from p[i] to p[i + 1] is live while p[i] is) */
export function trailPurge(list: TrailPt[], t: number, life: number, keep = 0) {
  let n = 0;
  while (n < list.length - 1 - keep && list[n + 1].t + life <= t) n++;
  if (n) list.splice(0, n);
  return n;
}

/* the segment p[i-1] → p[i] exists (no break) and is still solid at tick t */
const live = (a: TrailPt, b: TrailPt, t: number, life: number) => !b.brk && a.t + life > t;

/* distance squared from (x, y) to the segment a-b */
function segDist2(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let k = l2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
  k = k < 0 ? 0 : k > 1 ? 1 : k;
  const ex = ax + dx * k - x, ey = ay + dy * k - y;
  return ex * ex + ey * ey;
}

/* A list of points read as one: a base list and an optional overlay after it (prediction's own points). */
export interface PtSeq { n: number; at(i: number): TrailPt }
export const seqOf = (a: TrailPt[], b?: TrailPt[]): PtSeq => (b?.length ? { n: a.length + b.length, at: (i) => (i < a.length ? a[i] : b[i - a.length]) } : { n: a.length, at: (i) => a[i] });

/* Whose trail ball `id` at (x, y), radius r, touches at tick t (null: nobody's). Its own trail counts only further
   back than TRAIL.fresh along its path from the ball. */
export function trailHit(owners: Iterable<[number, PtSeq]>, id: number, x: number, y: number, r: number, t: number, life: number): number | null {
  const reach = r + TRAIL.half, reach2 = reach * reach;
  for (const [owner, s] of owners) {
    const n = s.n;
    if (n < 2) continue;
    let i = n - 1;
    if (owner === id) {
      /* walk back from the ball: path length to each segment's newer end */
      let p = s.at(n - 1);
      let acc = Math.hypot(x - p.x, y - p.y);
      while (i >= 1 && acc < TRAIL.fresh) {
        const a = s.at(i - 1);
        if (!p.brk) acc += Math.hypot(p.x - a.x, p.y - a.y);
        p = a;
        i--;
      }
    }
    for (; i >= 1; i--) {
      const b = s.at(i), a = s.at(i - 1);
      if (!live(a, b, t, life)) {
        if (a.t + life <= t) break;
        continue;
      }
      /* (a quick box test first) */
      if (x < Math.min(a.x, b.x) - reach || x > Math.max(a.x, b.x) + reach || y < Math.min(a.y, b.y) - reach || y > Math.max(a.y, b.y) + reach) continue;
      if (segDist2(x, y, a.x, a.y, b.x, b.y) < reach2) return owner;
    }
  }
  return null;
}

export function trailUnflat(flat: readonly number[]): TrailPt[] {
  const out: TrailPt[] = [];
  for (let i = 0; i + 3 < flat.length; i += 4) out.push({ x: Math.fround(flat[i]), y: Math.fround(flat[i + 1]), t: flat[i + 2], brk: !!flat[i + 3] });
  return out;
}

