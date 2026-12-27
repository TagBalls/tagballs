import type { Db, Sql } from './db';
import { IN_JSON, jsonList } from './sqlChunks';
import {
  STYLE_AXES, STYLE_MIN_GAMES, STYLE_QUEUES, STYLE_VIEWS, STYLE_WINDOW, addRow, addSums, cutsOf, emptySums, ratesOf, styleCard,
  type StyleCard, type StyleCuts, type StyleQueue, type StyleRow, type StyleSums, type StyleView,
} from '../shared/playStyle';

const STYLE_EVERY_MS = 6 * 3600_000;
/* ranked rows a step sums (all modes counted for the step's end: the sums read the three modes' rows in it) */
const STEP_ROWS = 5_000;
/* the most work one tick does before handing World back (at least one step) */
const STEP_BUDGET_MS = 40;
/* players kept per view for the cut points; past this, a uniform sample of them */
const SAMPLE_MAX = 20_000;
const KEY = 'play-style-cuts';

/* the columns a style row needs, as game_players names them */
const STYLE_COLS = 'result, play, captures, grabs, drops, hold, tags, pops, returns, prevent, assists, good_handoffs, blocks, score, off, def, sup';
const SUMS_SQL = `COUNT(*) games, COALESCE(SUM(result = 1), 0) wins, COALESCE(SUM(play), 0) play, COALESCE(SUM(captures), 0) captures,
  COALESCE(SUM(grabs), 0) grabs, COALESCE(SUM(drops), 0) drops, COALESCE(SUM(hold), 0) hold, COALESCE(SUM(tags), 0) tags,
  COALESCE(SUM(pops), 0) pops, COALESCE(SUM(returns), 0) returns, COALESCE(SUM(prevent), 0) prevent,
  COALESCE(SUM(CASE WHEN assists IS NOT NULL THEN assists END), 0) assists,
  COALESCE(SUM(CASE WHEN assists IS NOT NULL THEN COALESCE(good_handoffs, 0) END), 0) goodHandoffs,
  COALESCE(SUM(CASE WHEN assists IS NOT NULL THEN COALESCE(blocks, 0) END), 0) blocks,
  COALESCE(SUM(CASE WHEN assists IS NOT NULL THEN play END), 0) deepPlay,
  COALESCE(SUM(CASE WHEN rated THEN off END), 0) off, COALESCE(SUM(CASE WHEN rated THEN def END), 0) def,
  COALESCE(SUM(CASE WHEN rated THEN sup END), 0) sup, COALESCE(SUM(rated), 0) rated`;
const RATED_SQL = '(score > 0 AND off IS NOT NULL AND def IS NOT NULL AND sup IS NOT NULL)';

/* ---------- the cut points ---------- */

interface Run {
  lo: number;
  seen: Record<StyleView, number>;
  /* per view, per side: the sample's rates (NaN: none) */
  vals: Record<StyleView, number[][]>;
  seed: number;
  max: number;
}
interface State { cuts: StyleCuts | null | undefined; run: Run | null }
const states = new WeakMap<Sql, State>();
const stateOf = (sql: Sql): State => {
  let s = states.get(sql);
  if (!s) states.set(sql, (s = { cuts: undefined, run: null }));
  return s;
};

/* the cut points last worked out (null: never yet) */
function styleCutsOf(db: Db): StyleCuts | null {
  const st = stateOf(db.sql);
  if (st.cuts === undefined) {
    const raw = db.setting(KEY);
    let c: StyleCuts | null = null;
    try {
      c = raw ? (JSON.parse(raw) as StyleCuts) : null;
    } catch {
      c = null;
    }
    st.cuts = c && c.v === 1 ? c : null;
  }
  return st.cuts;
}

const newRun = (max = SAMPLE_MAX): Run => ({
  lo: -1,
  seen: { all: 0, ctf: 0, nf: 0, egg: 0 },
  vals: Object.fromEntries(STYLE_VIEWS.map((v) => [v, STYLE_AXES[v].map(() => [] as number[])])) as Record<StyleView, number[][]>,
  seed: 7,
  max,
});

/* one player's rates into a view's sample (reservoir: every player has the same chance to be in it) */
function sample(run: Run, view: StyleView, s: StyleSums) {
  if (s.games < STYLE_MIN_GAMES) return;
  const n = ++run.seen[view];
  let at = n - 1;
  if (n > run.max) {
    run.seed = (Math.imul(run.seed, 1103515245) + 12345) & 0x7fffffff;
    at = Math.floor((run.seed / 2 ** 31) * n);
    if (at >= run.max) return;
  }
  const r = ratesOf(view, s);
  const cols = run.vals[view];
  for (let i = 0; i < cols.length; i++) cols[i][at] = r[i] ?? NaN;
}

/* every (account, mode) sum for accounts with ids in (lo, hi] */
const sumsIn = (sql: Sql, lo: number, hi: number) =>
  sql.all<StyleSums & { user_id: number; queue: StyleQueue }>(
    `SELECT user_id, queue, ${SUMS_SQL} FROM (
       SELECT user_id, queue, ${STYLE_COLS}, ${RATED_SQL} rated, ROW_NUMBER() OVER (PARTITION BY user_id, queue ORDER BY ended DESC, rowid DESC) rn
       FROM game_players WHERE ranked = 1 AND queue IN ${IN_JSON} AND user_id > ? AND user_id <= ?)
     WHERE rn <= ${STYLE_WINDOW} GROUP BY user_id, queue ORDER BY user_id`,
    jsonList(STYLE_QUEUES), lo, hi,
  );

/* one step of a run: true when there's more */
function step(sql: Sql, run: Run): boolean {
  const hi = sql.get<{ id: number }>('SELECT user_id id FROM game_players WHERE ranked = 1 AND user_id > ? ORDER BY user_id LIMIT 1 OFFSET ?', run.lo, STEP_ROWS - 1)?.id ?? null;
  const rows = sumsIn(sql, run.lo, hi ?? Number.MAX_SAFE_INTEGER);
  let i = 0;
  while (i < rows.length) {
    const user = rows[i].user_id;
    const all = emptySums();
    for (; i < rows.length && rows[i].user_id === user; i++) {
      const r = rows[i];
      sample(run, r.queue, r);
      addSums(all, r);
    }
    sample(run, 'all', all);
  }
  if (hi === null) return false;
  run.lo = hi;
  return true;
}

function finish(db: Db, run: Run, now: number): StyleCuts {
  const cuts: StyleCuts = { v: 1, at: now, views: {} };
  for (const v of STYLE_VIEWS) cuts.views[v] = { n: run.seen[v], cuts: run.vals[v].map((col) => cutsOf(col)) };
  db.setSetting(KEY, JSON.stringify(cuts));
  stateOf(db.sql).cuts = cuts;
  return cuts;
}

/* A slice of the rollup when one is due or under way (World's alarm, the Node server's timer): steps until
   budgetMs has gone. true: a run is under way, call again soon. Errors end the run (the old cut points stay). */
export function playStyleTick(db: Db, now = Date.now(), budgetMs = STEP_BUDGET_MS, every = STYLE_EVERY_MS): boolean {
  const st = stateOf(db.sql);
  if (!st.run) {
    const c = styleCutsOf(db);
    if (c && now - c.at < every) return false;
    st.run = newRun();
  }
  const t0 = Date.now();
  try {
    do {
      if (!step(db.sql, st.run)) {
        finish(db, st.run, now);
        st.run = null;
        return false;
      }
    } while (Date.now() - t0 < budgetMs);
  } catch (e) {
    st.run = null;
    throw e;
  }
  return true;
}

/* ---------- one player's card ---------- */

/* their sums over their last STYLE_WINDOW ranked games in each mode: one read per mode in the gp_user_queue index's
   own order (user, queue, ranked, ended, then the row: no sort), so it stops at STYLE_WINDOW rows. The rollup takes
   the same games (newest end first, the later row on a tie). */
function styleSumsOf(sql: Sql, userId: number) {
  const out: Partial<Record<StyleQueue, StyleSums>> = {};
  for (const q of STYLE_QUEUES) {
    const rows = sql.all<StyleRow>(`SELECT ${STYLE_COLS} FROM game_players WHERE user_id = ? AND queue = ? AND ranked = 1 ORDER BY ended DESC, rowid DESC LIMIT ${STYLE_WINDOW}`, userId, q);
    if (!rows.length) continue;
    const s = emptySums();
    for (const r of rows) addRow(s, r);
    out[q] = s;
  }
  return out;
}

/* the profile's card: null with no ranked games in the three modes */
export function playStyleOf(db: Db, userId: number): StyleCard | null {
  return styleCard(styleSumsOf(db.sql, userId), styleCutsOf(db));
}

