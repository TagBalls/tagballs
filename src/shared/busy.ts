/* Busy times (server/busy.ts, client/ui/busy.tsx): how many people are online over the day. */

/* minutes between samples */
export const BUSY_EVERY_MIN = 5;

export interface BusyData {
  /* the last 14 days by UTC hour (0 to 23): the average online and the most at once */
  hours: { h: number; avg: number; peak: number }[];
  /* the same by UTC quarter hour (96), [avg, peak, samples], so half-hour time zones get their own hours right */
  quarters: [number, number, number][];
  /* samples behind it and how many days they span */
  samples: number;
  days: number;
  /* the last 7 days by the asker's local hour (tz in /api/busy?tz=): 24 of [avg, peak, samples], and the days they span */
  week: [number, number, number][];
  weekDays: number;
  /* the last 4 weeks by the asker's local weekday (0 is Sunday) and hour: 7 rows of 24 [avg, peak, samples], the days
     they span, and whether every weekday has a full day of samples behind it (the day view waits for that) */
  byDay: [number, number, number][][];
  byDayDays: number;
  byDayEnough: boolean;
  /* enough to say when it's busy (a day or more of samples in the last 7 days) */
  enough: boolean;
  /* the most online at once today in the asker's time zone (tz in /api/busy?tz=), and when */
  today: { n: number; at: number } | null;
  /* online right now */
  now: number;
  /* the last 48 hours by the asker's hour, oldest first; the last is the hour now, still going. from: when the first
     starts (UTC ms; each starts an hour after the one before), and 48 of [avg, peak, samples]. The hour now has the
     running peak and who is on now in it. Missing from servers older than this. */
  recent?: { from: number; hours: [number, number, number][] };
}

export const HOUR_MS = 3600_000;
export const RECENT_HOURS = 48;

/* when the hour holding `now` started for someone `tz` minutes east of UTC (whole quarter hours) */
export const localHourStart = (now: number, tz: number) => Math.floor((now + tz * 60_000) / HOUR_MS) * HOUR_MS - tz * 60_000;

/* ---------- the 48-hour view, for the client (pure, so the tests can run it in any time zone) ---------- */

