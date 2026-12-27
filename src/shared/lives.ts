import type { MapDef } from './map';
import { marksOf } from './minis/marks';

/* GameState.lives: lives left per player id (0: out); got: the extra life pieces taken now (their index among the
   map's 'life' marks); max: what everyone started with, for the HUD */
export interface LivesState {
  n: Record<number, number>;
  max: number;
  got?: number[];
}

/* out of lives (the browser watches like a spectator) */
export const livesOut = (l: LivesState | undefined, id: number) => !!l && !!id && l.n[id] === 0;

/* the extra life pieces on a map, in order (their index is the wire's) */
const lifeSpots = (def: Pick<MapDef, 'marks'> | null | undefined) => marksOf(def, 'life');

/* the pieces showing now: the map's, less the taken ones */
export function lifeSpotsShown(def: Pick<MapDef, 'marks'> | null | undefined, l: LivesState | undefined) {
  if (!l) return [];
  const got = new Set(l.got ?? []);
  return lifeSpots(def).flatMap((m, i) => (got.has(i) ? [] : [{ x: m.x, y: m.y }]));
}
