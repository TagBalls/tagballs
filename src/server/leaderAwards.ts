/* Leaderboard rewards (shared/leaderAwards.ts has the periods and amounts). When a day, week or month ends (UTC), the
 final top 10 of the points board (score in rated games, what the Leaders page counts) is paid once: the top 3 get that
 period's flair, all ten get XP. Ties go to whoever reached the total first (earlier last game), then the lower user id.

 Runs on its own: every minute on Node (index.ts) and from the World Durable Object's alarm on Cloudflare (worker.ts).
 Each place is a row in leader_awards, written before it's paid, so a check that runs twice or late pays nothing twice.
 Rank 0 marks a period as done (also when nobody played). A late check catches up the last 2 closed periods of each
 kind; older ones are never paid.

 GET /api/leaders/awards   the last closed day, week and month: top 3 with what they won */
import { AWARD_PERIODS, AWARD_PLACES, AWARD_XP, awardFlair, periodBefore, periodEnd, periodStart, type AwardPeriod } from '../shared/leaderAwards';
import { levelForXp } from '../shared/protocol';
import { LEVEL_FLAIRS } from '../shared/unlocks';
import type { Db, Sql } from './db';
import { grantFlair } from './records';
import { levelMilestone, logActivity } from './activity';
import { notify } from './notify';
import { FLAIR_BY_ID } from '../shared/flairs';

const ORD = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;
const PERIOD_WORDS: Record<AwardPeriod, string> = { day: "yesterday's", week: "last week's", month: "last month's" };

const CATCH_UP = 2;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function leaderAwardsSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS leader_awards (period TEXT NOT NULL, start INTEGER NOT NULL, rank INTEGER NOT NULL, user_id INTEGER NOT NULL, value INTEGER NOT NULL DEFAULT 0, xp INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY (period, start, rank))');
}

/* the final board of a closed period: places 1 to 10 */
function finalBoard(sql: Sql, start: number, end: number) {
  return sql.all<{ user_id: number; value: number; last: number }>(
    /* (by end time, gp_ended (db.ts): a day's board reads that day's games, not every rated game: 10.6 -> 1.1 ms at 500k) */
    `SELECT gp.user_id, SUM(gp.score) value, MAX(gp.ended) last FROM game_players gp INDEXED BY gp_ended JOIN users u ON u.id = gp.user_id
     WHERE gp.ended >= ? AND gp.ended < ? AND gp.ranked = 1 GROUP BY gp.user_id HAVING value > 0
     ORDER BY value DESC, last ASC, gp.user_id ASC LIMIT ${AWARD_PLACES}`,
    start, end,
  );
}

/* Pays one closed period, once. Returns how many places were paid now. */
function payPeriod(db: Db, period: AwardPeriod, start: number, now = Date.now()) {
  const { sql } = db;
  if (sql.get('SELECT 1 FROM leader_awards WHERE period = ? AND start = ? AND rank = 0', period, start)) return 0;
  const end = periodEnd(period, start);
  if (end > now) return 0;
  let paid = 0;
  finalBoard(sql, start, end).forEach((r, i) => {
    const rank = i + 1, xp = AWARD_XP[period][i] ?? 0;
    /* the row first: if it's already there, this place was paid */
    if (sql.run('INSERT OR IGNORE INTO leader_awards (period, start, rank, user_id, value, xp, at) VALUES (?, ?, ?, ?, ?, ?, ?)', period, start, rank, r.user_id, r.value, xp, now).changes === 0) return;
    paid++;
    const before = db.userById(r.user_id)?.xp ?? 0;
    db.addXp(xp, r.user_id);
    const flair = awardFlair(period, rank);
    /* one bell line for the finish (it names the flair, so the flair's own achievement line is skipped) */
    if (flair) grantFlair(db, r.user_id, flair, { quiet: true });
    const fl = flair ? FLAIR_BY_ID[flair]?.name : undefined;
    notify(sql, r.user_id, 'notice', null, {
      text: `You finished ${ORD(rank)} on ${PERIOD_WORDS[period]} leaderboard: +${xp} XP${fl ? ` and the ${fl} flair` : ''}.`,
      join: `/leaders?board=score&period=${period}`,
      ...(flair ? { flair } : {}),
    });
    /* the XP can pass a degree: its flair and feed line now, not at the next game */
    const lb = levelForXp(before), la = levelForXp(before + xp);
    for (const [f, deg] of Object.entries(LEVEL_FLAIRS)) if (la >= deg) grantFlair(db, r.user_id, f);
    const milestone = levelMilestone(lb, la);
    if (milestone) logActivity(db, r.user_id, 'level', { level: milestone }, now);
    if (rank <= 3) logActivity(db, r.user_id, 'leader', { period, rank }, now);
  });
  sql.run('INSERT OR IGNORE INTO leader_awards (period, start, rank, user_id, value, xp, at) VALUES (?, ?, 0, 0, 0, 0, ?)', period, start, now);
  return paid;
}

/* Pays every period that closed and isn't paid yet (the last CATCH_UP of each kind). Safe to call any time. */
function payLeaderAwards(db: Db, now = Date.now()) {
  let paid = 0;
  for (const period of AWARD_PERIODS) {
    const starts: number[] = [];
    let s = periodStart(period, now);
    for (let i = 0; i < CATCH_UP; i++) starts.unshift((s = periodBefore(period, s)));
    for (const start of starts) paid += payPeriod(db, period, start, now);
  }
  return paid;
}

/* the same, for timers: a failure is logged and the next check tries again */
export function runLeaderAwards(db: Db, now = Date.now()) {
  try {
    const n = payLeaderAwards(db, now);
    if (n) console.log(`leader awards: paid ${n} places`);
  } catch (e) {
    console.error('leader awards', e);
  }
}

/* when the next period can close: just after the next UTC midnight (every period ends on one) */
export const nextAwardCheck = (now = Date.now()) => periodEnd('day', periodStart('day', now)) + 5_000;

export async function leaderAwardsRoute(ctx: { db: Db }, req: Request, path: string): Promise<Response | null> {
  if (path !== '/api/leaders/awards') return null;
  if (req.method !== 'GET') return json(405, { error: 'Not allowed.' });
  const now = Date.now();
  const periods = AWARD_PERIODS.map((period) => {
    const start = periodBefore(period, periodStart(period, now));
    const rows = ctx.db.sql.all<{ rank: number; value: number; xp: number; name: string; displayName: string | null; flair: string | null; plus: number }>(
      `SELECT a.rank, a.value, a.xp, u.name, u.display_name displayName, u.flair, (u.plus_until > ?) plus
       FROM leader_awards a JOIN users u ON u.id = a.user_id WHERE a.period = ? AND a.start = ? AND a.rank BETWEEN 1 AND 3 ORDER BY a.rank`,
      now, period, start,
    );
    return { period, start, end: periodEnd(period, start), rows: rows.map((r) => ({ ...r, award: awardFlair(period, r.rank) })) };
  });
  return json(200, { periods });
}
