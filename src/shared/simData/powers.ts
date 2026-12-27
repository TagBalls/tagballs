/* The data in powers.ts that the page draws with, the editor checks with and map publish cleans with
, moved here unchanged. It imports no sim code (no Box2D, no physics step, no room);
   powers.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import { POWER, type PowerupKind } from '../constants';
import { BF_BLAST, BF_BLINK, BF_BOUNCY, BF_BRAKE, BF_DASH, BF_FREEZE, BF_GROW, BF_INVIS, BF_LIGHT, BF_MAGNET, BF_MINE, BF_OIL, BF_REPEL, BF_SHRINK, BF_SWAP } from '../protocol';

/* the flag each extra powerup shows as (Freeze Bomb also sets BF_BLAST: it works as a bomb in every other way; Shock
   is BF_BLAST alone, told apart by its action code ACT_SHOCK) */
export const PU_FLAG: Partial<Record<PowerupKind, number>> = {
  freeze: BF_FREEZE | BF_BLAST, invis: BF_INVIS, shrink: BF_SHRINK, grow: BF_GROW, light: BF_LIGHT, dash: BF_DASH, magnet: BF_MAGNET,
  repel: BF_REPEL, bouncy: BF_BOUNCY, brake: BF_BRAKE, oil: BF_OIL, mine: BF_MINE, blink: BF_BLINK, swap: BF_SWAP, shock: BF_BLAST,
};

/* how big to draw a ball with these flags */
export const sizeOf = (flags: number) => (flags & BF_SHRINK ? POWER.shrinkScale : flags & BF_GROW ? POWER.growScale : 1);
export function gpRead(w: number) {
  return { held: w & 15, pounding: w & 16 ? (w & 512 ? -1 : 1) : 0, jet: (w >> 5) & 3, airLeft: (w >> 7) & 3 };
}

/* The gravity powerups on the wire (BallSnap.gp, u16): bits 0-3 the ones held (physics.ts GP_*), bit 4 a Ground Pound
   under way and bit 9 its way (set: up, in a flip zone), bits 5-6 Jet Burst's charges, bits 7-8 Triple Jump's air jumps
   left (for the jump pips; prediction keeps your own). 0 for a ball with none. */
export function gpWire(held: number, jet: number, pounding: number, airLeft: number) {
  return (held & 15) | (pounding ? 16 : 0) | (pounding < 0 ? 512 : 0) | ((Math.min(3, Math.max(0, jet)) & 3) << 5) | ((Math.min(3, Math.max(0, airLeft)) & 3) << 7);
}
