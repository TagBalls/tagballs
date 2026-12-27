/* Times shown to a player, in their own time zone (a11y). The browser's zone and the player's 12 or 24 hour clock; an
   absolute time says the day ("today", "tomorrow", a weekday this week, else the date) and, where people may plan
   across zones (events, cups, league days, the nightly update), the zone's short name; a relative time ("in 2 hours")
   where it reads naturally, with the absolute one as its hover text. Schedules the server keeps in UTC (league days,
   the weekly rotation, the daily reset) turn into the player's own day and hour here. Every function takes the zone and
   clock, so scripts/when-test.ts checks them across zones and daylight saving changes. */
import { browserTz } from './reminders';
import { getSettings } from './settings';
import { cleanTz, clockText } from '../../shared/reminders';

interface Zone {
  tz: string;
  h24: boolean;
}
/* this player's zone and clock (the browser's zone, else UTC; Settings' clock24 is the browser's own hour cycle) */
function myZone(): Zone {
  const tz = cleanTz(browserTz()) ?? 'UTC';
  const s = getSettings();
  let h24 = s.clock24;
  if (h24 === undefined) {
    try {
      h24 = /^h2[34]$/.test(new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle ?? '');
    } catch {
      h24 = false;
    }
  }
  return { tz, h24: !!h24 };
}

const cache = new Map<string, Intl.DateTimeFormat>();
const fmt = (tz: string, o: Intl.DateTimeFormatOptions) => {
  const k = `${tz}|${JSON.stringify(o)}`;
  let f = cache.get(k);
  if (!f) cache.set(k, (f = new Intl.DateTimeFormat('en-US', { ...o, timeZone: tz })));
  return f;
};

/* the zone's short name at that moment ("PST", "PDT", "GMT+5:30"; daylight saving changes it) */
export function zoneName(at: number, z: Zone = myZone()): string {
  return fmt(z.tz, { timeZoneName: 'short' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? z.tz;
}

export function fullWhen(at: number, z: Zone = myZone()): string {
  const day = fmt(z.tz, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(at);
  return `${day} at ${clockText(at, z.tz, z.h24)} ${zoneName(at, z)}`;
}

/* "in 2 hours", "in 5 minutes", "3 days ago", "now"; whole units, the largest that fits */
const rtf = typeof Intl !== 'undefined' && 'RelativeTimeFormat' in Intl ? new Intl.RelativeTimeFormat('en', { numeric: 'auto' }) : null;
export function relWhen(at: number, now = Date.now()): string {
  const d = at - now, a = Math.abs(d);
  if (a < 45_000) return 'now';
  const [n, unit]: [number, Intl.RelativeTimeFormatUnit] = a < 3_600_000 ? [Math.round(d / 60_000), 'minute'] : a < 86_400_000 ? [Math.round(d / 3_600_000), 'hour'] : [Math.round(d / 86_400_000), 'day'];
  if (rtf) return rtf.format(n, unit);
  const k = Math.abs(n), w = `${k} ${unit}${k === 1 ? '' : 's'}`;
  return d > 0 ? `in ${w}` : `${w} ago`;
}

