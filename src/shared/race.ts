/* Race (shared/modes.ts): the course's math, shared by the room (crossings, respawns), bots and the browser (drawing,
 places). A course is MapDef.race.lines: line 0 is the start and finish, then the checkpoints in order. A ball crosses
 a line when its path over one tick (where it was before the step to where it is after) meets the line. */
import type { MapDef } from './map';
import type { RaceRun } from './modes';

export type Line = [number, number, number, number];

export const raceLines = (def: Pick<MapDef, 'race'> | null | undefined): Line[] => def?.race?.lines ?? [];

/* how far round the course a run is, for places: laps done, then lines passed this lap (the finish counts last), then
   who got there first */
function progressKey(run: RaceRun, lines: readonly Line[]): [number, number, number] {
  const passed = run.cp === 0 ? lines.length - 1 : run.cp - 1;
  return [run.lap, passed, -(run.t ?? run.at)];
}

/* runs in race order: finished ones by place, then the rest by how far round they are */
export function raceOrder(runs: readonly RaceRun[], lines: readonly Line[], trial = false): RaceRun[] {
  if (trial) return [...runs].sort((a, b) => (a.best ?? Infinity) - (b.best ?? Infinity) || b.lap - a.lap);
  return [...runs].sort((a, b) => {
    if (a.place || b.place) return (a.place ?? Infinity) - (b.place ?? Infinity);
    const ka = progressKey(a, lines), kb = progressKey(b, lines);
    return kb[0] - ka[0] || kb[1] - ka[1] || kb[2] - ka[2];
  });
}
