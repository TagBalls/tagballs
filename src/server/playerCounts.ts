import type { Db, UserRow } from './db';
import { can } from './staff';
import type { AdminPlayerCounts, PlayerCounts } from '../shared/adminAudit';

const DAY = 86_400_000;
const TTL = 5 * 60_000;

let cached: { db: Db; at: number; data: PlayerCounts } | null = null;

function counts(db: Db, now: number): PlayerCounts {
  const sql = db.sql;
  const today = Math.floor(now / DAY);
  /* each person's latest day in the last 30 */
  const rows = sql.all<{ kind: string; d: number }>('SELECT MAX(kind) kind, MAX(day) d FROM traffic_seen WHERE day > ? AND test = 0 GROUP BY who', today - 30);
  const span = (kind: string) => {
    const mine = rows.filter((r) => (kind === 'account' ? r.kind === 'account' : r.kind !== 'account'));
    return { day: mine.filter((r) => r.d === today).length, week: mine.filter((r) => r.d > today - 7).length, month: mine.length };
  };
  return { total: sql.get<{ n: number }>('SELECT COUNT(*) n FROM users')?.n ?? 0, active: span('account'), guests: span('guest'), at: now };
}

function playerCounts(db: Db, now = Date.now()): PlayerCounts {
  if (!cached || cached.db !== db || now - cached.at > TTL) cached = { db, at: now, data: counts(db, now) };
  return cached.data;
}

function adminPlayerCounts(db: Db, now = Date.now()): AdminPlayerCounts {
  const sql = db.sql;
  const today = Math.floor(now / DAY), from = today - 89;
  const per = new Map<number, { accounts: number; guests: number }>();
  for (const r of sql.all<{ day: number; kind: string; n: number }>('SELECT day, kind, COUNT(DISTINCT who) n FROM traffic_seen WHERE day >= ? AND test = 0 GROUP BY day, kind', from)) {
    const d = per.get(r.day) ?? { accounts: 0, guests: 0 };
    if (r.kind === 'account') d.accounts += r.n;
    else d.guests += r.n;
    per.set(r.day, d);
  }
  const daily = Array.from({ length: 90 }, (_, i) => ({ day: (from + i) * DAY, ...(per.get(from + i) ?? { accounts: 0, guests: 0 }) }));
  return { ...counts(db, now), daily, guestsSince: Number(db.setting('traffic-since')) || null };
}

const json = (status: number, body: unknown, cache = 'no-store') =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': cache } });

export function playerCountsRoute(ctx: { db: Db; user: UserRow | null }, req: Request, path: string): Response | null {
  if (path !== '/api/players/counts') return null;
  if (req.method !== 'GET') return json(405, { error: 'Use GET.' });
  if (path === '/api/players/counts') return json(200, playerCounts(ctx.db), 'public, max-age=60');
  if (!ctx.user || !can(ctx.db.sql, ctx.user, 'admin')) return json(403, { error: 'Admins only.' });
  return json(200, adminPlayerCounts(ctx.db));
}
