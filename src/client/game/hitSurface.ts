import { BOUNCY_CODE, MAT_CODE, METAL_CODE } from '../../shared/map';

type WallSound = 'rubber' | 'metal' | 'wall';

/* the materials that throw a ball back: rubber and bouncy */
const isBoingMat = (code: number) => code === MAT_CODE.rubber || code === BOUNCY_CODE;

/* the material code at a hit: `own` is the contact's own (its code and 1, 0 when it has none: RsPred.contacts), else the
   map's at tile (tx, ty), 0 off the map */
export function hitMat(m: { w: number; h: number; mat: Uint8Array } | null | undefined, tx: number, ty: number, own = 0): number {
  if (own > 0) return own - 1;
  if (!m || tx < 0 || ty < 0 || tx >= m.w || ty >= m.h) return 0;
  return m.mat[ty * m.w + tx];
}
export function wallSound(code: number): WallSound {
  return isBoingMat(code) ? 'rubber' : code === METAL_CODE ? 'metal' : 'wall';
}

/* a prop's (shared/simData/contraptions.ts Contraption): a trampoline's pad and a rubber or bouncy prop boing */
export function propBoings(c: { kind: string; mat?: string } | undefined): boolean {
  return !!c && (c.kind === 'tramp' || c.mat === 'rubber' || c.mat === 'bouncy');
}
/* the prop whose pose is nearest (x, y) within `reach` tiles (a prop body's place, RsPred.contacts), its index or -1 */
export function propNear(poses: readonly { x: number; y: number }[] | undefined, x: number, y: number, reach = 0.5): number {
  let best = -1, bd = reach;
  if (!poses) return -1;
  for (let i = 0; i < poses.length; i++) {
    const d = Math.hypot(poses[i].x - x, poses[i].y - y);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
