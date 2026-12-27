/* Mini-games, group K (shared/minis/types.ts): Knockout as one round, the main mode's rules (shared/knock.ts) on Halo.
 The rules and bots: server/minis/groupK.ts (with server/knockKit.ts); the browser part: game/modes/knock.ts. Shown
 only while KNOCK_LIVE. */
import type { MapDef } from '../map';
import type { MiniDef } from './types';
import { KNOCK_MINI } from '../knock';
import { KNOCK_LIVE } from '../knockLive';
import { KNOCK_MINI_MAP_ID, knockMiniMap } from '../maps/knock';
import { lazyList } from '../maps/lazy';

export const K_MINIS: MiniDef[] = [
  {
    id: KNOCK_MINI,
    name: 'Knockout',
    rule: 'Knock the others off. Last ball on wins.',
    learn: 'A platform over the void. Roll off the edge and you drop out. Hold Space to go heavy and shove, Shift to rope onto a post, F to shoot knockback arrows. Last ball on wins.',
    teams: false,
    secs: 60,
    map: KNOCK_MINI_MAP_ID,
    players: '2 to 12 players',
    ...(KNOCK_LIVE ? {} : { hidden: true }),
  },
];

export const K_MAPS: MapDef[] = lazyList(() => [knockMiniMap()]);
