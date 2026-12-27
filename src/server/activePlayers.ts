import { visibleSql } from './privacy';
import { avatarOfRow } from '../shared/avatars';
import type { Sql, UserRow } from './db';
import { isPlus } from './store';
import { levelForXp } from '../shared/protocol';
import { pageOf } from '../shared/paging';
import { ONLINE_EVERYONE_SQL } from './privacyChoices';
import { ACTIVE_MS } from '../shared/activePlayers';
import type { SocialUser } from '../shared/social';

/* players who show everyone when they're online (Who can see when I'm online: Everyone; showOnline on by default and
   onlineWho not 'friends', shared/privacyChoices.ts choiceOf): a public list, so Friends is left out too */
const SHOWS = ONLINE_EVERYONE_SQL;

const lite = (u: UserRow): SocialUser => ({
  name: u.name,
  displayName: u.display_name || null,
  flair: u.flair === 'plus' && !isPlus(u) ? null : u.flair,
  level: levelForXp(u.xp),
  plus: isPlus(u) || undefined,
  av: avatarOfRow(u),
});

/* the Players page's "Active today": one page, latest first */
export function activeBrowse(sql: Sql, page: number, per: number, now = Date.now()) {
  const since = now - ACTIVE_MS.day;
  /* (privacy.ts: not accounts under 13 or waiting to be deleted) */
  const vis = visibleSql(now);
  const where = `s.at >= ? AND u.banned_until <= ? AND ${SHOWS} AND ${vis.where}`;
  const total = sql.get<{ n: number }>(`SELECT COUNT(*) n FROM last_seen s JOIN users u ON u.id = s.user_id WHERE ${where}`, since, now, ...vis.args)?.n ?? 0;
  const pg = pageOf(total, page, per);
  const rows = sql.all<UserRow & { seen_at: number }>(
    `SELECT u.*, s.at seen_at FROM last_seen s JOIN users u ON u.id = s.user_id WHERE ${where} ORDER BY s.at DESC, u.id ASC LIMIT ? OFFSET ?`,
    since, now, ...vis.args, pg.per, pg.from,
  );
  return { users: rows.map((u) => ({ ...lite(u), seen: u.seen_at })), total, page: pg.page, pages: pg.pages, per: pg.per };
}

