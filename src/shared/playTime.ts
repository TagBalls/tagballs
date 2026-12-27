
export const PLAY_TIME_ON = true;

/* one formatter per time zone (Intl's constructor is the slow part) */
const fmts = new Map<string, Intl.DateTimeFormat>();
function fmtFor(tz: string): Intl.DateTimeFormat {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    if (fmts.size > 200) fmts.clear();
    fmts.set(tz, f);
  }
  return f;
}

/* a calendar date as a day number (days since 1970-01-01); 0 is a Thursday */
const dayNum = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 864e5;

/* the player's local date at `t` as a day number, its year and month, and the seconds since their midnight */
export function localDay(t: number, tz: string): { day: number; y: number; m: number; secs: number } {
  const p: Record<string, number> = {};
  for (const x of fmtFor(tz).formatToParts(t)) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return { day: dayNum(p.year, p.month, p.day), y: p.year, m: p.month, secs: (p.hour % 24) * 3600 + p.minute * 60 + p.second };
}

/* the first day of each period at `now` in the player's calendar; season: the local day the season began, null when
   no season is running */
export function periodStarts(now: number, tz: string, seasonStart: number | null) {
  const l = localDay(now, tz);
  return { today: l.day, week: l.day - ((l.day + 3) % 7), month: dayNum(l.y, l.m, 1), season: seasonStart === null ? null : localDay(seasonStart, tz).day };
}

/* a game's seconds by local day: one entry, or two when it ran over the player's midnight (games are under a day) */
export function splitByDay(end: number, secs: number, tz: string): [number, number][] {
  const l = localDay(end, tz);
  if (secs <= l.secs) return [[l.day, secs]];
  return [[l.day, l.secs], [l.day - 1, secs - l.secs]];
}

/* [seconds, games] per period */
export type PlayPair = [number, number];
export interface PlayTimeView {
  today: PlayPair;
  week: PlayPair;
  month: PlayPair;
  /* null: no season running */
  season: PlayPair | null;
  all: PlayPair;
}
