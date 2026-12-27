import type { MapDef } from './map';
import { ruleOn, ruleValue, type Rules } from './rules';

/* a gravity race (server-rs goal.rs goal_race_room): the gravRace rule on a Reach the goal map (capture the flag or
   neutral flag with MapDef.goal); balls pass through each other and nobody tags, warmup included */
function gravRaceRoom(rules: Rules | undefined, def: { mode?: MapDef['mode']; goal?: unknown } | null | undefined): boolean {
  return ruleOn(rules, 'gravRace') && !!def?.goal && (def.mode === 'ctf' || def.mode === 'nf');
}

/* 'team': teammates pass through each other; 'enemy': enemies do; 'off': everyone does */
export type CollideMode = 'on' | 'off' | 'team' | 'enemy';
const PICKED: readonly CollideMode[] = ['on', 'on', 'off', 'team', 'enemy'];

/* A mode's own collision default (server-rs ballrules.rs mode_collide, feat mode-collide), between the map's own and on:
   Infection with hold to turn (rule infectHold), Lookalikes and Builder run. Every other mode: none, as before. */
export function modeCollide(rules: Rules | undefined, def: { mode?: MapDef['mode']; mini?: string } | null | undefined): CollideMode | null {
  if (def?.mode === 'infect' && ruleValue(rules, 'infectHold') > 0) return 'off';
  if (def?.mode === 'mini' && (def.mini === 'lookalike' || def.mini === 'builder')) return 'off';
  return null;
}

/* The game's ball collisions: the host's pick (custom games), else the map's own, else the mode's own, else on. */
export function collideMode(rules: Rules | undefined, def: (Pick<MapDef, 'collisions'> & { mode?: MapDef['mode']; goal?: unknown; mini?: string }) | null | undefined): CollideMode {
  const v = ruleValue(rules, 'collide');
  if (v > 0) return PICKED[v] ?? 'on';
  /* a Race map's Time trial (shared/modes.ts) and a gravity race (gravRaceRoom): nobody bumps anybody */
  if (def?.mode === 'race' && ruleValue(rules, 'raceStyle') === 2) return 'off';
  if (gravRaceRoom(rules, def)) return 'off';
  const m = def?.collisions;
  return m === 'off' || m === 'team' || m === 'enemy' ? m : (modeCollide(rules, def) ?? 'on');
}
/* a public game's (no host rules): the mode's own default, else on (ballrules.rs Room::collide_mode) */
export const publicCollideMode = (def: { mode?: MapDef['mode']; mini?: string } | null | undefined): CollideMode => modeCollide(undefined, def) ?? 'on';

/* Stomp (server-rs stomp.rs): the host's pick (rules.ts STOMP_NAMES: Map default, Off, Pop, Bounce only), else the map's own
   (MapDef.stomp 1 Pop, 2 Bounce only), else off. Custom games on gravity maps only: the caller checks both. */
export function stompMode(rules: Rules | undefined, def: Pick<MapDef, 'stomp'> | null | undefined): 'off' | 'pop' | 'bounce' {
  const v = ruleValue(rules, 'stomp');
  if (v === 1) return 'off';
  if (v === 2) return 'pop';
  if (v === 3) return 'bounce';
  return def?.stomp === 1 ? 'pop' : def?.stomp === 2 ? 'bounce' : 'off';
}

/* Is tagging on in this game: the host's pick (custom games), else the map's own, else on. */
export function taggingOn(rules: Rules | undefined, def: (Pick<MapDef, 'tagging'> & { mode?: MapDef['mode']; goal?: unknown }) | null | undefined) {
  if (gravRaceRoom(rules, def)) return false;
  const v = ruleValue(rules, 'tagging');
  if (v === 1) return true;
  if (v === 2) return false;
  return def?.tagging !== false;
}

/* Free for all (custom rule 'ffa'): everyone tags everyone, teammates and their flag carriers too, by the normal
   touch rules (a carrier pops on any touch but their own grab shield's; a teammate who pops your carrier returns the
   flag, or in neutral flag takes it, as an enemy would). Only touches change: bombs, Freeze and Shock still hit
   enemies only. The room (Room.touch) and prediction (client.ts predictTags) read it the same way. */
export const ffaOn = (rules: Rules | undefined) => ruleOn(rules, 'ffa');

/* A map made for mini games: it turns collisions or tagging off by default. Public games never play one. */
/* (the map's own collisions only: a mode's default doesn't make a map custom only, ballrules.rs custom_only_map) */
export const isMiniGameMap = (def: Pick<MapDef, 'collisions' | 'tagging'> | null | undefined) => !!def && (collideMode(undefined, { collisions: def.collisions }) !== 'on' || !taggingOn(undefined, def));
export const hasMapBalls = (def: Pick<MapDef, 'objects'> | null | undefined) => !!def?.objects?.some((o) => o.kind === 'ball');
/* a map public games never play: a mini-game map or one with map balls */
/* (and maps with abilities, shared/abilities.ts: public games never play them) */
/* (and Boost maps, shared/boost.ts: public games don't have it) */
export const customOnlyMap = (def: (Pick<MapDef, 'collisions' | 'tagging' | 'objects'> & { abilities?: MapDef['abilities']; boost?: boolean }) | null | undefined) => isMiniGameMap(def) || hasMapBalls(def) || !!def?.abilities || !!def?.boost;

/* the map defaults as saved: only the values that change something */
export const cleanCollisions = (v: unknown): MapDef['collisions'] => (v === 'off' || v === 'team' || v === 'enemy' ? v : undefined);
export const cleanTagging = (v: unknown): MapDef['tagging'] => (v === false ? false : undefined);

/* the lobby and HUD tags: what this game plays differently */
export function ballRulesTags(rules: Rules | undefined, def: Pick<MapDef, 'collisions' | 'tagging'> | null | undefined): string[] {
  const out: string[] = [];
  const c = collideMode(rules, def);
  if (c === 'off') out.push('No collisions');
  else if (c === 'team') out.push('Teammates pass through');
  else if (c === 'enemy') out.push('Enemies pass through');
  if (!taggingOn(rules, def)) out.push('No tagging');
  else if (ffaOn(rules)) out.push('Free for all');
  return out;
}
