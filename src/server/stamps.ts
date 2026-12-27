/* Player stamps for the map editor: a player saves a selection as a stamp, keeps up to 100, and may share any of them.
 Shared stamps form the Community list, which anyone can search and sort; signed-in players like them, and each
 placement counts as a use (once per player per stamp per day; the maker's own don't count). Staff can take a shared
 stamp off the Community list; the maker keeps it but can't share it again.

 GET    /api/stamps                               your stamps, newest first
 GET    /api/stamps?list=community&sort=&q=&page=   shared stamps, N a page ({ total, page, pages, per }; &offset= still works); sort top (likes and uses), new, used; q matches
                                                  the name or the maker
 POST   /api/stamps {name, clip}                  a new stamp (clip as shared/stamps.ts checks it)
 PATCH  /api/stamps/<id> {name?, shared?}         rename, share or stop sharing
 DELETE /api/stamps/<id>                          yours: deleted; staff on someone else's: off Community
 POST   /api/stamps/<id>/like {on?}               like or unlike a shared stamp (no body toggles)
 POST   /api/stamps/<id>/use                      someone placed it */
import { limit } from './limits';
import { STAMPS_PER_PLAYER, STAMP_SORTS, checkStampClip, cleanStampName, type StampClip, type StampSort } from '../shared/stamps';
import { limited, randomToken } from './auth';
import type { Db, Sql, UserRow } from './db';
import { isMuted, MUTED_MSG } from './moderation';
import { can, logStaff, rolesOf } from './staff';
import { blockedText } from './wordfilter';
import { pageOf, parsePage } from '../shared/paging';
import { networkOf } from '../shared/network';

const COMMUNITY_PAGE = limit('stamps.COMMUNITY_PAGE');
const DAY = 86_400_000;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function stampsSchema(sql: Sql) {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS stamps (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, clip TEXT NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, shared INTEGER NOT NULL DEFAULT 0, shared_at INTEGER, removed INTEGER NOT NULL DEFAULT 0, uses INTEGER NOT NULL DEFAULT 0, likes INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL)',
  );
  sql.exec('CREATE INDEX IF NOT EXISTS stamps_user ON stamps(user_id, created)');
  sql.exec('CREATE INDEX IF NOT EXISTS stamps_shared ON stamps(shared, shared_at)');
  sql.exec('CREATE TABLE IF NOT EXISTS stamp_likes (stamp_id TEXT NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (stamp_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS stamp_likes_user ON stamp_likes(user_id)');
  /* who: "u<id>" or "ip:<address>" for guests; day: days since 1970 */
  sql.exec('CREATE TABLE IF NOT EXISTS stamp_uses (stamp_id TEXT NOT NULL, who TEXT NOT NULL, day INTEGER NOT NULL, PRIMARY KEY (stamp_id, who, day))');
}

const dropStamp = (sql: Sql, id: string) => {
  sql.run('DELETE FROM stamp_likes WHERE stamp_id = ?', id);
  sql.run('DELETE FROM stamp_uses WHERE stamp_id = ?', id);
  sql.run('DELETE FROM stamps WHERE id = ?', id);
};

/* an account is going: its stamps go, and its likes come off other stamps */
export function deleteStampsOf(sql: Sql, userId: number) {
  for (const r of sql.all<{ id: string }>('SELECT id FROM stamps WHERE user_id = ?', userId)) dropStamp(sql, r.id);
  for (const r of sql.all<{ stamp_id: string }>('SELECT stamp_id FROM stamp_likes WHERE user_id = ?', userId)) {
    sql.run('DELETE FROM stamp_likes WHERE stamp_id = ? AND user_id = ?', r.stamp_id, userId);
    sql.run('UPDATE stamps SET likes = MAX(0, likes - 1) WHERE id = ?', r.stamp_id);
  }
  sql.run('DELETE FROM stamp_uses WHERE who = ?', `u${userId}`);
}

interface StampRow { id: string; user_id: number; name: string; clip: string; w: number; h: number; shared: number; shared_at: number | null; removed: number; uses: number; likes: number; created: number; updated: number }
type Joined = StampRow & { maker: string | null; maker_display: string | null; liked?: number | null };

interface StampOut {
  id: string;
  name: string;
  clip: StampClip;
  shared: boolean;
  /* taken off Community by staff: it can't be shared again */
  removed: boolean;
  uses: number;
  likes: number;
  liked: boolean;
  mine: boolean;
  maker: { name: string; displayName: string | null } | null;
  created: number;
  sharedAt: number | null;
}

const out = (r: Joined, viewer: number | null): StampOut => ({
  id: r.id, name: r.name, clip: JSON.parse(r.clip) as StampClip, shared: !!r.shared, removed: !!r.removed, uses: r.uses, likes: r.likes,
  liked: !!r.liked, mine: viewer === r.user_id, maker: r.maker ? { name: r.maker, displayName: r.maker_display || null } : null,
  created: r.created, sharedAt: r.shared_at,
});

const SELECT = (viewer: number | null) =>
  `SELECT s.*, u.name maker, u.display_name maker_display${viewer ? ', (SELECT 1 FROM stamp_likes l WHERE l.stamp_id = s.id AND l.user_id = ' + (viewer | 0) + ') liked' : ''} FROM stamps s LEFT JOIN users u ON u.id = s.user_id`;
const one = (sql: Sql, id: string, viewer: number | null) => sql.get<Joined>(`${SELECT(viewer)} WHERE s.id = ?`, id);

const ORDER: Record<StampSort, string> = {
  top: 's.likes * 3 + s.uses DESC, s.shared_at DESC',
  new: 's.shared_at DESC',
  used: 's.uses DESC, s.likes DESC, s.shared_at DESC',
};

/* the Community list: shared stamps, searched by name or maker, sorted */
function communityStamps(sql: Sql, viewer: number | null, opts: { sort?: string; q?: string; offset?: number; page?: number } = {}) {
  const sort: StampSort = STAMP_SORTS.includes(opts.sort as StampSort) ? (opts.sort as StampSort) : 'top';
  const q = (opts.q ?? '').replace(/\s+/g, ' ').trim().slice(0, 40).toLowerCase();
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const where = q ? " AND (lower(s.name) LIKE ? ESCAPE '\\' OR lower(u.name) LIKE ? ESCAPE '\\' OR lower(COALESCE(u.display_name, '')) LIKE ? ESCAPE '\\')" : '';
  const args = q ? [like, like, like] : [];
  /* numbered pages (the editor's pager); an offset (older clients) still works */
  const total = sql.get<{ n: number }>(`SELECT COUNT(*) n FROM stamps s LEFT JOIN users u ON u.id = s.user_id WHERE s.shared = 1${where}`, ...args)?.n ?? 0;
  const pg = pageOf(total, opts.page ?? 1, COMMUNITY_PAGE);
  const offset = opts.page ? pg.from : Math.max(0, Math.min(10_000, Math.floor(opts.offset ?? 0)));
  const rows = sql.all<Joined>(
    `${SELECT(viewer)} WHERE s.shared = 1${where} ORDER BY ${ORDER[sort]} LIMIT ${COMMUNITY_PAGE + 1} OFFSET ${offset}`,
    ...args,
  );
  return { stamps: rows.slice(0, COMMUNITY_PAGE).map((r) => out(r, viewer)), more: rows.length > COMMUNITY_PAGE, sort, total: pg.total, page: opts.page ? pg.page : 1, pages: pg.pages, per: pg.per };
}

/* a name for a stamp, or why not */
const nameOrWhy = (v: unknown) => {
  const name = cleanStampName(v);
  if (!name) return { why: 'Name the stamp.' };
  if (blockedText(name)) return { why: 'Pick another name.' };
  return { name };
};

interface StampsCtx {
  db: Db;
  user: UserRow | null;
  ip: string;
  /* may take shared stamps off Community (api.ts: map editors and moderators) */
  isStaff: (u: UserRow) => boolean;
}

/* Handles /api/stamps routes; null for any other path. */
export async function stampsRoute(ctx: StampsCtx, req: Request, path: string, url: URL): Promise<Response | null> {
  if (path !== '/api/stamps' && !path.startsWith('/api/stamps/')) return null;
  const { db, user, ip } = ctx;
  const sql = db.sql;
  const method = req.method;
  const viewer = user?.id ?? null;
  const body = async (): Promise<Record<string, unknown> | null> => {
    const text = await req.text();
    if (text.length > 60_000) return null;
    try {
      const b = JSON.parse(text || '{}');
      return b && typeof b === 'object' ? b : {};
    } catch {
      return {};
    }
  };
  const tooFast = () => !!user && (limited(`stamps:${user.id}`, limit('stamps.stamps.count'), limit('stamps.stamps.ms')) || limited(`stamps-ip:${networkOf(ip)}`, limit('stamps.stamps-ip.count'), limit('stamps.stamps-ip.ms')));

  if (path === '/api/stamps' && method === 'GET') {
    if (url.searchParams.get('list') === 'community') {
      if (limited(`stamps-list:${networkOf(ip)}`, limit('stamps.stamps-list.count'), limit('stamps.stamps-list.ms'))) return json(429, { error: 'Too many searches. Wait a minute.' });
      return json(200, communityStamps(sql, viewer, { sort: url.searchParams.get('sort') ?? undefined, q: url.searchParams.get('q') ?? undefined, offset: Number(url.searchParams.get('offset')) || 0, ...(url.searchParams.has('page') ? { page: parsePage(url.searchParams.get('page')) } : {}) }));
    }
    if (!user) return json(401, { error: 'Sign in to keep stamps.' });
    const rows = sql.all<Joined>(`${SELECT(viewer)} WHERE s.user_id = ? ORDER BY s.created DESC, s.rowid DESC LIMIT ${STAMPS_PER_PLAYER}`, user.id);
    return json(200, { stamps: rows.map((r) => out(r, viewer)), max: STAMPS_PER_PLAYER });
  }
  if (path === '/api/stamps' && method === 'POST') {
    if (!user) return json(401, { error: 'Sign in to keep stamps.' });
    if (tooFast() || limited(`stamp-new:${user.id}`, limit('stamps.stamp-new.count'), limit('stamps.stamp-new.ms'))) return json(429, { error: 'Too many new stamps. Try again later.' });
    const b = await body();
    if (!b) return json(413, { error: 'That stamp is too big.' });
    const n = nameOrWhy(b.name);
    if (!n.name) return json(400, { error: n.why });
    const clip = checkStampClip(b.clip);
    if (typeof clip === 'string') return json(400, { error: clip });
    const count = sql.get<{ n: number }>('SELECT COUNT(*) n FROM stamps WHERE user_id = ?', user.id)?.n ?? 0;
    if (count >= STAMPS_PER_PLAYER) return json(409, { error: `You have ${STAMPS_PER_PLAYER} stamps. Delete one first.` });
    const id = `s-${randomToken(9).replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 10).padEnd(8, '0')}`;
    const now = Date.now();
    sql.run('INSERT INTO stamps (id, user_id, name, clip, w, h, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, user.id, n.name, JSON.stringify(clip), clip.w, clip.h, now, now);
    return json(200, { stamp: out(one(sql, id, viewer)!, viewer) });
  }
  if (path === '/api/stamps') return json(405, { error: 'Method not allowed.' });

  const m = /^\/api\/stamps\/(s-[a-z0-9]{4,16})(\/like|\/use)?$/.exec(path);
  if (!m) return json(404, { error: 'No such stamp.' });
  const id = m[1], sub = m[2] ?? '';
  const row = one(sql, id, viewer);
  if (!row) return json(404, { error: 'No such stamp.' });
  const mine = viewer === row.user_id;

  if (sub === '/use') {
    if (method !== 'POST') return json(405, { error: 'POST to count a use.' });
    if (!row.shared) return json(404, { error: 'No such stamp.' });
    if (!mine && !limited(`stamp-use:${user ? user.id : networkOf(ip)}`, limit('stamps.stamp-use.count'), limit('stamps.stamp-use.ms'))) {
      const who = user ? `u${user.id}` : `ip:${ip}`;
      const day = Math.floor(Date.now() / DAY);
      if (sql.run('INSERT OR IGNORE INTO stamp_uses (stamp_id, who, day) VALUES (?, ?, ?)', id, who, day).changes) sql.run('UPDATE stamps SET uses = uses + 1 WHERE id = ?', id);
    }
    return json(200, { uses: one(sql, id, viewer)!.uses });
  }
  if (sub === '/like') {
    if (method !== 'POST') return json(405, { error: 'POST to like.' });
    if (!user) return json(401, { error: 'Sign in to like stamps.' });
    if (!row.shared) return json(404, { error: 'No such stamp.' });
    if (mine) return json(400, { error: 'That one is yours.' });
    if (tooFast()) return json(429, { error: 'Too many changes. Wait a minute.' });
    const b = (await body()) ?? {};
    const on = typeof b.on === 'boolean' ? b.on : !row.liked;
    if (on) {
      if (sql.run('INSERT OR IGNORE INTO stamp_likes (stamp_id, user_id, at) VALUES (?, ?, ?)', id, user.id, Date.now()).changes) sql.run('UPDATE stamps SET likes = likes + 1 WHERE id = ?', id);
    } else if (sql.run('DELETE FROM stamp_likes WHERE stamp_id = ? AND user_id = ?', id, user.id).changes) sql.run('UPDATE stamps SET likes = MAX(0, likes - 1) WHERE id = ?', id);
    const now = one(sql, id, viewer)!;
    return json(200, { liked: !!now.liked, likes: now.likes });
  }

  if (method === 'DELETE') {
    if (!user) return json(401, { error: 'Sign in first.' });
    if (mine) {
      dropStamp(sql, id);
      return json(200, { ok: true });
    }
    if (!ctx.isStaff(user)) return json(403, { error: 'Not your stamp.' });
    if (!row.shared) return json(404, { error: 'That stamp isn’t shared.' });
    sql.run('UPDATE stamps SET shared = 0, removed = 1, updated = ? WHERE id = ?', Date.now(), id);
    /* map editors and moderators both take stamps off Community: the role they did it with */
    const role = can(sql, user, 'admin') ? 'admin' : rolesOf(sql, user.id).includes('mod') ? 'mod' : 'maps';
    logStaff(sql, user, 'stamp removed', { kind: 'user', ref: row.maker ?? null, name: row.maker ?? 'Deleted', userId: row.user_id }, { detail: `Stamp ${row.name}`, before: 'shared', after: 'removed' }, role);
    return json(200, { ok: true, removed: true });
  }
  if (method === 'PATCH') {
    if (!user) return json(401, { error: 'Sign in first.' });
    if (!mine) return json(403, { error: 'Not your stamp.' });
    if (tooFast()) return json(429, { error: 'Too many changes. Wait a minute.' });
    const b = await body();
    if (!b) return json(413, { error: 'Too big.' });
    const now = Date.now();
    if (b.name !== undefined) {
      const n = nameOrWhy(b.name);
      if (!n.name) return json(400, { error: n.why });
      sql.run('UPDATE stamps SET name = ?, updated = ? WHERE id = ?', n.name, now, id);
    }
    if (typeof b.shared === 'boolean' && b.shared !== !!row.shared) {
      if (b.shared) {
        if (row.removed) return json(403, { error: 'Staff took this stamp off Community.' });
        if (isMuted(user)) return json(403, { error: MUTED_MSG });
        if (limited(`stamp-share:${user.id}`, limit('stamps.stamp-share.count'), limit('stamps.stamp-share.ms'))) return json(429, { error: 'Too many shared stamps. Try again later.' });
        /* the first share sets its place in New; sharing again later doesn't jump the queue */
        sql.run('UPDATE stamps SET shared = 1, shared_at = COALESCE(shared_at, ?), updated = ? WHERE id = ?', now, now, id);
      } else sql.run('UPDATE stamps SET shared = 0, updated = ? WHERE id = ?', now, id);
    }
    return json(200, { stamp: out(one(sql, id, viewer)!, viewer) });
  }
  if (method === 'GET') {
    if (!row.shared && !mine) return json(404, { error: 'No such stamp.' });
    return json(200, { stamp: out(row, viewer) });
  }
  return json(405, { error: 'Method not allowed.' });
}
