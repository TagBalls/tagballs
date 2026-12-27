/* The 2D minimap (game/minimap2d.ts): when it shows and which balls it may show. Shared so the editor, the lobby and
   the tests read the same rules as the game.

 When it shows, first match wins:
   1. the player's setting Never: hidden;
   2. the custom game's rule (host): On or Off;
   3. the player's setting Always: shown;
   4. the map's own setting (MapDef.minimap): on or off;
   5. the mode: on in Race and on Reach the goal and course maps, off elsewhere.
 Which balls: in races and the other non-competitive modes (Hangout, Reach the goal), and for spectators, everyone;
 elsewhere only the balls within your fair view (the 2D view's 32 × 20 tiles), as the 3D minimap. */
import type { MapDef } from './map';
import { goalOn } from './goal';
import { ruleValue, type Rules } from './rules';

export type MinimapPref = 'auto' | 'always' | 'never';
export type MinimapSize = 'small' | 'medium';
export const MINIMAP_PREF_LABEL: Record<MinimapPref, string> = { auto: 'Auto', always: 'Always', never: 'Never' };
export const MINIMAP_SIZE_LABEL: Record<MinimapSize, string> = { small: 'Small', medium: 'Medium' };

/* the mode's own default: Race, Reach the goal, and maps their maker marked as a course (timed runs) */
export const minimapByMode = (def: Pick<MapDef, 'mode' | 'goal' | 'timedRuns'> | null | undefined): boolean =>
  !!def && (def.mode === 'race' || goalOn(def) || def.timedRuns?.kind === 'course');

interface MinimapWho {
  /* the player's setting (missing: Auto) */
  pref?: MinimapPref;
  /* the game's custom rules (missing: none, as in public games) */
  rules?: Rules;
  def: Pick<MapDef, 'mode' | 'goal' | 'timedRuns' | 'minimap'> | null | undefined;
}

/* does the minimap show (the precedence above) */
export function minimapOn(o: MinimapWho): boolean {
  if (o.pref === 'never') return false;
  const rule = ruleValue(o.rules, 'minimap');
  if (rule === 1) return true;
  if (rule === 2) return false;
  if (o.pref === 'always') return true;
  if (typeof o.def?.minimap === 'boolean') return o.def.minimap;
  return minimapByMode(o.def);
}

/* every ball shows, not only those in the fair view: races and the other non-competitive modes, spectators, and an
   arena everyone sees whole (Knockout) */
export const minimapSeesAll = (def: Pick<MapDef, 'mode' | 'goal'> | null | undefined, spectating: boolean, arena = false): boolean =>
  spectating || arena || !!def && (def.mode === 'race' || def.mode === 'hang' || goalOn(def));

/* the fair view round the ball you play (render.ts resize: 32 × 20 tiles at most, plus a ball's width), as the 3D
   views' FAIR_X / FAIR_Y */
const FAIR_X = 17, FAIR_Y = 11;
export const inFairView = (dx: number, dy: number) => Math.abs(dx) <= FAIR_X && Math.abs(dy) <= FAIR_Y;

/* the map setting as saved: on or off, or nothing (the mode's default) */
export const cleanMinimap = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
