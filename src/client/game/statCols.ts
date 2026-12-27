/* The stats table's columns and order (ui/statsTable.tsx: the in-game scoreboard, the end screen and a replay's board).
   A row is laid out like the live stats row (server-rs stats.rs stats_json: id, score, caps, grabs, tags, pops, returns,
   hold s, prevent s, offense, defense, ping, drops, power-ups, played s, Raptor Boats, support, assists, then Eggball's
   takeaways, turnovers and the side's hold s); the end's stats add usage and the counts only the end carries (endRow).
   Each mode shows its own columns: Eggball's egg ones and no flag ones, every other mode the flag ones. Pure
   (scripts/stats-cols-test.ts). */
import { TICK_RATE } from '../../shared/constants';
import type { PlayerStats } from '../../shared/protocol';
import { EGG_TAKEAWAYS, EGG_TURNOVERS, EGG_USAGE, END_BLOCKS, END_SUPPORT, eggEndCells } from './eggStats';

/* the end-only counts after END_SUPPORT (endRow) */
const END_HANDOFFS = 24, END_GOOD = 25, END_FLACCID = 26, END_KEPT = 27;

/* n a count, t seconds shown as m:ss, pct a whole percent, ping milliseconds (blank for a bot) */
type StatFmt = 'n' | 't' | 'pct' | 'ping';
/* how a column sums for a team: count and bad (being popped isn't a win) total; rate and none don't */
type StatSum = 'rate' | 'count' | 'bad' | 'none';
export interface StatCol {
  key: string;
  /* the header: a short word or two letters */
  label: string;
  /* the header's tooltip: the full name and how it's counted */
  full: string;
  /* the cell in a row */
  at: number;
  fmt: StatFmt;
  sum: StatSum;
  /* live: the in-game board only; end: the end screen only (the live row doesn't carry it) */
  where?: 'live' | 'end';
  /* flag: not on Eggball maps; egg: Eggball maps only */
  modes?: 'flag' | 'egg';
  /* the end screen leaves it out when nobody has one */
  opt?: boolean;
  /* the three rating columns' tint */
  tint?: 'score' | 'o' | 'd' | 's';
}

const STAT_COLS: readonly StatCol[] = [
  { key: 'score', label: 'Score', full: 'Score: the game’s rating for this game, offense, defense and support together', at: 1, fmt: 'n', sum: 'rate', tint: 'score' },
  { key: 'o', label: 'O', full: 'Offense rating', at: 9, fmt: 'n', sum: 'rate', tint: 'o' },
  { key: 'd', label: 'D', full: 'Defense rating', at: 10, fmt: 'n', sum: 'rate', tint: 'd' },
  { key: 's', label: 'S', full: 'Support rating: assists, blocks and button time', at: 16, fmt: 'n', sum: 'rate', tint: 's' },
  { key: 'caps', label: 'Caps', full: 'Captures', at: 2, fmt: 'n', sum: 'count' },
  { key: 'ast', label: 'Ast', full: 'Assists: a teammate scored soon after you returned, handed off or blocked for them', at: 17, fmt: 'n', sum: 'count' },
  { key: 'grab', label: 'Grab', full: 'Grabs', at: 3, fmt: 'n', sum: 'count' },
  { key: 'flc', label: 'Flc', full: 'Flaccid grabs: dropped within a second', at: END_FLACCID, fmt: 'n', sum: 'bad', where: 'end', modes: 'flag', opt: true },
  { key: 'drop', label: 'Drop', full: 'Drops', at: 12, fmt: 'n', sum: 'bad' },
  { key: 'hold', label: 'Hold', full: 'Hold: time carrying', at: 7, fmt: 't', sum: 'count' },
  { key: 'ho', label: 'HO', full: 'Handoffs: your flag went to a teammate within a second', at: END_HANDOFFS, fmt: 'n', sum: 'count', where: 'end', modes: 'flag', opt: true },
  { key: 'good', label: 'Good', full: 'Good handoffs: led to a capture (Neutral flag: a long carry)', at: END_GOOD, fmt: 'n', sum: 'count', where: 'end', modes: 'flag', opt: true },
  { key: 'rb', label: 'RB', full: 'Raptor Boats: bank shots thrown or caught', at: 15, fmt: 'n', sum: 'rate', modes: 'egg' },
  { key: 'ta', label: 'TA', full: 'Takeaways: took the egg from the other side', at: EGG_TAKEAWAYS, fmt: 'n', sum: 'count', modes: 'egg' },
  { key: 'to', label: 'TO', full: 'Turnovers: lost the egg to the other side', at: EGG_TURNOVERS, fmt: 'n', sum: 'bad', modes: 'egg' },
  { key: 'use', label: 'Use', full: 'Usage: your hold of your side’s while you played', at: EGG_USAGE, fmt: 'pct', sum: 'rate', modes: 'egg' },
  { key: 'tag', label: 'Tag', full: 'Tags', at: 4, fmt: 'n', sum: 'count' },
  { key: 'pop', label: 'Pop', full: 'Popped', at: 5, fmt: 'n', sum: 'bad' },
  { key: 'ret', label: 'Ret', full: 'Returns', at: 6, fmt: 'n', sum: 'count', modes: 'flag' },
  { key: 'prev', label: 'Prev', full: 'Prevent: time on defense with your flag home', at: 8, fmt: 't', sum: 'count', modes: 'flag' },
  { key: 'blk', label: 'Blk', full: 'Blocks: bodied an enemy chasing your carrier', at: END_BLOCKS, fmt: 'n', sum: 'count', where: 'end', modes: 'flag', opt: true },
  { key: 'btn', label: 'Btn', full: 'Button support: time holding a button for your carrier', at: END_SUPPORT, fmt: 't', sum: 'count', where: 'end', modes: 'flag', opt: true },
  { key: 'kept', label: 'Kept', full: 'Kept flags: holding a flag at the end', at: END_KEPT, fmt: 'n', sum: 'count', where: 'end', modes: 'flag', opt: true },
  { key: 'pu', label: 'PU', full: 'Power-ups taken', at: 13, fmt: 'n', sum: 'count' },
  { key: 'time', label: 'Time', full: 'Time played', at: 14, fmt: 't', sum: 'none' },
  { key: 'ping', label: 'Ping', full: 'Ping in milliseconds', at: 11, fmt: 'ping', sum: 'none', where: 'live' },
];

/* the columns for a map's mode, on the in-game board (live) or the end screen (end); `has(at)`: does anyone have a
   value in that cell (the end screen leaves out an optional column nobody has) */
export function statCols(mode: string | undefined, where: 'live' | 'end', has?: (at: number) => boolean): StatCol[] {
  const egg = mode === 'egg';
  return STAT_COLS.filter((c) => (!c.where || c.where === where) && (!c.modes || (c.modes === 'egg') === egg) && !(where === 'end' && c.opt && has && !has(c.at)));
}

/* a cell as the table writes it: a dash for a count the room never kept (-1), m:ss for time */
export function statText(c: StatCol, v: number): string {
  if (c.fmt === 'ping') return v < 0 ? '' : String(v);
  if (v < 0) return '-';
  if (c.fmt === 't') {
    const s = Math.max(0, Math.round(v));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  if (c.fmt === 'pct') return `${v}%`;
  return String(v);
}

/* a team's total in a column, or null where a total means nothing (ratings, time played, ping) */
export function statTotal(c: StatCol, vals: readonly number[]): number | null {
  if (c.sum !== 'count' && c.sum !== 'bad') return null;
  return vals.reduce((a, v) => a + Math.max(0, v), 0);
}

/* the end's stats laid out as a row (the live row's cells, usage at 21, then blocks, button time, handoffs, good
   handoffs, flaccid grabs, kept flags) */
export function endRow(id: number, st: PlayerStats): number[] {
  return [
    id, st.score, st.captures, st.grabs, st.tags, st.pops, st.returns, Math.floor(st.holdTicks / TICK_RATE), Math.floor(st.preventTicks / TICK_RATE),
    st.off ?? 0, st.def ?? 0, -1, st.drops, st.powerups, Math.floor(st.playTicks / TICK_RATE), st.banks ?? 0, st.sup ?? 0, st.assists ?? 0,
    ...eggEndCells(st).slice(1), st.blocks ?? 0, Math.floor((st.supportTicks ?? 0) / TICK_RATE),
    st.handoffs ?? 0, st.goodHandoffs ?? 0, st.flaccids ?? 0, st.kept ?? 0,
  ];
}

/* The order: by a column (most first, or least with asc), else by score; ties by team, then name. A dash (-1) sorts
   below every count. key 'name': by name, A first (asc false: Z first). */
export interface StatSort { key: string; asc: boolean }
interface SortPlayer { id: number; team: number; name: string }
export function sortPlayers<P extends SortPlayer>(players: readonly P[], val: (id: number, at: number) => number, cols: readonly StatCol[], sort: StatSort | null): P[] {
  const col = sort ? cols.find((c) => c.key === sort.key) : undefined;
  const score = (p: P) => val(p.id, 1);
  const tie = (a: P, b: P) => a.team - b.team || a.name.localeCompare(b.name) || a.id - b.id;
  const out = players.slice();
  if (sort?.key === 'name') return out.sort((a, b) => (sort.asc ? 1 : -1) * a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || tie(a, b));
  if (!col) return out.sort((a, b) => score(b) - score(a) || tie(a, b));
  /* (ping: a bot's -1 is no ping, after everyone's) */
  const key = (p: P) => { const v = val(p.id, col.at); return v < 0 ? (col.fmt === 'ping' ? Infinity : -Infinity) : v; };
  const dir = (a: number, b: number) => (a === b ? 0 : col.fmt === 'ping' && (a === Infinity || b === Infinity) ? (a === Infinity ? 1 : -1) : sort!.asc ? (a < b ? -1 : 1) : (a > b ? -1 : 1));
  return out.sort((a, b) => dir(key(a), key(b)) || score(b) - score(a) || tie(a, b));
}

/* a header click: a new column starts most first (a name A first), the same column flips; back to the default order
   after both ways */
export function nextSort(cur: StatSort | null, key: string): StatSort | null {
  if (!cur || cur.key !== key) return { key, asc: key === 'name' };
  if (cur.asc === (key === 'name')) return { key, asc: !cur.asc };
  return null;
}
