import type { MapDef } from './map';
import { ruleValue, type Rules } from './rules';
import { WALL_JUMP_LIVE } from './wallJumpLive';

/* Is wall jump on in this game? The host's rule, else the map's setting (on unless MapDef.wallJump is false); gravity
   maps only, never a mini-game's or an arena with a ceiling. Public games pass no rules: the map's. */
export function wallJumpOn(rules: Rules | undefined, def: Pick<MapDef, 'mode' | 'shell' | 'gravity' | 'wallJump'> | null | undefined): boolean {
  if (!WALL_JUMP_LIVE || !def || !def.gravity || def.mode === 'mini' || def.shell) return false;
  const v = rules ? ruleValue(rules, 'wallJump') : 0;
  if (v === 1) return true;
  if (v === 2) return false;
  return def.wallJump !== false;
}

/* The Wall Jump powerup's name and line while the rule is on (Wall stick), else null (its own) */
export const WALL_STICK = { name: 'Wall stick', desc: 'Push into a wall in the air to hang on it.' } as const;
