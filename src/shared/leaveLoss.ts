import { cleanTz } from './reminders';

export const FREE_LEAVES = 2;
export const LEAVE_MIN_SECS = 30;

/* the calendar day of `t` as YYYY-MM-DD, in zone tz (a bad or missing zone: UTC) */
export function leaveDay(t: number, tz?: unknown): string {
  const zone = cleanTz(tz);
  if (!zone) return new Date(t).toISOString().slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
}

