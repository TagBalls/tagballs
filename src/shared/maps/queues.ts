/* Quick Play's queues and their labels (shared/maps/index.ts re-exports them): apart from the built-in maps, so pages
   that only need a mode's name don't load every map (client/lib/builtinMaps.ts). */
import type { MapDef } from '../map';
import { KNOCK_LIVE } from '../knockLive';
import { BOOST_LIVE } from '../boostLive';
import { CAPTURE_LABEL, CAPTURE_LIVE, FLAG_KIND_LABEL } from '../captureLive';

/* Quick Play queues: pick a mode and you only meet games of that mode. Gravity maps are their own queue. Duel is
   1 v 1 on DUEL_MAPS (Duel by zrw, a neutral flag map; a map's own queueOf stays its own). */
export type Queue = 'any' | 'ctf' | 'nf' | 'duel' | 'ofm' | 'egg6' | 'rally' | 'gravity' | 'egg' | 'race' | 'hang' | 'infect' | 'trails' | 'disc' | 'mini' | 'knock' | 'boost';
/* Quick Play offers capture the flag, neutral flag and duels for now; rally, gravity and eggball maps stay playable in private games */
export const QUEUES: Queue[] = ['any', 'ctf', 'nf', 'duel', 'ofm', 'egg', 'egg6', ...(KNOCK_LIVE ? (['knock'] as Queue[]) : []), ...(BOOST_LIVE ? (['boost'] as Queue[]) : []), 'mini'];
/* (capture the flag as one line, shared/captureLive.ts: a flag map's mode is Capture with its kind, "Capture the flag (one flag)"; the line itself is
   just Capture the flag, lineLabel) */
const flagLabel = (k: 'ctf' | 'nf') => `${CAPTURE_LABEL} (${FLAG_KIND_LABEL[k].toLowerCase()})`;
export const QUEUE_LABEL: Record<Queue, string> = { any: 'Any mode', ctf: CAPTURE_LIVE ? flagLabel('ctf') : 'Capture the flag', nf: CAPTURE_LIVE ? flagLabel('nf') : 'Neutral flag', duel: 'Duel', ofm: 'OFM', egg6: 'Ranked Eggball', rally: 'Rally', gravity: 'Gravity', egg: 'Eggball', race: 'Race', hang: 'Hangout', infect: 'Infection', trails: 'Light trails', disc: 'Frisbee', mini: 'Mini-games', knock: 'Knockout', boost: 'Boostball' };
export const isQueue = (q: string | null | undefined): q is Queue => !!q && (QUEUES as string[]).includes(q);
export function lineOf<T extends string | null | undefined>(q: T): T {
  return (CAPTURE_LIVE && q === 'nf' ? 'ctf' : q) as T;
}
/* a Quick Play line's name, as players pick it: Capture the flag for both flag lines, else its label */
export const lineLabel = (q: Queue): string => (CAPTURE_LIVE && lineOf(q) === 'ctf' ? CAPTURE_LABEL : QUEUE_LABEL[q]);
/* the lines players pick from (mode chips, a group's Play together): QUEUES less the ones folded into another */
export const PICK_QUEUES: Queue[] = QUEUES.filter((q) => lineOf(q) === q);
export const queueOf = (def: MapDef): Exclude<Queue, 'any' | 'duel' | 'ofm' | 'egg6' | 'boost'> => (def.gravity ? 'gravity' : def.mode);
