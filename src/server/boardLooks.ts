/* The ball each player on a leaderboard shows (shared/avatars.ts avatarOf: a picked picture, or their skin in their Ball
   color), added to one board page's rows (50 at most) by one read of three fields, so the Leaderboards page draws them
   (ui/avatar.tsx PlayerAvatar, one picture per look) with no request per row. The board page is kept with it (api.ts,
   World's memory cache), so this runs once per board per 30 s. Nothing private: the same look the players list, friends
   and chats show; an Under 13 account's flag stays off as before (db.ts leaders). */
import type { Sql } from './db';
import { avatarOf } from '../shared/avatars';
import { chunkedAll } from './sqlChunks';

export function withLooks<T extends { name: string }>(sql: Sql, rows: T[]): (T & { av: string })[] {
  if (!rows.length) return [];
  const looks = new Map(
    chunkedAll<{ name: string; a: unknown; s: unknown; c: unknown }>(
      sql,
      rows.map((r) => r.name),
      (q) => `SELECT name, json_extract(settings, '$.avatar') a, json_extract(cosmetics, '$.skin') s, json_extract(settings, '$.ffaColor') c FROM users WHERE name IN ${q}`,
    ).map((u) => [u.name, avatarOf({ avatar: u.a, skin: u.s, color: u.c })]),
  );
  return rows.map((r) => ({ ...r, av: looks.get(r.name) ?? '' }));
}
