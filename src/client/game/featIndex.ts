import type { Feature } from '../../shared/map';

const BUCKET = 8;

interface Ix {
  n: number;
  bw: number;
  bh: number;
  /* the pieces of bucket k: list[start[k] .. start[k + 1]), ascending */
  start: Int32Array;
  list: Int32Array;
  mark: Uint8Array;
}

const kept = new WeakMap<Feature[], Ix>();
/* the visited indices, ascending (grown as needed) */
export let featOut = new Int32Array(256);

function build(feats: Feature[]): Ix {
  let mx = 0, my = 0;
  for (const f of feats) { if (f.cx > mx) mx = f.cx; if (f.cy > my) my = f.cy; }
  const bw = Math.max(1, Math.floor(mx / BUCKET) + 1), bh = Math.max(1, Math.floor(my / BUCKET) + 1);
  const cnt = new Int32Array(bw * bh + 1);
  const at = new Int32Array(feats.length);
  for (let i = 0; i < feats.length; i++) {
    const f = feats[i];
    const bx = Math.min(bw - 1, Math.max(0, Math.floor(f.cx / BUCKET))), by = Math.min(bh - 1, Math.max(0, Math.floor(f.cy / BUCKET)));
    at[i] = by * bw + bx;
    cnt[at[i] + 1]++;
  }
  for (let k = 1; k <= bw * bh; k++) cnt[k] += cnt[k - 1];
  const start = cnt.slice();
  const list = new Int32Array(feats.length);
  for (let i = 0; i < feats.length; i++) list[cnt[at[i]]++] = i;
  return { n: feats.length, bw, bh, start, list, mark: new Uint8Array(feats.length) };
}

export function visitFeats(feats: Feature[], x0: number, y0: number, x1: number, y1: number): number {
  let ix = kept.get(feats);
  if (!ix || ix.n !== feats.length) kept.set(feats, (ix = build(feats)));
  const { bw, bh, start, list, mark } = ix;
  /* (clamped: a piece past the map's edge sits in the edge bucket, which a view past that edge also visits) */
  const bx0 = Math.min(bw - 1, Math.max(0, Math.floor(x0 / BUCKET))), bx1 = Math.min(bw - 1, Math.max(0, Math.floor(x1 / BUCKET)));
  const by0 = Math.min(bh - 1, Math.max(0, Math.floor(y0 / BUCKET))), by1 = Math.min(bh - 1, Math.max(0, Math.floor(y1 / BUCKET)));
  let lo = feats.length, hi = -1, c = 0;
  for (let by = by0; by <= by1; by++) {
    for (let bx = bx0; bx <= bx1; bx++) {
      const k = by * bw + bx;
      for (let q = start[k], e = start[k + 1]; q < e; q++) {
        const i = list[q];
        mark[i] = 1;
        if (i < lo) lo = i;
        if (i > hi) hi = i;
        c++;
      }
    }
  }
  if (featOut.length < c) featOut = new Int32Array(Math.max(c, featOut.length * 2));
  let n = 0;
  for (let i = lo; i <= hi; i++) if (mark[i]) { mark[i] = 0; featOut[n++] = i; }
  return n;
}
