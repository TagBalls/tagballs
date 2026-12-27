
type RemindKind = 'league' | 'cup' | 'season' | 'rotation';
export const REMIND_KINDS: RemindKind[] = ['league', 'cup', 'season', 'rotation'];

/* the account setting for each kind (read by the server from users.settings); missing = REMIND_DEFAULT */
export const REMIND_SETTING = { league: 'remindLeague', cup: 'remindCups', season: 'remindSeason', rotation: 'remindRotation' } as const satisfies Record<RemindKind, string>;
const REMIND_DEFAULT: Record<RemindKind, boolean> = { league: true, cup: true, season: true, rotation: false };
export const REMIND_LABEL: Record<RemindKind, string> = { league: 'League reminders', cup: 'Cup reminders', season: 'Season reminders', rotation: 'Rotation reminders' };
export const REMIND_TIP: Record<RemindKind, string> = {
  league: 'A day and an hour before your bots play',
  cup: 'A day and an hour before a cup you signed up for',
  season: 'A few days before a season ends, if rewards are waiting',
  rotation: 'When the weekly maps change',
};
export function remindOn(settings: Record<string, unknown> | null | undefined, kind: RemindKind): boolean {
  const v = settings?.[REMIND_SETTING[kind]];
  return typeof v === 'boolean' ? v : REMIND_DEFAULT[kind];
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const LIMITS = {
  /* reminders sent to one player in any 24 hours */
  perDay: 3,
  /* quiet hours, the player's local time: from 22:00 to 08:00 */
  quietFrom: 22,
  quietTo: 8,
  /* a second stage of the same event waits this long after the first (else it's dropped) */
  sameEventGap: 4 * HOUR,
  /* sent and skipped rows are kept this long (the ledger that stops repeats) */
  keepMs: 45 * DAY,
  /* at most this many reminders handled per tick (the rest wait for the next one, 5 minutes later) */
  perTick: 3000,
};

/* ---------- times, in the player's time zone ---------- */

/* a valid IANA zone, or null (old browsers, a typo) */
export function cleanTz(tz: unknown): string | null {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string, o: Intl.DateTimeFormatOptions, locale = 'en-US') {
  const k = `${locale}|${tz}|${JSON.stringify(o)}`;
  let f = fmtCache.get(k);
  if (!f) fmtCache.set(k, (f = new Intl.DateTimeFormat(locale, { ...o, timeZone: tz })));
  return f;
}

/* the calendar day of `t` in zone tz, as days since 1970 */
function dayNumber(t: number, tz: string) {
  const [y, m, d] = fmt(tz, { year: 'numeric', month: '2-digit', day: '2-digit' }, 'en-CA').format(t).split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
}

/* "8 pm", "8:30 pm" (h24: "20:00") */
export function clockText(t: number, tz: string, h24 = false): string {
  if (h24) return fmt(tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t);
  return fmt(tz, { hour: 'numeric', minute: '2-digit', hour12: true })
    .format(t)
    .replace(':00', '')
    .replace(/\s*([AP])M$/i, (_, a: string) => ` ${a.toLowerCase()}m`);
}

function whenText(at: number, now: number, tz?: string | null, h24 = false): string {
  const zone = cleanTz(tz) ?? 'UTC';
  const utc = zone === 'UTC' && !tz ? ' UTC' : '';
  const time = `${clockText(at, zone, h24)}${utc}`;
  const d = dayNumber(at, zone) - dayNumber(now, zone);
  if (d === 0) return `today at ${time}`;
  if (d === 1) return `tomorrow at ${time}`;
  if (d > 1 && d < 7) return `${fmt(zone, { weekday: 'long' }).format(at)} at ${time}`;
  return `${fmt(zone, { month: 'short', day: 'numeric' }).format(at)} at ${time}`;
}

/* A reminder's text has {when} where the time goes, so the bell can show it in the reader's own zone and words at
   read time ("tomorrow" stays true). */
export const fillWhen = (tpl: string, at: number, now: number, tz?: string | null, h24 = false) => tpl.replace('{when}', whenText(at, now, tz, h24));

/* ---------- the Upcoming strip (GET /api/reminders/upcoming?for=league|cups) ---------- */

