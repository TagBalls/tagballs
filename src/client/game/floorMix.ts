import { isLayered, isPlaneLayer, stairsOf, type Stair } from '../../shared/mapLayers';
import type { ParsedMap } from '../../shared/map';

export interface FloorMix { o: number; a: number }

const STAIRS = new WeakMap<ParsedMap, Stair[]>();
function stairsFor(m: ParsedMap) {
  let s = STAIRS.get(m);
  if (!s) STAIRS.set(m, (s = stairsOf(m).filter((q) => !isPlaneLayer(m, q.l) && !isPlaneLayer(m, q.l + 1))));
  return s;
}

/* the ball (x, y) on floor V */
export function floorMix(m: ParsedMap, V: number, x: number, y: number): FloorMix | null {
  if (!isLayered(m) || isPlaneLayer(m, V)) return null;
  for (const s of stairsFor(m)) {
    if (s.l !== V && s.l !== V - 1) continue;
    /* across the stair: inside its own width; along it: -0.5 at its foot, 0.5 at its top */
    const side = s.dx ? y - s.y : x - s.x;
    if (side < 0 || side > 1) continue;
    const along = (x - s.x - 0.5) * s.dx + (y - s.y - 0.5) * s.dy;
    if (along < -0.5 || along > 0.5) continue;
    const up = along + 0.5;
    /* yours is the lower floor until the middle line, the upper one after it */
    const a = s.l === V ? up : 1 - up;
    return a > 0.01 ? { o: s.l === V ? s.l + 1 : s.l, a } : null;
  }
  return null;
}
