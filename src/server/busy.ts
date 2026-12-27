/* Busy times: how many people are online over the day, so players can see when the game is busy.

 Every 5 minutes the online count (social.ts onlineNow, the number the top bar shows) is saved as one row: the count
 then, and the most seen at once since the last row (every count anyone asked for feeds noteBusy). Rows are kept 30
 days. On Cloudflare the World's alarm takes the samples (worker.ts); on Node a timer does (index.ts).

 GET /api/busy?tz=<minutes east of UTC>   the last 14 days by UTC hour and quarter hour (average and peak), the last
                                         7 days by local hour, the last 4 weeks by local weekday and hour, the last 48
                                         local hours one by one (average and peak; 30 days kept is far more than the
                                         49 hours that needs), today's peak in that time zone and when, and right now. The saved part is cached for a
                                         minute; right now is always fresh. */
import type { Sql } from './db';
import { BUSY_EVERY_MIN, HOUR_MS, RECENT_HOURS, localHourStart, type BusyData } from '../shared/busy';

export const BUSY_EVERY_MS = BUSY_EVERY_MIN * 60_000;
const KEEP_MS = 30 * 864e5;
const WINDOW_MS = 14 * 864e5;
const WEEK_MS = 7 * 864e5;
const WEEKS_MS = 28 * 864e5;
const CACHE_MS = 60_000;
/* a day of samples before the chart says anything */
const ENOUGH_SAMPLES = Math.round(864e5 / BUSY_EVERY_MS) - 12;

const json = (status: number, body: unknown, cache = 'no-store') =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': cache } });

function busySchema(sql: Sql) {
  /* t: the sample's 5-minute mark; n: online then; peak: the most at once since the sample before, at peak_at */
  sql.exec('CREATE TABLE IF NOT EXISTS busy_samples (t INTEGER PRIMARY KEY, n INTEGER NOT NULL, peak INTEGER NOT NULL, peak_at INTEGER NOT NULL)');
}

/* the most online at once since the last sample */
let since = { n: 0, at: 0 };
export function noteBusy(total: number, now = Date.now()) {
  if (total > since.n || !since.at) since = { n: Math.max(0, total), at: now };
}

/* the next 5-minute mark */
export const nextBusySample = (now = Date.now()) => (Math.floor(now / BUSY_EVERY_MS) + 1) * BUSY_EVERY_MS;

let made = new WeakSet<Sql>();
function ensure(sql: Sql) {
  if (made.has(sql)) return;
  busySchema(sql);
  made.add(sql);
}

/* Saves one sample (the nearest 5-minute mark; a second sample for the same mark keeps the higher peak) and drops
   rows older than 30 days. */
export function sampleBusy(sql: Sql, total: number, now = Date.now()) {
  ensure(sql);
  noteBusy(total, now);
  const t = Math.round(now / BUSY_EVERY_MS) * BUSY_EVERY_MS;
  const peak = Math.max(total, since.n), at = since.n > total ? since.at : now;
  sql.run(
    'INSERT INTO busy_samples (t, n, peak, peak_at) VALUES (?, ?, ?, ?) ON CONFLICT(t) DO UPDATE SET n = excluded.n, peak_at = CASE WHEN excluded.peak > peak THEN excluded.peak_at ELSE peak_at END, peak = MAX(peak, excluded.peak)',
    t, Math.max(0, Math.round(total)), peak, at,
  );
  sql.run('DELETE FROM busy_samples WHERE t < ?', now - KEEP_MS);
  since = { n: 0, at: 0 };
  cache.clear();
}

/* ---------- reading ---------- */

/* the saved part, per time zone, kept a minute; right now and the running peak are added fresh */
type Saved = Omit<BusyData, 'today' | 'now' | 'recent'> & { today: BusyData['today']; dayStart: number; recent: NonNullable<BusyData['recent']> };
const cache = new Map<number, { at: number; data: Saved }>();

function busyData(sql: Sql, tz: number, nowOnline: number, now = Date.now()): BusyData {
  /* a cached answer from before the hour turned over has the wrong 48 hours */
  const hour = localHourStart(now, tz);
  if (cache.get(tz)?.data.recent.from !== hour - (RECENT_HOURS - 1) * HOUR_MS) cache.delete(tz);
  const saved = savedData(sql, tz, now);
  let today = saved.today;
  const live = Math.max(nowOnline, since.at >= saved.dayStart ? since.n : 0);
  if (live > (today?.n ?? 0)) today = { n: live, at: nowOnline >= live ? now : since.at };
  /* the hour now: its saved samples, plus the most at once since the last one and who is on now */
  const hours = saved.recent.hours.slice();
  const last = hours[hours.length - 1];
  const liveHour = Math.max(nowOnline, since.at >= hour ? since.n : 0);
  if (last && liveHour > last[1]) hours[hours.length - 1] = [last[0], liveHour, last[2]];
  const { dayStart: _d, ...rest } = saved;
  return { ...rest, today, now: nowOnline, recent: { from: saved.recent.from, hours } };
}

function savedData(sql: Sql, tz: number, now: number): Saved {
  ensure(sql);
  const hit = cache.get(tz);
  if (hit && now - hit.at < CACHE_MS) return hit.data;
  const from = now - WINDOW_MS;
  const rows = sql.all<{ q: number; avg: number; peak: number; c: number }>(
    'SELECT (t % 86400000) / 900000 AS q, AVG(n) AS avg, MAX(peak) AS peak, COUNT(*) AS c FROM busy_samples WHERE t >= ? GROUP BY q',
    from,
  );
  const quarters: [number, number, number][] = Array.from({ length: 96 }, () => [0, 0, 0]);
  for (const r of rows) {
    const q = Math.floor(Number(r.q));
    if (q >= 0 && q < 96) quarters[q] = [Math.round(Number(r.avg) * 10) / 10, Number(r.peak), Number(r.c)];
  }
  const hours = Array.from({ length: 24 }, (_, h) => {
    const qs = quarters.slice(h * 4, h * 4 + 4);
    const c = qs.reduce((s, q) => s + q[2], 0);
    return { h, avg: c ? Math.round((qs.reduce((s, q) => s + q[0] * q[2], 0) / c) * 10) / 10 : 0, peak: Math.max(...qs.map((q) => q[1])) };
  });
  const span = sql.get<{ first: number | null; c: number }>('SELECT MIN(t) AS first, COUNT(*) AS c FROM busy_samples WHERE t >= ?', from);
  const samples = Number(span?.c ?? 0);
  const spanDays = (first: number | null | undefined) => (first ? Math.round(((now - Number(first)) / 864e5) * 10) / 10 : 0);
  const days = spanDays(span?.first);
  const off = tz * 60_000;
  /* the last 7 days by the asker's hour, and the last 4 weeks by their weekday (day 0 of 1970 was a Thursday) and hour.
     CAST: a bound number can arrive as a real, and integer division needs integers. */
  const cell = (r: { avg: number; peak: number; c: number }): [number, number, number] => [Math.round(Number(r.avg) * 10) / 10, Number(r.peak), Number(r.c)];
  const week: [number, number, number][] = Array.from({ length: 24 }, () => [0, 0, 0]);
  for (const r of sql.all<{ h: number; avg: number; peak: number; c: number }>(
    'SELECT (CAST(t + ? AS INTEGER) % 86400000) / 3600000 AS h, AVG(n) AS avg, MAX(peak) AS peak, COUNT(*) AS c FROM busy_samples WHERE t >= ? GROUP BY h',
    off, now - WEEK_MS,
  )) {
    const h = Math.floor(Number(r.h));
    if (h >= 0 && h < 24) week[h] = cell(r);
  }
  const weekSpan = sql.get<{ first: number | null; c: number }>('SELECT MIN(t) AS first, COUNT(*) AS c FROM busy_samples WHERE t >= ?', now - WEEK_MS);
  const byDay: [number, number, number][][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => [0, 0, 0] as [number, number, number]));
  for (const r of sql.all<{ d: number; h: number; avg: number; peak: number; c: number }>(
    'SELECT (CAST(t + ? AS INTEGER) / 86400000 + 4) % 7 AS d, (CAST(t + ? AS INTEGER) % 86400000) / 3600000 AS h, AVG(n) AS avg, MAX(peak) AS peak, COUNT(*) AS c FROM busy_samples WHERE t >= ? GROUP BY d, h',
    off, off, now - WEEKS_MS,
  )) {
    const d = Math.floor(Number(r.d)), h = Math.floor(Number(r.h));
    if (d >= 0 && d < 7 && h >= 0 && h < 24) byDay[d][h] = cell(r);
  }
  const byDayFirst = sql.get<{ first: number | null }>('SELECT MIN(t) AS first FROM busy_samples WHERE t >= ?', now - WEEKS_MS)?.first;
  const byDayEnough = byDay.every((row) => row.reduce((s, x) => s + x[2], 0) >= ENOUGH_SAMPLES);
  /* today where the asker is: saved samples since their midnight, and the count since the last sample */
  const dayStart = Math.floor((now + off) / 864e5) * 864e5 - off;
  const best = sql.get<{ peak: number; peak_at: number }>('SELECT peak, peak_at FROM busy_samples WHERE t >= ? ORDER BY peak DESC, peak_at ASC LIMIT 1', dayStart);
  const today: BusyData['today'] = best && Number(best.peak) > 0 ? { n: Number(best.peak), at: Number(best.peak_at) } : null;
  /* the last 48 hours by the asker's hour, one by one: hour i starts at from + i hours, the last holds now */
  const recentFrom = localHourStart(now, tz) - (RECENT_HOURS - 1) * HOUR_MS;
  const recentHours: [number, number, number][] = Array.from({ length: RECENT_HOURS }, () => [0, 0, 0]);
  for (const r of sql.all<{ i: number; avg: number; peak: number; c: number }>(
    'SELECT CAST(t - ? AS INTEGER) / 3600000 AS i, AVG(n) AS avg, MAX(peak) AS peak, COUNT(*) AS c FROM busy_samples WHERE t >= ? AND t < ? GROUP BY i',
    recentFrom, recentFrom, recentFrom + RECENT_HOURS * HOUR_MS,
  )) {
    const i = Math.floor(Number(r.i));
    if (i >= 0 && i < RECENT_HOURS) recentHours[i] = cell(r);
  }
  const data: Saved = {
    hours, quarters, samples, days, week, weekDays: spanDays(weekSpan?.first), byDay, byDayDays: spanDays(byDayFirst), byDayEnough,
    enough: Number(weekSpan?.c ?? 0) >= ENOUGH_SAMPLES, today, dayStart, recent: { from: recentFrom, hours: recentHours },
  };
  if (cache.size > 100) cache.clear();
  cache.set(tz, { at: now, data });
  return data;
}

export function busyRoute(sql: Sql, req: Request, url: URL, online: () => number): Response | null {
  if (url.pathname !== '/api/busy') return null;
  if (req.method !== 'GET') return json(405, { error: 'Not allowed.' });
  /* whole quarter hours from -12:00 to +14:00; anything else is UTC */
  const raw = Math.round(Number(url.searchParams.get('tz') ?? 0));
  const tz = Number.isFinite(raw) && raw >= -720 && raw <= 840 && raw % 15 === 0 ? raw : 0;
  return json(200, busyData(sql, tz, online()), 'public, max-age=30');
}
