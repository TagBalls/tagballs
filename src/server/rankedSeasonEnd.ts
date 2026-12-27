import type { Db } from './db';
import { RANKED, RANKED_FAMILIES, RANKED_GAME_NAME, RANKED_LIVE, type RankedFamily } from '../shared/ranked';
import { TIERS, tierFor } from '../shared/ranks';
import { rankedFlairId } from '../shared/rankedFlairs';
import { BOARD_MIN } from '../shared/boardMin';
import { RANKED_TIERS, RANKED_TIERS2_LIVE, rankedBand, rankedCuts, rankedTierFor, rankedTierInfo, rankedTierMax, rankedTopNeed, type RankedCuts } from '../shared/rankedTiers';
import { rankedSeasonNow, seasonExtCached } from './rankedSeasons';
import { seasonEnd, type SeasonExtends } from '../shared/seasons';
import { rankedSchema } from './rankedStore';
import { grantFlair } from './records';
import { notify } from './notify';

const RANKED_END_PAGE = 500;
/* pages a call runs before it lets the alarm come back (a call stays well under a second) */
const RANKED_END_PAGES = 40;

type Run = { done: number; place: number; last_r: number | null; last_user: number | null; granted: number };

function onBoardAtEnd(end: number): { sql: string; args: unknown[] } {
  return {
    sql: `(s.games >= ? AND COALESCE((SELECT g.games FROM ranked_ratings g WHERE g.user_id = s.user_id AND g.family = s.family), 0)
        - (SELECT COUNT(*) FROM ranked_match_players p JOIN ranked_matches m ON m.id = p.match_id
          WHERE p.user_id = s.user_id AND p.ended >= ? AND m.family = s.family) >= ?
      AND EXISTS (SELECT 1 FROM ranked_match_players p JOIN ranked_matches m ON m.id = p.match_id
        WHERE p.user_id = s.user_id AND p.ended >= ? AND p.ended < ? AND m.family = s.family AND m.season = s.season)
      AND COALESCE((SELECT CASE WHEN g.last < ? THEN g.rd >= ? END FROM ranked_ratings g WHERE g.user_id = s.user_id AND g.family = s.family),
        (SELECT json_extract(p.shown, '$.settling') FROM ranked_match_players p JOIN ranked_matches m ON m.id = p.match_id
          WHERE p.user_id = s.user_id AND p.ended < ? AND m.family = s.family AND m.season = s.season ORDER BY p.ended DESC LIMIT 1), 0) = 0)`,
    args: [BOARD_MIN.rankedSeason, end, BOARD_MIN.ranked, end - RANKED.boardIdleMs, end, end, RANKED.boardRd, end],
  };
}

/* Run every finished season's end, at most `pages` pages in all. Back: the seasons finished in this call and whether
   any season still has pages left. */
function rankedSeasonEnd(db: Db, now = Date.now(), o: { family?: RankedFamily; page?: number; pages?: number } = {}): { finished: number[]; more: boolean } {
  const sql = db.sql, family = o.family ?? 'capture', size = o.page ?? RANKED_END_PAGE;
  let pages = o.pages ?? RANKED_END_PAGES;
  rankedSchema(sql);
  const cur = rankedSeasonNow(db, now);
  const finished: number[] = [];
  const seasons = sql.all<{ season: number }>('SELECT DISTINCT season FROM ranked_seasons WHERE family = ? AND season < ? ORDER BY season', family, cur).map((x) => x.season);
  for (const n of seasons) {
    sql.run('INSERT OR IGNORE INTO ranked_season_runs (season, family, at) VALUES (?, ?, ?)', n, family, now);
    const run = sql.get<Run>('SELECT done, place, last_r, last_user, granted FROM ranked_season_runs WHERE season = ? AND family = ?', n, family)!;
    if (run.done) continue;
    /* (the ranked tiers, shared/rankedTiers.ts: the top three by place on the season board as it stood at the season's
       end, the live board's own rule (onBoardAtEnd); a finished season's rows never change, so every page and a resumed
       run read the same cuts. Its final tier from the final rating; the peak's tier its band, or the final tier when
       higher. Off the board: the band, as the live view showed it) */
    let cuts: RankedCuts | null = null;
    const on = RANKED_TIERS2_LIVE ? onBoardAtEnd(endOf(db, n)) : null;
    if (on) {
      const of = sql.get<{ n: number }>(`SELECT COUNT(*) n FROM ranked_seasons s WHERE s.family = ? AND s.season = ? AND ${on.sql}`, family, n, ...on.args)?.n ?? 0;
      const need = rankedTopNeed(of);
      cuts = rankedCuts(of, need ? sql.all<{ r: number }>(`SELECT s.r FROM ranked_seasons s WHERE s.family = ? AND s.season = ? AND ${on.sql} ORDER BY s.r DESC LIMIT ?`, family, n, ...on.args, need).map((x) => x.r) : []);
    }
    while (true) {
      if (pages-- <= 0) return { finished, more: true };
      const after = run.last_r === null ? '' : 'AND (r < ? OR (r = ? AND user_id > ?))';
      const rows = sql.all<{ user_id: number; r: number; peak: number; games: number; wins: number; onb?: number }>(
        `SELECT user_id, r, peak, games, wins${on ? `, ${on.sql} onb` : ''} FROM ranked_seasons s WHERE family = ? AND season = ? AND games >= ? ${after} ORDER BY r DESC, user_id ASC LIMIT ?`,
        ...(on ? on.args : []), family, n, RANKED.seasonPlacement, ...(run.last_r === null ? [] : [run.last_r, run.last_r, run.last_user]), size);
      for (const x of rows) {
        run.place++;
        let tier: { id: string; name: string } = tierFor(x.r), peak: { id: string; name: string } = tierFor(Math.max(x.peak, x.r)), ladder: readonly { id: string; name: string }[] = TIERS;
        if (cuts) {
          const fin = rankedTierFor(x.r, x.onb ? cuts : null);
          tier = rankedTierInfo(fin)!;
          peak = rankedTierInfo(rankedTierMax(fin, rankedBand(Math.max(x.peak, x.r))))!;
          ladder = RANKED_TIERS;
        }
        sql.run('INSERT OR IGNORE INTO ranked_season_ends (season, family, user_id, place, r, peak, tier, peak_tier, games, wins) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          n, family, x.user_id, run.place, x.r, Math.max(x.peak, x.r), tier.id, peak.id, x.games, x.wins);
        /* every tier up to the peak: its flair (once each, kept for good, earnable again every season) */
        const fresh: string[] = [];
        for (const t of ladder.slice(0, ladder.findIndex((y) => y.id === peak.id) + 1)) if (grantFlair(db, x.user_id, rankedFlairId(t.id), { quiet: true })) fresh.push(t.name);
        if (fresh.length) {
          run.granted += fresh.length;
          notify(sql, x.user_id, 'notice', null, { text: `${family === 'capture' ? 'Ranked' : `Ranked ${RANKED_GAME_NAME[family]}`} season ${n} ended. You finished ${tier.name}. New flair: ${fresh.map((f) => `Ranked ${f}`).join(', ')}.`, join: '/ranked', flair: rankedFlairId(peak.id) });
        }
      }
      const last = rows[rows.length - 1];
      if (last) {
        run.last_r = last.r;
        run.last_user = last.user_id;
      }
      const done = rows.length < size ? 1 : 0;
      sql.run('UPDATE ranked_season_runs SET place = ?, last_r = ?, last_user = ?, granted = ?, done = ?, at = ? WHERE season = ? AND family = ?', run.place, run.last_r, run.last_user, run.granted, done, now, n, family);
      if (done) {
        finished.push(n);
        if (run.place) console.log(`ranked season ${n} ended: ${run.place} placed, ${run.granted} flairs`);
        break;
      }
    }
  }
  return { finished, more: false };
}

function endOf(db: Db, n: number): number {
  let ext: SeasonExtends = {};
  try {
    ext = seasonExtCached(db.sql);
  } catch {
    ext = {};
  }
  return seasonEnd(n, ext);
}

export function rankedSeasonTick(db: Db, now = Date.now()): number {
  if (!RANKED_LIVE) return Infinity;
  try {
    /* (each ranked game's seasons on their own: Capture first; Eggball and Duel have rows only once they were on) */
    let more = false;
    for (const family of RANKED_FAMILIES) more = rankedSeasonEnd(db, now, { family }).more || more;
    return more ? now + 30_000 : Infinity;
  } catch (e) {
    console.error('ranked season end', e);
    return Infinity;
  }
}
