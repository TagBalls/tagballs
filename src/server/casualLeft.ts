/* Casual games a player left while they were being played, whose record has not come yet. That record rates the leaver (records.ts: a leaver loses in full, one more rated game), so it can move
   the old Elo a first ranked game is seeded from (rankedStore.ts ratingOf). The ranked matchup shows no numbers while a
   player with no rating yet in that game has one outstanding (rankedStore.ts seedCanMove), and only then.
   World notes a leave from its rooms' reports (worker.ts reportOne: a player, not a spectator, in a room whose game is
   in play is gone from its next report while that game is still in play) and from a join elsewhere (worker.ts seat: one
   game per account takes a player out of the other room). Nothing is noted when a room goes away or its game ends: a
   game that ended was recorded with them in it (its record leaves with the last tick), and one abandoned when its room
   closed sends no record.
   A leave is outstanding until that room's next record (the game they left is the one that record is for) or until it
   is CASUAL_LEFT_MAX_MS old, whichever comes first: longer than a casual record waits (a game's length after the leave,
   then 10 minutes of retries: worldcalls.rs); a record later than that can move a seed after numbers were shown.
   Kept in SQLite (a World restart loses none) and swept by age in World's alarm, at most SWEEP_ROWS a run (index on
   `at`), so the table holds at most an hour of leaves. One write a leave, one delete a record, one indexed read a
   person with no rating when a matchup is read. */
import type { Sql } from './db';
import { ROOM_STALE_MS } from './reportPace';

export const PLAY_PHASES: ReadonlySet<string> = new Set(['countdown', 'playing', 'overtime']);
const CASUAL_LEFT_MAX_MS = 60 * 60_000;
const SWEEP_ROWS = 500;

export function casualLeftSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS casual_left (user_id INTEGER NOT NULL, room TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, room))');
  sql.exec('CREATE INDEX IF NOT EXISTS casual_left_room ON casual_left(room)');
  sql.exec('CREATE INDEX IF NOT EXISTS casual_left_at ON casual_left(at)');
}

/* a room as World last heard it: its phase, the accounts in it, and which of them are spectators */
type Seen = { phase?: string; users: readonly number[]; specs?: readonly number[] };
/* a room's new report (after: null, the room is gone): the players who left its game while it is still in play */
export function noteLeaves(sql: Sql, room: string, before: Seen | undefined, after: Seen | null, now: number) {
  if (!before || !after || !PLAY_PHASES.has(before.phase ?? '') || !PLAY_PHASES.has(after.phase ?? '')) return;
  for (const u of before.users) if (!before.specs?.includes(u) && !after.users.includes(u)) noteLeave(sql, u, room, now);
}
export const noteLeave = (sql: Sql, user: number, room: string, now: number) =>
  void sql.run('INSERT INTO casual_left (user_id, room, at) VALUES (?, ?, ?) ON CONFLICT(user_id, room) DO UPDATE SET at = excluded.at', user, room, now);
/* a room's record came: the game every noted leaver left is recorded */
export const recordCame = (sql: Sql, room: string) => void sql.run('DELETE FROM casual_left WHERE room = ?', room);

/* a record this player left can still land */
export const casualOpen = (sql: Sql, user: number, now: number): boolean =>
  !!sql.get('SELECT 1 FROM casual_left WHERE user_id = ? AND at > ? LIMIT 1', user, now - CASUAL_LEFT_MAX_MS);
/* World's alarm: leaves past CASUAL_LEFT_MAX_MS, at most `limit` a run; back: how many went */
export const sweepCasualLeft = (sql: Sql, now: number, limit = SWEEP_ROWS): number =>
  sql.run('DELETE FROM casual_left WHERE rowid IN (SELECT rowid FROM casual_left WHERE at <= ? LIMIT ?)', now - CASUAL_LEFT_MAX_MS, limit).changes;

/* World's copy of a room's last report (worker.ts seats), as the ranked line reads it: its phase and who is in it now;
   null when it is older than ROOM_STALE_MS (a room whose server died keeps its last entry until pruned), as the cups and
   teams lookups beside it read theirs. In World's first ROOM_STALE_MS after a start its rooms have not all reported
   yet: a room with no entry then is 'unknown', never taken as stopped (rankedLine.ts tick) */
type Entry = { phase?: string; users: readonly number[]; at: number };
export const ROOM_UNKNOWN = 'unknown';
export const roomNowOf = (e: Entry | undefined, now: number, born = -Infinity): { phase?: string; users: readonly number[] } | null =>
  e ? (now - e.at < ROOM_STALE_MS ? { phase: e.phase, users: e.users } : null) : now - born < ROOM_STALE_MS ? { phase: ROOM_UNKNOWN, users: [] } : null;
export const specsOf = (people: readonly { u?: number; spec?: boolean }[] | undefined): number[] =>
  (people ?? []).filter((p) => p.spec && Number.isInteger(p.u)).map((p) => p.u!);
