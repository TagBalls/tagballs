/* (site only: the Worker's key routes and the ops key's gate, never a room's bundle) */
import { networkOf } from '../shared/network';

const D = 4;
const W = 4096;
const WINDOW_S = 600;

/* the three keys a try counts under: the network (networkOf) and two wider prefixes */
function netLevels(ip: string): [string, string, string] {
  const n = networkOf(ip);
  if (!n) return ['none', 'none:2', 'none:3'];
  if (n.includes(':')) {
    const g = n.split(':');
    return [`6/64:${n}`, `6/48:${g.slice(0, 3).join(':')}`, `6/32:${g.slice(0, 2).join(':')}`];
  }
  const q = n.split('.');
  if (q.length !== 4) return [`x:${n}`, `x:${n}:2`, `x:${n}:3`];
  return [`4/32:${n}`, `4/24:${q.slice(0, 3).join('.')}`, `4/16:${q.slice(0, 2).join('.')}`];
}

function fnv(s: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/* MurmurHash3's 32-bit finalizer: every input bit flips each output bit with probability about 1/2. The two FNV-1a
   hashes of one key share their prime, so they move together: unmixed, a + b took 9,271 values over 65,536 /64s of
   one /48, and row 1 reached 3,724 of its 4,096 cells for them */
function fmix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export class TrySketch {
  private n = new Uint16Array(D * W);
  /* the clock window each cell's count is in (floor(s / 600)) */
  private win = new Uint32Array(D * W);
  constructor(readonly limits: readonly [number, number, number] = [10, 30, 100]) {}
  private cells(key: string): number[] {
    const a = fmix(fnv(key, 0x811c9dc5));
    const b = fmix(fnv(key, 0x9747b28c)) | 1;
    const out: number[] = [];
    for (let i = 0; i < D; i++) out.push(i * W + (Math.imul((a + Math.imul(i, b)) >>> 0, 0x9e3779b1) >>> 20));
    return out;
  }
  private count(key: string, w: number): number {
    let m = Infinity;
    for (const c of this.cells(key)) m = Math.min(m, this.win[c] === w ? this.n[c] : 0);
    return m;
  }
  /* whether this address's network, or a wider prefix, is at its limit in this clock window */
  over(ip: string, now = Date.now()): boolean {
    const w = Math.floor(now / 1000 / WINDOW_S);
    return netLevels(ip).some((k, i) => this.count(k, w) >= this.limits[i]);
  }
  /* one try, under all three keys */
  add(ip: string, now = Date.now()) {
    const w = Math.floor(now / 1000 / WINDOW_S);
    for (const k of netLevels(ip))
      for (const c of this.cells(k)) {
        if (this.win[c] !== w) {
          this.n[c] = 1;
          this.win[c] = w;
        } else if (this.n[c] < 0xffff) this.n[c]++;
      }
  }
  static readonly bytes = D * W * 6;
}
