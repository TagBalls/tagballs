import { TICK_RATE } from '../../shared/constants';
import type { StatCol } from '../game/statCols';

type Bag = Record<string, number | null | undefined>;
/* how a column reads its bag: a total over its games, or the all-time total a game or a minute */
type ColKind = 'total' | 'game' | 'min';
export interface PeriodCol {
  key: string;
  label: string;
  /* the header's tooltip */
  title?: string;
  kind: ColKind;
  /* Best R300: set apart */
  best?: boolean;
  /* undefined until it loads (the career numbers): blank cells, not dashes */
  bag?: Bag;
  /* seconds played in it (every game on your own profile, server/profileDays.ts play pairs), else the bag's play ticks */
  playSecs?: number;
}
type RowFmt = 'n' | 't' | 'win' | 'played' | 'avg' | 'rating';
interface RowSpec {
  key: string;
  label: string;
  fmt: RowFmt;
  tip?: string;
  deep?: boolean;
  /* a game and a minute mean nothing for it (counts of games, win %, averages) */
  noRate?: boolean;
  help?: string;
}
export const STAT_ROWS: readonly RowSpec[] = [
  { key: 'games', label: 'Games', fmt: 'n', noRate: true },
  { key: 'win', label: 'Win %', fmt: 'win', tip: 'Ties count as half', noRate: true },
  { key: 'wins', label: 'Wins', fmt: 'n', noRate: true },
  { key: 'losses', label: 'Losses', fmt: 'n', noRate: true },
  { key: 'play', label: 'Time played', fmt: 'played', noRate: true },
  { key: 'captures', label: 'Captures', fmt: 'n' },
  { key: 'assists', label: 'Assists', fmt: 'n', deep: true, tip: 'A teammate capped soon after you returned, handed off or blocked for them' },
  { key: 'grabs', label: 'Grabs', fmt: 'n' },
  { key: 'flaccids', label: 'Flaccid grabs', fmt: 'n', deep: true, tip: 'Grabs dropped within a second' },
  { key: 'drops', label: 'Drops', fmt: 'n' },
  { key: 'hold', label: 'Hold', fmt: 't', tip: 'Time holding a flag' },
  { key: 'handoffs', label: 'Handoffs', fmt: 'n', deep: true, tip: 'Your flag went to a teammate within a second' },
  { key: 'good_handoffs', label: 'Good handoffs', fmt: 'n', deep: true, tip: 'Handoffs that led to a cap' },
  { key: 'tags', label: 'Tags', fmt: 'n' },
  { key: 'pops', label: 'Popped', fmt: 'n' },
  { key: 'returns', label: 'Returns', fmt: 'n' },
  { key: 'prevent', label: 'Prevent', fmt: 't', tip: 'Time keeping your flag safe' },
  { key: 'blocks', label: 'Blocks', fmt: 'n', deep: true, tip: 'Bodied an enemy chasing your carrier' },
  { key: 'support', label: 'Button support', fmt: 't', deep: true, tip: 'Holding a button for your carrier', help: 'Support' },
  { key: 'kept', label: 'Kept flags', fmt: 'n', deep: true, tip: 'Holding a flag when the game ended' },
  { key: 'powerups', label: 'Powerups', fmt: 'n' },
  { key: 'bombs', label: 'Bombs', fmt: 'n' },
  { key: 'score', label: 'Avg score', fmt: 'avg', tip: 'Average rating for a game: 50 is average', noRate: true },
  { key: 'off', label: 'Offense', fmt: 'rating', tip: 'Average offense for a game, 50 is average', noRate: true, help: 'O' },
  { key: 'def', label: 'Defense', fmt: 'rating', tip: 'Average defense for a game, 50 is average', noRate: true, help: 'D' },
  { key: 'sup', label: 'Support', fmt: 'rating', tip: 'Average support for a game, 50 is average', noRate: true, help: 'S' },
];

const DASH = '–';
const num = (b: Record<string, unknown>, k: string) => {
  const v = b[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};
/* ticks as m:ss (hold, prevent: minutes can run past 60, as the old tables wrote them) */
const mss = (ticks: number) => {
  const s = Math.max(0, Math.round(ticks / TICK_RATE));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/* one cell. hm: seconds as hours and minutes (the site's words, i18n account.profilePlayTime.hm) */
export function cellText(row: RowSpec, col: PeriodCol, hm: (secs: number) => string): string {
  const b = col.bag;
  if (!b) return '';
  const games = num(b, 'games') ?? 0;
  if (col.kind !== 'total') {
    if (row.noRate) return DASH;
    const v = num(b, row.key);
    if (v === null) return DASH;
    if (col.kind === 'game') {
      if (!games) return DASH;
      return row.fmt === 't' ? mss(v / games) : (v / games).toFixed(2);
    }
    const mins = (num(b, row.deep ? 'tplay' : 'play') ?? 0) / TICK_RATE / 60;
    if (!mins) return DASH;
    return row.fmt === 't' ? `${(v / TICK_RATE / mins).toFixed(1)}s` : (v / mins).toFixed(2);
  }
  switch (row.fmt) {
    case 'win': {
      if (!games) return DASH;
      const wins = num(b, 'wins') ?? 0;
      /* (the profile's all-time totals carry no ties: the games neither won nor lost) */
      const ties = num(b, 'ties') ?? Math.max(0, games - wins - (num(b, 'losses') ?? 0));
      return `${Math.round(((wins + ties * 0.5) / games) * 100)}%`;
    }
    case 'played': {
      const secs = col.playSecs ?? (num(b, 'play') === null ? null : num(b, 'play')! / TICK_RATE);
      return secs === null ? DASH : hm(secs);
    }
    case 'avg': {
      const v = num(b, row.key);
      return v === null || !games ? DASH : String(Math.round(v));
    }
    case 'rating': {
      const v = num(b, row.key);
      return v === null ? DASH : String(Math.round(v));
    }
    case 't': {
      const v = num(b, row.key);
      return v === null ? DASH : mss(v);
    }
    default: {
      const v = num(b, row.key);
      return v === null ? DASH : v.toLocaleString('en-US');
    }
  }
}

/* What the first table is made from: the profile's payload (/api/profile: totals, days, windows) and the career
   numbers (/api/stats/player, null until they load). */
type Window = Record<string, number>;
interface PeriodInput {
  /* the profile's all-time totals (db.ts careerTotals: score is a sum, no ties, bombs kept) */
  totals: Bag;
  /* the player's calendar periods (server/profileDays.ts), only when this viewer may see them */
  saved?: { today: Bag; week: Bag; month: Bag; season: Bag | null } | null;
  /* seconds played per period (play pairs), with saved */
  play?: { today: [number, number]; week: [number, number]; month: [number, number]; season: [number, number] | null; all: [number, number] } | null;
  /* server/history.ts statTables windows (masked for such a viewer: no today, week or month) */
  windows?: { rolling?: Window; best?: Window } | null;
  /* server/matchStats.ts playerStats career sums (deeper stats, drops, ties, ratings; score an average) */
  career?: Bag | null;
  labels: { today: string; week: string; month: string; season: string; all: string };
  /* Best R300's tooltip: its dates */
  bestTip?: string;
}
export function periodCols(i: PeriodInput): PeriodCol[] {
  const cols: PeriodCol[] = [];
  if (i.saved) {
    for (const k of ['today', 'week', 'month', 'season'] as const) {
      const bag = i.saved[k];
      if (!bag) continue;
      const p = i.play?.[k];
      cols.push({ key: k, label: i.labels[k], kind: 'total', bag, playSecs: p ? p[0] : undefined });
    }
  }
  /* all time: the totals (shown at once) over the career sums for what the totals don't keep */
  const t = i.totals;
  const tg = num(t, 'games') ?? 0;
  const all: Bag = { ...(i.career ?? {}), ...t, score: tg ? (num(t, 'score') ?? 0) / tg : i.career?.score ?? null };
  /* (no ties in the totals: the career's, while they count the same games) */
  if (i.career && num(i.career, 'games') === tg) all.ties = i.career.ties;
  else delete all.ties;
  cols.push({ key: 'all', label: i.labels.all, kind: 'total', bag: all, playSecs: i.play?.all ? i.play.all[0] : undefined });
  /* a game and a minute: over the career sums, as the Career table had them (blank until they load) */
  cols.push({ key: 'game', label: 'A game', title: 'All time, a game', kind: 'game', bag: i.career ?? undefined });
  cols.push({ key: 'min', label: 'A minute', title: 'All time, a minute played', kind: 'min', bag: i.career ?? undefined });
  if (i.windows?.rolling) cols.push({ key: 'rolling', label: 'Rolling 300', title: 'Your last 300 games', kind: 'total', bag: i.windows.rolling });
  if (i.windows?.best) cols.push({ key: 'best', label: 'Best R300', title: i.bestTip, kind: 'total', bag: i.windows.best, best: true });
  return cols;
}

/* ---------- the per-mode table ---------- */
/* a mode's row as the shared table lays a row out: cells by position (0 is the row's id); no column lights a best
   cell (one mode alone would light them all) */
export const MODE_COLS: readonly StatCol[] = [
  { key: 'games', label: 'Games', full: 'Games played', at: 1, fmt: 'n', sum: 'none' },
  { key: 'win', label: 'Win %', full: 'Win %: ties count as half', at: 2, fmt: 'pct', sum: 'none' },
  { key: 'caps', label: 'Caps', full: 'Captures a game', at: 3, fmt: 'n', sum: 'none' },
  { key: 'ast', label: 'Ast', full: 'Assists a game', at: 4, fmt: 'n', sum: 'none' },
  { key: 'grab', label: 'Grab', full: 'Grabs a game', at: 5, fmt: 'n', sum: 'none' },
  { key: 'drop', label: 'Drop', full: 'Drops a game', at: 6, fmt: 'n', sum: 'none' },
  { key: 'hold', label: 'Hold', full: 'Hold a game: time carrying', at: 7, fmt: 't', sum: 'none' },
  { key: 'tag', label: 'Tag', full: 'Tags a game', at: 8, fmt: 'n', sum: 'none' },
  { key: 'pop', label: 'Pop', full: 'Popped a game', at: 9, fmt: 'n', sum: 'none' },
  { key: 'ret', label: 'Ret', full: 'Returns a game', at: 10, fmt: 'n', sum: 'none' },
  { key: 'prev', label: 'Prev', full: 'Prevent a game: time on defense with your flag home', at: 11, fmt: 't', sum: 'none' },
  { key: 'pu', label: 'PU', full: 'Power-ups a game', at: 12, fmt: 'n', sum: 'none' },
  { key: 'score', label: 'Score', full: 'Average score: 50 is average', at: 13, fmt: 'n', sum: 'none', tint: 'score' },
  { key: 'o', label: 'O', full: 'Average offense rating', at: 14, fmt: 'n', sum: 'none', tint: 'o' },
  { key: 'd', label: 'D', full: 'Average defense rating', at: 15, fmt: 'n', sum: 'none', tint: 'd' },
  { key: 's', label: 'S', full: 'Average support rating', at: 16, fmt: 'n', sum: 'none', tint: 's' },
];
interface ModeRow { id: number; team: number; name: string; mode: string; cells: number[] }
/* a count a game to two places; seconds a game whole; a missing rating -1 (the table's dash) */
export function modeRows(modes: readonly (Record<string, unknown> & { mode: string })[], label: (mode: string) => string): ModeRow[] {
  return modes.map((m, i) => {
    const games = num(m, 'games') ?? 0;
    const each = (k: string) => (games ? Math.round(((num(m, k) ?? 0) / games) * 100) / 100 : 0);
    const secs = (k: string) => (games ? Math.round((num(m, k) ?? 0) / TICK_RATE / games) : 0);
    const rate = (k: string) => { const v = num(m, k); return v === null ? -1 : Math.round(v); };
    const wins = num(m, 'wins') ?? 0, ties = num(m, 'ties') ?? 0;
    const win = games ? Math.round(((wins + ties * 0.5) / games) * 100) : -1;
    const cells = [i + 1, games, win, each('captures'), each('assists'), each('grabs'), each('drops'), secs('hold'), each('tags'), each('pops'), each('returns'), secs('prevent'), each('powerups'), rate('score'), rate('off'), rate('def'), rate('sup')];
    return { id: i + 1, team: 0, name: label(m.mode), mode: m.mode, cells };
  });
}
