/* When a group setting takes effect while the group's game is on (shared/groupNomLive.ts). Used by the group server
   (server/groups.ts), the custom game's room (Room.groupSettings) and the settings forms (pages/Group.tsx), so all
   three agree.

   - now: bots on or off and their level, team switching, showing in the games list, Minimum ping, and the advanced
     rules that only change timings (respawns, powerup and boost respawns, overtime): the room applies them at once
   - next game: everything that changes the game itself (the map, mode, list, time, caps, mercy, team size, flag
     reset, gravity, party, sandbox, physics and every other rule): the room keeps them and applies them when its next
     game starts (or its lobby opens again)
   - Quick Play together: every change is for the next game the leader starts
   The group itself (its name, password, public or private) changes at once, as always, and the map queue already
   reaches the game as it's edited. In the lobby (warmup) everything applies at once. */
import type { GroupPrivate } from './groups';
import type { RuleKey, Rules } from './rules';

/* the custom game settings a group hands its room (GroupPrivate without the queue, which has its own path) */
type GroupGameKey = Exclude<keyof GroupPrivate, 'queue'>;
const GROUP_GAME_KEYS: readonly GroupGameKey[] = ['mapId', 'list', 'timeLimitMin', 'capLimit', 'mercy', 'teamSize', 'bots', 'botLevel', 'flagReset', 'gravityStyle', 'listed', 'sandbox', 'rules', 'minPing', 'party', 'switching'];

/* settings safe to change mid-game */
const LIVE_KEYS: ReadonlySet<string> = new Set<GroupGameKey>(['bots', 'botLevel', 'listed', 'minPing', 'switching']);
/* advanced rules that only change timings: safe mid-game (the rest retune physics or the mode, next game) */
const LIVE_RULES: ReadonlySet<RuleKey> = new Set<RuleKey>(['respawn', 'otRespawn', 'puLength', 'puRespawn', 'puPreview', 'boostRespawn', 'bombRespawn', 'overtime', 'otJuke']);

/* the group-level choices that are for the next game too: custom game or Quick Play, its mode, Red and Blue */
export type GroupNextKey = GroupGameKey | 'mode' | 'pub' | 'vs';
export const NEXT_LABEL: Record<GroupNextKey, string> = {
  mapId: 'Map', list: 'Map list', timeLimitMin: 'Time', capLimit: 'Win at', mercy: 'Mercy', teamSize: 'Team size', bots: 'Bots', botLevel: 'Bot level',
  flagReset: 'Flag reset', gravityStyle: 'Gravity', listed: 'Games list', sandbox: 'Sandbox', rules: 'Advanced rules', minPing: 'Minimum ping', party: 'Party mode',
  switching: 'Team switching', mode: 'What to play', pub: 'Mode', vs: 'Red and Blue',
};

export const appliesNow = (key: string) => LIVE_KEYS.has(key);

/* a rules change as a patch: each changed rule's new value, null back to the default */
type RulesPatch = Partial<Record<RuleKey, number | null>>;
/* one side of a split change, as the room takes it */
export type GroupPatch = Partial<Omit<GroupPrivate, 'queue' | 'rules'>> & { rules?: RulesPatch };

function rulesPatch(before: Rules | undefined, after: Rules | undefined): RulesPatch {
  const out: RulesPatch = {};
  const a = before ?? {}, b = after ?? {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)]) as Set<RuleKey>) if (a[k] !== b[k]) out[k] = b[k] ?? null;
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/* What changed between two of a group's settings, split into what applies now and what waits for the next game.
   Keys name what changed (rules once, under 'rules', on the side or sides its rules went to). */
export function splitChange(before: GroupPrivate, after: GroupPrivate): { now: GroupPatch; next: GroupPatch; nowKeys: GroupGameKey[]; nextKeys: GroupGameKey[] } {
  const now: GroupPatch = {}, next: GroupPatch = {};
  const nowKeys: GroupGameKey[] = [], nextKeys: GroupGameKey[] = [];
  for (const k of GROUP_GAME_KEYS) {
    if (k === 'rules') {
      const p = rulesPatch(before.rules, after.rules);
      const live: RulesPatch = {}, later: RulesPatch = {};
      for (const [rk, v] of Object.entries(p) as [RuleKey, number | null][]) (LIVE_RULES.has(rk) ? live : later)[rk] = v;
      if (Object.keys(live).length) {
        now.rules = live;
        nowKeys.push('rules');
      }
      if (Object.keys(later).length) {
        next.rules = later;
        nextKeys.push('rules');
      }
      continue;
    }
    if (same(before[k], after[k])) continue;
    /* (undefined goes as null, so "off" reaches the room) */
    const v = (after[k] ?? null) as never;
    if (LIVE_KEYS.has(k)) {
      (now as Record<string, unknown>)[k] = v;
      nowKeys.push(k);
    } else {
      (next as Record<string, unknown>)[k] = v;
      nextKeys.push(k);
    }
  }
  return { now, next, nowKeys, nextKeys };
}

/* "2 changes next game" */
export const nextChip = (n: number) => `${n} ${n === 1 ? 'change' : 'changes'} next game`;
