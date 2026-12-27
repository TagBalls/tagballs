/* Boostball's layout rules both sides read (shared/minis/groupH.ts): where the ball starts, each team's goal and the
 kickoff spots, from any map with the game's pieces (a 'ball' mark, else the middle; goals from the end zones), and the
 kickoff's timing. */
import { TEAM_BLUE, TEAM_RED } from './constants';
import type { MapDef, ParsedMap } from './map';
import { marksOf } from './minis/marks';

type Pt = { x: number; y: number };

/* where the ball starts: the map's ball spot (Mode pieces), else the middle */
/* the big ball's radius in tiles (2.7 across; here so pages can draw it without the physics: shared/boostball.ts BB) */
export const BB_RADIUS = 1.35;
export function bbSpot(def: Pick<MapDef, 'marks'> | null | undefined, w: number, h: number): Pt {
  const m = marksOf(def, 'ball')[0];
  return m ? { x: m.x, y: m.y } : { x: w / 2, y: h / 2 };
}
/* each team's goal: the middle of its end zone tiles (red 1, blue 2) */
export function bbGoals(map: ParsedMap): { 1: Pt; 2: Pt } {
  const mid = (team: number): Pt => {
    const zs = map.features.filter((f) => f.type === 'endzone' && f.team === team);
    if (!zs.length) return { x: team === TEAM_RED ? 2 : map.w - 2, y: map.h / 2 };
    return { x: zs.reduce((a, f) => a + f.cx, 0) / zs.length, y: zs.reduce((a, f) => a + f.cy, 0) / zs.length };
  };
  return { 1: mid(TEAM_RED), 2: mid(TEAM_BLUE) };
}

