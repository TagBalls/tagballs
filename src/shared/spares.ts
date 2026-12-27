import { ruleValue, type Rules } from './rules';
import { readObjects } from './objects';
import type { MapDef } from './map';

const SPARE_MAX = 8;

/* spare balls each team gets in a game with these rules (0: none) */
const sparesPerTeam = (r: Rules | undefined) => Math.max(0, Math.min(SPARE_MAX, Math.round(ruleValue(r, 'spares') || 0)));

/* Map balls (free objects of kind 'ball', shared/objects.ts): balls a map maker placed, red, blue or neutral (team 0).
   They are spare balls with a home: the room makes one for each in any game on that map (Room.syncMapBalls), and one
   comes back at its own spot after a pop. Red and blue ones play by their team's flag rules and are taken over by
   that team, like spares. A neutral one is on nobody's team: it pops nobody, but anyone can pop it while it holds a
   flag (the touch rules as for an enemy carrier); it grabs only the neutral flag and caps nothing; anyone can take it
   over, but not while carrying a flag (the flag stays with the ball you leave). Public maps never have any (no
   rotation or Quick Play map does), and they don't make a game custom: they're part of the map. */
interface MapBall { x: number; y: number; l: number; team: 0 | 1 | 2 }
const BALLS = new WeakMap<object, MapBall[]>();
function mapBallsOf(def: Pick<MapDef, 'objects' | 'tiles' | 'layers'> | null | undefined): MapBall[] {
  if (!def?.objects?.length) return [];
  const hit = BALLS.get(def);
  if (hit) return hit;
  const out = readObjects(def).filter((o) => o.kind === 'ball').map((o): MapBall => ({ x: o.x, y: o.y, l: o.layer ?? 0, team: o.params?.team === 1 || o.params?.team === 2 ? o.params.team : 0 }));
  BALLS.set(def, out);
  return out;
}

/* does the Switch ball key (Z) do anything in this game: spare balls (custom games), or a map with balls */
export const canSwitchBalls = (isPrivate: boolean, rules: Rules | undefined, def: Pick<MapDef, 'objects' | 'tiles' | 'layers'> | null | undefined) =>
  (isPrivate && sparesPerTeam(rules) > 0) || mapBallsOf(def).length > 0;
