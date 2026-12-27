import { PHYS } from '../../shared/constants';
import { isSolidChar, type ParsedMap } from '../../shared/map';
import { layerView } from '../../shared/mapLayers';
import { piecesOf } from '../../shared/simData/pieces';

/* how long a lost contact still counts (ms): a bump's hop, never a jump */
const ROLL_HOLD_MS = 40;
/* touchGuess: how close (tiles, ball surface to the wall or track) counts as touching */
const GAP = 0.06;

/* Does a ball of radius r at (x, y) on floor fl sit right against a full wall tile or a loop's track? */
function touchGuess(map: ParsedMap, x: number, y: number, r: number = PHYS.ballRadius, fl = 0): boolean {
  const v = layerView(map, fl);
  const cx = Math.floor(x), cy = Math.floor(y);
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const gx = cx + dx, gy = cy + dy;
    if (!isSolidChar(v.grid[gy]?.[gx])) continue;
    const qx = Math.max(gx, Math.min(gx + 1, x)), qy = Math.max(gy, Math.min(gy + 1, y));
    if (Math.hypot(x - qx, y - qy) < r + GAP) return true;
  }
  for (const L of piecesOf(map)?.loops ?? []) {
    if ((L.fl ?? 0) !== fl) continue;
    if (Math.abs(Math.hypot(x - L.cx, y - L.cy) - (L.R - r)) < GAP) return true;
  }
  return false;
}

/* Each ball's last touch, for the hold. on(): touching now, or within ROLL_HOLD_MS of the last touch. */
export class Footing {
  private last = new Map<number, number>();
  on(id: number, touching: boolean, now: number): boolean {
    if (touching) {
      this.last.set(id, now);
      return true;
    }
    const t = this.last.get(id);
    return t !== undefined && now - t >= 0 && now - t < ROLL_HOLD_MS;
  }
  clear() {
    this.last.clear();
  }
}

/* Can ball b roll now (Play.tsx, for the grit and the seam ticks)? Top-down (map not a gravity map): always. Gravity:
   `touching` (the stepped world's contacts; null: none known, so touchGuess), held over ROLL_HOLD_MS. */
export function onSurface(map: ParsedMap | null, footing: Footing, b: { id: number; x: number; y: number; r?: number; fl?: number }, touching: boolean | null, now: number): boolean {
  if (!map?.gravity) return true;
  return footing.on(b.id, touching ?? touchGuess(map, b.x, b.y, b.r, b.fl ?? 0), now);
}
