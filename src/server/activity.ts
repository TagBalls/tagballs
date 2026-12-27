/* The activity feed on the home page: milestones players reach ("Bobber reached 25°", a new flair, a hat trick, a
 win streak, a new published map). Written as things happen, last 500 kept. Players can keep theirs out of it
 (account setting showActivity). Nothing here is made up: every row is a real event. */
import type { Db, Sql, UserRow } from './db';
import { FLAIR_BY_ID } from '../shared/flairs';
import { ONLINE_EVERYONE_SQL } from './privacyChoices';
import { KID_BAND } from '../shared/age';
import { KID_LIMITS_LIVE } from '../shared/privacyLive';
import { RATED_QUEUE_LABEL, isRatedQueue } from '../shared/ranks';

const KEEP = 500;
type ActivityKind = 'level' | 'flair' | 'hattrick' | 'streak' | 'map' | 'rating' | 'leader' | 'cup';

export function activitySchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user_id INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS activity_at ON activity(at)');
}

const sharesActivity = (u: UserRow | undefined) => {
  if (!u) return false;
  try {
    return JSON.parse(u.settings || '{}').showActivity !== false;
  } catch {
    return true;
  }
};

/* the feed's row count, per database (logActivity) */
const feedCount = new WeakMap<Db['sql'], number>();

/* flairs too common to be news */
const QUIET_FLAIRS = new Set(['disc']);

export function logActivity(db: Db, userId: number, kind: ActivityKind, data: Record<string, unknown>, now = Date.now()) {
  try {
    if (kind === 'flair' && QUIET_FLAIRS.has(String(data.flair))) return;
    if (!sharesActivity(db.userById(userId))) return;
    /* the same kind of news from one player at most once every 20 minutes (a hat trick every game is not news) */
    if (kind === 'hattrick' || kind === 'streak') {
      const last = db.sql.get<{ at: number }>('SELECT at FROM activity WHERE user_id = ? AND kind = ? ORDER BY at DESC LIMIT 1', userId, kind);
      if (last && now - last.at < 20 * 60_000) return;
    }
    db.sql.run('INSERT INTO activity (at, user_id, kind, data) VALUES (?, ?, ?, ?)', now, userId, kind, JSON.stringify(data));
    /* keep the newest KEEP: with the count known (this is the table's only insert and only delete), the oldest rows
       go from the front of the id index instead of walking KEEP rows back from the end on every line */
    let n = feedCount.get(db.sql);
    n = n === undefined ? db.sql.get<{ n: number }>('SELECT COUNT(*) n FROM activity')?.n ?? 0 : n + 1;
    if (n > KEEP) n -= db.sql.run('DELETE FROM activity WHERE id <= (SELECT id FROM activity ORDER BY id ASC LIMIT 1 OFFSET ?)', n - KEEP - 1).changes;
    feedCount.set(db.sql, n);
  } catch (e) {
    console.error('activity', e);
  }
}

/* degree milestones worth a line: every 5° to 50, every 10° after */
export const levelMilestone = (before: number, after: number) => {
  for (let l = after; l > before; l--) if ((l <= 50 && l % 5 === 0) || l % 10 === 0) return l;
  return 0;
};

interface ActivityRow {
  id: number;
  at: number;
  kind: ActivityKind;
  name: string;
  displayName: string | null;
  flair: string | null;
  plus: boolean;
  text: string;
  /* where the line links to (a map), besides the player */
  link?: string;
}

/* `unlisted`: maps that aren't public (mapVisibility.ts). A published-map line for one is left out, and a hat trick on
   one doesn't name it. Public and cached for everyone, so it names only accounts that show everyone when they're
   online or playing (Who can see when I'm online: Everyone), never one under 13 or waiting to be deleted. */
export function recentActivity(db: Db, limit = 30, now = Date.now(), unlisted: Map<string, unknown> = new Map()): ActivityRow[] {
  const rows = db.sql.all<{ id: number; at: number; kind: ActivityKind; data: string; name: string; display_name: string | null; flair: string | null; plus_until: number }>(
    `SELECT a.id, a.at, a.kind, a.data, u.name, u.display_name, u.flair, u.plus_until
     FROM activity a JOIN users u ON u.id = a.user_id WHERE a.kind != 'hattrick' AND u.delete_at = 0${KID_LIMITS_LIVE ? ' AND (u.age_band IS NULL OR u.age_band != ?)' : ''}
       AND ${ONLINE_EVERYONE_SQL} ORDER BY a.id DESC LIMIT ?`,
    ...(KID_LIMITS_LIVE ? [KID_BAND] : []), unlisted.size ? limit * 2 : limit,
  );
  const parse = (s: string): Record<string, unknown> => {
    try {
      return JSON.parse(s);
    } catch {
      return {};
    }
  };
  return rows.filter((r) => r.kind !== 'map' || !unlisted.has(String(parse(r.data).id))).slice(0, limit).map((r) => {
    const d = parse(r.data);
    if (r.kind === 'hattrick' && typeof d.mapId === 'string' && unlisted.has(d.mapId)) d.map = (unlisted.get(d.mapId) as { visibility?: string }).visibility === 'private' ? 'a private map' : 'an unlisted map';
    const text =
      r.kind === 'level' ? (d.prestige ? `prestiged: back to 1° (✦${d.prestige})` : `reached ${d.level}°`)
      : r.kind === 'flair' ? `earned the ${FLAIR_BY_ID[String(d.flair)]?.name ?? String(d.flair)} flair`
      : r.kind === 'hattrick' ? `got a ${Number(d.caps) > 3 ? `${d.caps}-cap game` : 'hatty'} on ${d.map}`
      : r.kind === 'streak' ? `won ${d.n} ${d.queue === 'duel' ? 'ranked duels' : d.queue === 'nf' ? 'ranked NF games' : 'rated games'} in a row`
      : r.kind === 'rating' ? `passed a ${d.rating} ${isRatedQueue(d.queue) && d.queue !== 'ctf' ? `${RATED_QUEUE_LABEL[d.queue]} ` : ''}rating`
      : r.kind === 'map' ? `published a map: ${d.map}`
      : r.kind === 'cup' ? `won ${d.cup} with the ${d.team}`
      : r.kind === 'leader' ? `finished ${['', 'first', 'second', 'third'][Number(d.rank)] ?? `#${d.rank}`} on the ${d.period === 'day' ? 'daily' : d.period === 'week' ? 'weekly' : 'monthly'} points board`
      : '';
    return {
      id: r.id, at: r.at, kind: r.kind, name: r.name, displayName: r.display_name, flair: r.flair, plus: r.plus_until > now, text,
      link: r.kind === 'map' && d.id ? `/map/${encodeURIComponent(String(d.id))}` : undefined,
    };
  });
}
