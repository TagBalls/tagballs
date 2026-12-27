import type { PlayTimeView } from './playTime';
import { localDay } from './playTime';

export const PLAY_DAYS_FROM = 20780;
/* bars on the strip, today last */
export const STRIP_DAYS = 30;

export interface RangeTotals {
  games: number; wins: number; losses: number; ties: number; captures: number; grabs: number; tags: number; returns: number;
  hold: number; prevent: number; pops: number; powerups: number; bombs: number; play: number;
}
export interface ProfileDays {
  /* saved games in each period of the player's calendar; season null with no season running */
  saved: { today: RangeTotals; week: RangeTotals; month: RangeTotals; season: RangeTotals | null };
  /* every game played: [seconds, games] per period */
  play: PlayTimeView;
  /* the last STRIP_DAYS days, oldest first: games and seconds a day; `end` is today's day number */
  strip: { end: number; g: number[]; s: number[] };
  since: number;
  /* others' view: UTC days, saved games only (server/profileDays.ts profileDaysPub) */
  utc?: true;
}
/* what others see when the player keeps it private: nothing by day. The all-time tiles come from the profile's
   totals, which for these viewers stop at the start of the current UTC day (server/profileDays.ts asOfDay). */
interface ProfileDaysHidden { hidden: true }
export type ProfileDaysOut = ProfileDays | ProfileDaysHidden;

/* the instant the player's local day `day` begins (its midnight in `tz`; within an hour on a day whose midnight a
   clock change skips) */
export function dayStartMs(day: number, tz: string): number {
  let t = day * 864e5;
  for (let i = 0; i < 3; i++) {
    const l = localDay(t, tz);
    const off = (l.day - day) * 864e5 + l.secs * 1000;
    if (!off) break;
    t -= off;
  }
  return t;
}

export const showsDays = (settings: string | null | undefined): boolean => {
  try {
    const v = (JSON.parse(settings || '{}') as { showDays?: unknown } | null)?.showDays;
    return v === undefined || v === true;
  } catch {
    return false;
  }
};

export const asOfDay = (now = Date.now()) => Math.floor(now / 864e5) * 864e5;
