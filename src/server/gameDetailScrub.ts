/* A deleted account in saved games' details (db.ts deleteUser, privacy.ts eraseScanStep and exportOf). Its own module
   so privacy.ts needs no value from db.ts (db.ts imports privacy.ts: a cycle changes the Worker bundle's order). */
import type { Sql } from './db';
import { DELETED_MAKER } from '../shared/mapPin';

/* (matchStats.ts game_detail: the match page already shows "Deleted player"
   for an id with no account). saveMatch writes {"p":[players],"e":[timeline],"g":{leaver lines}}. The timeline is
   numbers only and nearly all of the bytes (up to 2,000 events, about 28 KB), so it is never parsed or copied out of
   SQLite: the players are the bytes before ',"e":[' (found at once), the leaver lines the bytes from ',"g":' to the
   end (looked for in the row's last DETAIL_TAIL bytes), and a change is written by splicing new ends around the
   timeline in SQL, both offsets checked in the same statement. Byte offsets, counted from the start for the players
   and from the end for the leaver lines: SQLite counts characters in TEXT by walking the string, and a row's length is
   one more walk. A row in another shape is parsed whole. */
type DetailPlayer = { uid?: number; name?: string; bot?: number };
type DetailParts = { p: DetailPlayer[]; g: Record<string, [string, number]> };
/* i: the byte where ',"e":[' starts (1-based); t: the bytes from ',"g":' to the end; whole: parsed whole */
type DetailRow = { game_id: number; d: DetailParts; whole: boolean; i: number; t: number };
const DETAIL_TAIL = 1024;
const B = (s: string) => `CAST('${s}' AS BLOB)`;
const E_AT = B(',"e":['), G_AT = B(',"g":');
const lc = (s: unknown) => String(s ?? '').toLowerCase();
const utf8 = new TextEncoder();
/* The account (id; null once it is gone) out of one game's players and leaver lines: its entries lose the id and the
   name. A line with only a name (stats off, or a leaver: no id is saved for either) that is one of `names` is renamed
   only when no other participant in that game had that name (another account's entry, a bot, another name-only line),
   so a namesake's line is never touched. True when something changed. */
export function scrubDetailParts(d: DetailParts, id: number | null, names: ReadonlySet<string>): boolean {
  let changed = false;
  type Line = { name: string; set: (n: string) => void; own: boolean; nameOnly: boolean };
  const lines: Line[] = [];
  for (const x of d.p) lines.push({ name: lc(x.name), set: (n) => (x.name = n), own: id !== null && x.uid === id, nameOnly: x.uid === undefined && !x.bot });
  for (const w of Object.values(d.g)) if (Array.isArray(w)) lines.push({ name: lc(w[0]), set: (n) => (w[0] = n), own: false, nameOnly: true });
  const count = new Map<string, number>();
  for (const l of lines) if (!l.own) count.set(l.name, (count.get(l.name) ?? 0) + 1);
  for (const x of d.p)
    if (id !== null && x.uid === id) {
      delete x.uid;
      x.name = DELETED_MAKER;
      changed = true;
    }
  for (const l of lines)
    if (l.nameOnly && !l.own && names.has(l.name) && count.get(l.name) === 1) {
      l.set(DELETED_MAKER);
      changed = true;
    }
  return changed;
}
/* The players and leaver lines of the game_detail rows `where` picks (a WHERE clause on game_id and its params), with
   where the timeline sits (for writeDetails). `headOnly`: the players alone (g empty). No table yet: none. */
export function detailParts(sql: Sql, where: string, params: readonly unknown[], headOnly = false): DetailRow[] {
  const out: DetailRow[] = [];
  let rows: { game_id: number; i: number; head: string | null; win: string | null }[];
  try {
    rows = sql.all(
      `SELECT game_id, i, CASE WHEN i > 1 THEN CAST(substr(b, 1, i - 1) AS TEXT) END head, ${headOnly ? 'NULL' : `CAST(substr(b, -${DETAIL_TAIL}) AS TEXT)`} win
       FROM (SELECT game_id, CAST(data AS BLOB) b, instr(CAST(data AS BLOB), ${E_AT}) i FROM game_detail WHERE ${where})`,
      ...params,
    );
  } catch {
    return out; /* no table yet */
  }
  for (const r of rows) {
    let d: DetailParts | null = null;
    let t = 0;
    if (r.i > 1 && r.head !== null) {
      try {
        const head = JSON.parse(`${r.head}}`) as { p?: unknown };
        let g: unknown = {};
        if (!headOnly) {
          /* (',"g":' unquoted is only ever the key: names are escaped strings, the timeline is numbers. A window that
             starts inside a character spoils only what comes before it.) */
          const k = r.win?.indexOf(',"g":') ?? -1;
          if (k >= 0) {
            const tail = r.win!.slice(k);
            t = utf8.encode(tail).length;
            g = (JSON.parse(`{${tail.slice(1)}`) as { g?: unknown }).g;
          } else g = null;
        }
        if (Array.isArray(head.p) && g && typeof g === 'object') d = { p: head.p as DetailPlayer[], g: g as DetailParts['g'] };
      } catch {
        /* another shape: parsed whole below */
      }
    }
    if (d) {
      out.push({ game_id: r.game_id, d, whole: false, i: r.i, t });
      continue;
    }
    try {
      const all = JSON.parse(sql.get<{ data: string }>('SELECT data FROM game_detail WHERE game_id = ?', r.game_id)?.data ?? '') as Partial<DetailParts>;
      out.push({ game_id: r.game_id, d: { p: Array.isArray(all.p) ? all.p : [], g: all.g && typeof all.g === 'object' ? all.g : {} }, whole: true, i: 0, t: 0 });
    } catch {
      /* not JSON: left as it is */
    }
  }
  return out;
}
/* Writes games' changed players and leaver lines back around their timelines (rows read with detailParts, not
   headOnly), the offsets checked in the same statement. A row whose offsets no longer hold ',"e":[' and ',"g":' (or one
   in another shape) is written whole. */
export function writeDetails(sql: Sql, rows: readonly DetailRow[]) {
  for (const r of rows) {
    if (!r.whole && r.t > 0) {
      const head = JSON.stringify({ p: r.d.p }).slice(0, -1);
      const tail = `,${JSON.stringify({ g: r.d.g }).slice(1)}`;
      const done = sql.run(
        `UPDATE game_detail SET data = CAST(CAST(? AS BLOB) || substr(CAST(data AS BLOB), ?, length(CAST(data AS BLOB)) - ? - ? + 1) || CAST(? AS BLOB) AS TEXT)
         WHERE game_id = ? AND substr(CAST(data AS BLOB), ?, 6) = ${E_AT} AND substr(CAST(data AS BLOB), ?, 5) = ${G_AT}`,
        head, r.i, r.i, r.t, tail, r.game_id, r.i, -r.t,
      ).changes;
      if (done) continue;
    }
    const all = JSON.parse(sql.get<{ data: string }>('SELECT data FROM game_detail WHERE game_id = ?', r.game_id)!.data) as Record<string, unknown>;
    sql.run('UPDATE game_detail SET data = ? WHERE game_id = ?', JSON.stringify({ ...all, p: r.d.p, g: r.d.g }), r.game_id);
  }
}
/* the games an account was on a team in, by index (history.ts game_people: custom games and games under 30 s too; and
   game_players, for those saved before it), as a WHERE clause on game_id for detailParts */
export const gamesWhere = (id: number): [string, unknown[]] => [
  'game_id IN (SELECT game_id FROM game_people WHERE user_id = ? UNION SELECT game_id FROM game_players WHERE user_id = ?)',
  [id, id],
];
/* the account's names as games show them (users.name, users.display_name), lower case */
export function namesOf(sql: Sql, id: number): Set<string> {
  const u = sql.get<{ name: string; display_name: string | null }>('SELECT name, display_name FROM users WHERE id = ?', id);
  return new Set([u?.name, u?.display_name].filter((n): n is string => !!n).map(lc));
}
