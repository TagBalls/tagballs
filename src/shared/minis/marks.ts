/* Mode pieces (MapDef.marks): spots a mini-game reads from the map, placed in the editor's Mode pieces section (the hill
 for King of the hill, ball spots, a curling target, a hoop, cores, coin spots, pin spots, chair pads, serve spots, a
 puck spot). A game uses the kinds it lists (MiniDef.marks) and falls back to its own layout when a map has none, so
 the built-in arenas work as before. */
import type { MapDef } from '../map';

export type MarkKind = 'hill' | 'ball' | 'target' | 'hoop' | 'core' | 'coin' | 'pin' | 'pad' | 'serve' | 'puck' | 'field' | 'life' | 'boost' | 'boostbig' | 'goal' | 'prize' | 'nobuild';
/* (w, h: a Goal's box in tiles round its middle, 1 by 1 when missing; shared/goal.ts) */
export interface ModeMark { k: MarkKind; x: number; y: number; team?: 1 | 2; w?: number; h?: number }

export const MARKS: Record<MarkKind, { name: string; tip: string; color: string; team?: boolean }> = {
  hill: { name: 'Hill zone', tip: 'King of the hill: the ring moves between these spots.', color: '#ffd65a' },
  ball: { name: 'Ball spot', tip: 'Where a ball lies at the start (Keep-away, Dodgeball).', color: '#ff9a3d' },
  target: { name: 'Target', tip: 'A ring to aim for (Curling’s house), one per team.', color: '#ff5d73', team: true },
  hoop: { name: 'Hoop', tip: 'Basketball: the hoop, its rim at this spot.', color: '#ff8a1f' },
  core: { name: 'Core', tip: 'Cannon wars: the core to reach, one per team.', color: '#7cf0ff', team: true },
  coin: { name: 'Coin spot', tip: 'Gold rush: where coins appear. Reach the goal maps: a coin each player collects.', color: '#ffcf3d' },
  pin: { name: 'Pin spot', tip: 'Bowling: where a pin stands.', color: '#f4f4f4' },
  pad: { name: 'Chair pad', tip: 'Musical chairs: a chair (buttons work too).', color: '#b98cff' },
  serve: { name: 'Serve spot', tip: 'Volleyball: where the ball hangs for a serve, one per team.', color: '#9ff09b', team: true },
  puck: { name: 'Puck spot', tip: 'Hockey: where the puck starts.', color: '#e8ecf4' },
  field: { name: 'Field corner', tip: 'Memory tiles: two corners of the field the path crosses, left to right.', color: '#8fd1ff' },
  /* any map with Lives on (shared/lives.ts): roll over it for a life back */
  life: { name: 'Extra life', tip: 'Lives on: roll over it for one more life.', color: '#ff5d8a' },
  /* any top-down map with Boost on (shared/boost.ts): roll over it to fill your boost meter */
  boost: { name: 'Boost pad', tip: 'Boost on: a little boost back, again in a few seconds.', color: '#ffb23d' },
  boostbig: { name: 'Big boost pad', tip: 'Boost on: a full boost meter, back after 10 s.', color: '#ff7a1a' },
  /* Reach the goal (shared/goal.ts): touch it to beat the map. Drag to size it. */
  goal: { name: 'Goal', tip: 'Reach the goal: touch it to beat the map. Drag to make it bigger.', color: '#5fe08a' },
  /* Builder run (shared/minis/groupN.ts): a prize to grab before the exit, and a box no piece may be built in or near */
  prize: { name: 'Prize spot', tip: 'Builder run: grab a prize, then get back to the exit.', color: '#f5c542' },
  nobuild: { name: 'No-build area', tip: 'Builder run: nothing may be built in or near it. Drag to size it.', color: '#ff6b6b' },
};
export const MARKS_MAX = 120;

/* the map's marks of one kind (a team's, when asked) */
export const marksOf = (def: Pick<MapDef, 'marks'> | null | undefined, k: MarkKind, team?: number) => (def?.marks ?? []).filter((m) => m.k === k && (team === undefined || m.team === team));

/* marks as saved: known kinds, in the map, rounded, at most MARKS_MAX */
export function cleanMarks(v: unknown, w = 1000, h = 1000): ModeMark[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: ModeMark[] = [];
  for (const m of v) {
    if (!m || typeof m !== 'object') continue;
    const o = m as Record<string, unknown>;
    const k = o.k as MarkKind;
    if (!MARKS[k] || typeof o.x !== 'number' || typeof o.y !== 'number' || !Number.isFinite(o.x) || !Number.isFinite(o.y)) continue;
    if (o.x < 0 || o.y < 0 || o.x > w || o.y > h) continue;
    /* (a Goal's or no-build area's box: 0.5 to 60 tiles a side, 1 by 1 left out) */
    const side = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(0.5, Math.min(60, v)) * 100) / 100 : 1);
    const box = k === 'goal' || k === 'nobuild' ? { w: side(o.w), h: side(o.h) } : null;
    out.push({ k, x: Math.round(o.x * 100) / 100, y: Math.round(o.y * 100) / 100, ...(o.team === 1 || o.team === 2 ? { team: o.team } : {}), ...(box && box.w !== 1 ? { w: box.w } : {}), ...(box && box.h !== 1 ? { h: box.h } : {}) });
    if (out.length >= MARKS_MAX) break;
  }
  return out.length ? out : undefined;
}
