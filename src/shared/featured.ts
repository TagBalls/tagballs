import type { Queue } from './maps';
import { lineOf } from './maps/queues';
import { CAPTURE_LABEL, CAPTURE_LIVE, CAPTURE_LINE } from './captureLive';

export type FeaturedId = 'classic' | 'gravity' | 'egg' | 'nf' | 'knock' | 'events' | 'boost' | 'sunday';
interface Featured {
  id: FeaturedId;
  /* the chip's words */
  label: string;
  /* one line under it */
  line: string;
  /* where the chip goes: a page, or the home page's own action (a custom game with friends, a Hangout) */
  go: string | { action: 'group' | 'hangout' };
  /* the Quick Play line it opens, if any */
  queue?: Queue;
}

/* the extra share of a game's XP (before the Plus and rested bonuses) */
export const FEATURED_BONUS = 0.25;

/* by UTC day of the week, Sunday first (Date.getUTCDay); null: no featured mode that day */
const FEATURED_WEEK: (Featured | null)[] = [
  { id: 'sunday', label: 'Bot League and Hangout', line: 'Bot League day. Roll around in a Hangout.', go: { action: 'hangout' } },
  /* (capture the flag as one line, shared/captureLive.ts: Monday is both kinds of flag map; Thursday, neutral flag's day before, has none) */
  CAPTURE_LIVE
    ? { id: 'classic', label: CAPTURE_LABEL, line: CAPTURE_LINE, go: '/play?mode=ctf', queue: 'ctf' }
    : { id: 'classic', label: 'Classic CTF', line: 'Capture the flag, standard rules.', go: '/play?mode=ctf', queue: 'ctf' },
  { id: 'gravity', label: 'Gravity', line: 'Jump, climb and cap.', go: '/play?mode=gravity', queue: 'gravity' },
  { id: 'egg', label: 'Eggball', line: 'Carry or throw the egg into their end zone.', go: '/play?mode=egg', queue: 'egg' },
  CAPTURE_LIVE ? null : { id: 'nf', label: 'Neutral flag', line: 'Take the middle flag to their end.', go: '/play?mode=nf', queue: 'nf' },
  null,
  null,
];

export const featuredOn = (now = Date.now()): Featured | null => FEATURED_WEEK[new Date(now).getUTCDay()];

export const KEY_LINES: readonly Queue[] = ['gravity'];
/* Quick Play lines: the usual ones, Gravity, plus the featured mode's own on its day */
/* (a line folded into another, shared/maps/queues.ts lineOf, is that one's: ?mode=nf is capture the flag) */
export function isPlayQueue(q: string | null | undefined, isQueue: (q: string | null | undefined) => boolean, now = Date.now()): boolean {
  const l = lineOf(q);
  return isQueue(l) || (!!l && ((KEY_LINES as readonly string[]).includes(l) || featuredOn(now)?.queue === l));
}

/* the Quick Play line a request asks for: one of the usual ones, or today's featured one; else 'any' */
export function playQueue(q: string | null | undefined, isQueue: (q: string | null | undefined) => boolean, now = Date.now()): Queue {
  return isPlayQueue(q, isQueue, now) ? (lineOf(q) as Queue) : 'any';
}

/* the bonus XP on a game's base XP, when the game fits the day it was saved on */
export const featuredXp = (baseXp: number, featured: string | undefined, now = Date.now()) =>
  featured && featured === featuredOn(now)?.id ? Math.max(1, Math.round(baseXp * FEATURED_BONUS)) : 0;
