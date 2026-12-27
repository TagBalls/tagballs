import { TICK_RATE, TEAM_SPEC, type Team } from '../shared/constants';
import { levelForXp, type EndResult, type PlayerStats } from '../shared/protocol';
import type { Db, UserRow } from './db';
import { LEVEL_FLAIRS } from '../shared/unlocks';
import { BUILTIN_BY_ID } from '../shared/maps';
import { changeCredits } from './store';

import { levelMilestone, logActivity } from './activity';

import { noteFullPlays, testResult } from './maptests';
import { peopleCounts, saveParticipants } from './history';
import { userTag } from './hotCache';
import { saveMatch, deepCols } from './matchStats';
import type { MatchEvent } from '../shared/matchStats';
import { homeLineOf, logGame } from './sitestats';
import { recordTraffic } from './traffic';

import { HELP_XP } from '../shared/teamSwitch';
/* how fast XP comes in, against the launch rates (records.ts XP lines) */
const XP_PACE = 0.5;
import { notify } from './notify';
import type { ShowboatRecord } from './showboatTrack';
import { addShowboats } from './showboatStats';
import { FLAIR_BY_ID } from '../shared/flairs';

import { gameRated, playerCounts, ratingDelta, type RatedResult } from '../shared/rated';
import { boardRank, queueRating, setQueueRating, type QueueRating } from './ranks';
import { IN_JSON, insertRows, jsonList } from './sqlChunks';
import { seasonBoardRank, seasonResult, seasonRowsFor } from './rankedSeasons';
import { FEATURED_BONUS, featuredOn, featuredXp } from '../shared/featured';
import { START_RATING, ratedQueueOf, type RatedQueue } from '../shared/ranks';

import { saveRaceRuns } from './raceRecords';
import { raceRecordsAllowed } from './runs';
import { listPlayed } from './lists';
import { noteStreak, type StreakView } from './streaks';
import { lastResults } from './statsQuick';
import { isWinTarget, winsToWindow } from '../shared/winTarget';
import { PAGING_LIVE } from '../shared/pagingLive';
import { PROGRESS_LIVE } from '../shared/progressLive';
import { MODE_MIN_SECS, RANKED_XP, modeXp } from '../shared/modeXp';
import { notePlay, notePlays } from './recentPlays';
import { saveLeaveLosses, settleLeaves } from './leaveLoss';

import { notePlayTime } from './playTime';

export interface PersonalResult {
  xp: number;
  /* where the XP came from, line by line: [what, xp] (time played, the win, caps, returns, tags, helping, Plus) */
  xpParts?: [string, number][];
  xpTotal: number;
  levelBefore: number;
  levelAfter: number;
  newFlairs: string[];
  /* store credits earned (store.ts) */
  credits: number;
  /* rated or not for this player (shared/rated.ts); a rated game carries the rating before and after */
  rated?: RatedResult;
  /* the rested bonus paid with this game (RESTED): extra XP (also an xpParts line) and extra credits (in `credits`) */
  rested?: { xp: number; credits: number };
  /* after this game a break earns the rested bonus: 'new' when this game made the session long enough */
  restReady?: 'new' | 'still';
  season?: any;
  /* the saved game's id (its match page, /m/<id>) */
  game?: number;
  /* your win streak after this public game (streaks.ts), and the end screen's stats line (endStats below), only ever
     sent to you */
  streak?: StreakEnd;
  pet?: any;
  drop?: any;
}

/* Everything needed to save a finished game. Plain data, so a game room running elsewhere can send it home. */
export interface RecordPayload {
  mapId: string;
  mapName: string;
  mode: string;
  isPrivate: boolean;
  result: EndResult;
  winner: Team;
  trailed: [number, number];
  ticks: number;
  /* the game was won in overtime; the last cap (who, and whether it was in the last 5 s of normal time) */
  overtime?: boolean;
  lastCap?: { id: number; buzzer: boolean };
  /* the match page's timeline and the names in it (statTrack.ts); older rooms leave it out */
  timeline?: { events: MatchEvent[]; who: Record<number, [string, number]> };
  /* a private game with custom rules (changed physics or timers): it counts for nobody's stats, rating or flairs */
  custom?: boolean;
  /* groups (codes) with someone in this game: groups.ts report adds it to their past games */
  groups?: string[];
  /* the featured mode of the day this game fits (shared/featured.ts featuredMatch): bonus XP when it is still that day */
  featured?: string;
  /* the ranked queue it counts for (shared/ranks.ts ratedQueueOf; null: a mode with no rating). Rooms from before
     queues leave it out: worked out from the mode. */
  ratedQueue?: RatedQueue | null;
  /* a duel someone left and didn't come back to (shared/rated.ts duelForfeits): it ends then, rated for both however
     short; the player who left is in `players` with forfeit set, and loses */
  forfeit?: boolean;
  /* statsOff: the player turned stats off, so this game isn't saved to their stats, rating or win rate (they still
     earn XP and credits) */
  /* helped: switched mid-game to the losing team (shared/teamSwitch.ts) and finished on it: credited
     with that team, HELP_XP more, and a loss counts as neither a loss nor a rated game */
  /* showboat: their showboats this game, measured by the room (showboatTrack.ts), only those against people */
  /* saveAttempt: joined while their team was behind; a loss then counts as neither a loss nor a rated game (a win
     still counts) */
  /* forfeit on a player outside a forfeited duel: left a ranked game and wasn't back before the seat was released (a
     loss at full K); replaced: took a seat mid-game (scaled by share); afk: idle most of it (no gain on a win). All
     from shared/rated.ts ratingDelta. */
  players: { id: number; userId: number | null; team: Team; stats: PlayerStats; botTags: number; idle?: number; statsOff?: boolean; helped?: boolean; saveAttempt?: boolean; traffic?: PlayerTraffic; forfeit?: boolean; replaced?: boolean; afk?: boolean; showboat?: ShowboatRecord; pet?: string }[];
  /* ranked anti-abuse (room.ts): a group on a team, a public rematch, staff moved someone into a seat, two people on
     one network or browser. Any of them: unranked for everyone (shared/rated.ts gameRated). */
  group?: boolean;
  rematch?: boolean;
  staff?: boolean;
  sameNet?: boolean;
  /* ticks each side (red, blue) was a man down: fewer active people than the other side (ratingDelta) */
  down?: [number, number];
  cup?: { match: string; room: string };
  /* the game's chat for its kept replay (server-rs records.rs note_chat, FEATS replay-chat; replaysAll.ts indexGame,
     read only with REPLAY_CHAT_LIVE, never stored anywhere else) and the key its frames file names (rooms that
     upload one) */
  chat?: unknown;
  replayKey?: string;
  /* a scrim room's game (teams.ts, scrimRoom.ts): its scrim and room, so home base can save the result to both teams */
  teamMatch?: { id: number; room: string };
  /* the saved map list (lists.ts) this private game plays through: a play for the list too (older rooms leave it out) */
  list?: string;
  /* public games: accounts that left while it was being played and weren't back by the end (room.ts). Their win
     streak ends (streaks.ts); nothing else is saved for them. */
  quit?: number[];
  /* XP only (shared/progressLive.ts): a game that isn't saved as a game (a Party round) but still earns XP, levels and
     season XP for the people in it; nothing else is saved (recordXpOnly) */
  xpOnly?: boolean;
  /* a race played everyone for themselves (shared/modes.ts raceTeams off): places earn XP, not the team Win
     (shared/modeXp.ts) */
  ffa?: boolean;
  /* public Quick Play games: accounts that left while it was played and weren't back (room.ts leaveMarks, rules in
     shared/leaveLoss.ts), with their team and stats up to the leave. Each spends a free leave or gets a loss
     (server/leaveLoss.ts). */
  leaveLoss?: { userId: number; team: Team; stats: PlayerStats }[];
}

interface PlayerTraffic { gid?: string; ip?: string; nc?: string; auto?: boolean }

export function grantFlair(db: Db, userId: number, flair: string, opts: { quiet?: boolean; at?: number } = {}) {
  const fresh = db.grantFlair(userId, flair, opts.at ?? Date.now());
  if (fresh) {
    
    /* the bell: what you got and what it was for */
    const f = FLAIR_BY_ID[flair];
    if (f && !opts.quiet) notify(db.sql, userId, 'notice', null, { text: `${f.name}. ${f.how}`, flair });
  }
  return fresh;
}

import { RESTED, xpEvents } from '../shared/progressRules';
import { QP_XP_ON } from '../shared/qpXpLive';
import { qpXpLine, qpXpView } from '../shared/qpXpRule';
import { xpGrantsSchema } from './xpCurve';

type RestRow = Pick<UserRow, 'rest_end' | 'rest_play' | 'rested_at'>;
/* when the account's bonus is (or will be) waiting, if it stays away from games (ms; 0 = the session is too short).
   The nav's Rested chip shows from then. */
export const restedFrom = (u: RestRow) =>
  (u.rest_play ?? 0) >= RESTED.sessionMs && (u.rest_end ?? 0) > 0 ? Math.max(u.rest_end + RESTED.gapMs, (u.rested_at ?? 0) + RESTED.everyMs) : 0;
/* A game that earns XP ended at `now` after `playMs` of play: saves the session and says whether this game is the
   rested one. Play in a session counts wall time once, so two games at the same time can't double it. */
/* `write` false: the caller writes `write`'s values (rest_end, rest_play, rested_at) itself, with its own update */
function noteRestGame(db: Db, userId: number, u: RestRow, now: number, playMs: number, write = true) {
  const start = now - Math.max(0, playMs), end = u.rest_end ?? 0;
  const from = restedFrom(u);
  const rested = from > 0 && start >= from;
  const cont = end > 0 && start - end < RESTED.gapMs;
  const play = cont ? (u.rest_play ?? 0) + Math.max(0, Math.min(playMs, now - end)) : Math.max(0, playMs);
  const at = rested ? now : u.rested_at ?? 0;
  const vals = [Math.max(now, end), play, at] as const;
  if (write) db.sql.run('UPDATE users SET rest_end = ?, rest_play = ?, rested_at = ? WHERE id = ?', ...vals, userId);
  /* a break would pay: the session is long enough and the 4-hour limit is over by the end of the break */
  const ready = (r: RestRow) => { const f = restedFrom(r); return f > 0 && f <= r.rest_end + RESTED.gapMs; };
  const after = ready({ rest_end: Math.max(now, end), rest_play: play, rested_at: at });
  const was = cont && ready({ rest_end: end, rest_play: u.rest_play ?? 0, rested_at: u.rested_at ?? 0 });
  return { rested, ready: after ? (was ? 'still' : 'new') as 'new' | 'still' : undefined, write: vals };
}

/* Saves a finished game for every signed-in player and works out XP, levels and new flairs. Keyed by player id.
   `now` is the game's end (tests pass fake times). */
export function recordGame(db: Db, g: RecordPayload, now = Date.now()): Record<number, PersonalResult> {
  /* play time on the profile (playTime.ts): every game and XP only round, custom ones too, once per game */
  try {
    notePlayTime(db, g, now);
  } catch (e) {
    console.error('play time', e);
  }
  if (PROGRESS_LIVE && g.xpOnly) return recordXpOnly(db, g, now);
  const out: Record<number, PersonalResult> = {};
  const humans = g.result.players.filter((p) => !p.bot).length;
  void recordTraffic(db, g, now).catch((e) => console.error('traffic', e));
  /* race times for the map's records (raceRecords.ts): kept apart from stats, so custom rule games never count */
  try {
    /* (a published map's race records follow its Timed runs setting: none without it, solo unless it says any; runs.ts) */
    const racers = g.result.mode?.k === 'race' ? g.result.mode.rows.length : 0;
    if (raceRecordsAllowed(db, g.mapId, racers)) saveRaceRuns(db.sql, g.mapId, g.result.mode, now);
  } catch (e) {
    console.error('race records', e);
  }
  /* Rated games, the ones that count for rating, win rate and its flairs: public, at least two people on each team,
     and a real game (3 minutes, or someone reached 3 caps). Each player must also have played half of it. */
  const humansOn = (team: number) => g.result.players.filter((p) => !p.bot && p.team === team).length;
  /* the rules live in shared/rated.ts, so the in-game badge says the same */
  const queue: RatedQueue | null = g.ratedQueue !== undefined ? g.ratedQueue : ratedQueueOf({ mode: g.mode, gravity: !!BUILTIN_BY_ID[g.mapId]?.gravity });
  const verdict = gameRated({ isPrivate: g.isPrivate, custom: g.custom, humans: [humansOn(1), humansOn(2)], ticks: g.ticks, score: g.result.score, queue, forfeit: g.forfeit, group: g.group, rematch: g.rematch, staff: g.staff, sameNet: g.sameNet });
  /* a play: a built-in or published map (not an editor test), a human playing at the end, and at least 30 s long so
     starting and ending a game over and over doesn't count */
  if (humans >= 1 && g.ticks >= 30 * TICK_RATE && (BUILTIN_BY_ID[g.mapId] || g.mapId.startsWith('u-'))) {
    db.mapPlayed(g.mapId, now);
    /* a game from a map list: one of the list's plays (lists.ts listPlayed; only if the list has this map) */
    if (typeof g.list === 'string') {
      try {
        listPlayed(db.sql, g.list, g.mapId, now);
      } catch (e) {
        console.error('list play', e);
      }
    }
    /* for the Home page numbers (sitestats.ts) */
    logGame(db.sql, humans, g.result.score[0] + g.result.score[1], g.isPrivate, now, homeLineOf({ mode: g.mode, gravity: !!BUILTIN_BY_ID[g.mapId]?.gravity }));
    /* the map's maker earns from other people playing it */
    const people = g.result.players.filter((p) => !p.bot).map((p) => g.players.find((x) => x.id === p.id)?.userId ?? null);
    
    /* a map under test in Quick Play: one more game played on it */
    /* trial and hot maps (maptests.ts): who played it in full may rate it so it counts */
    noteFullPlays(db, g, now);
    if (!g.isPrivate) testResult(db, g.mapId, 'played', now);
  }
  /* a duel's leaver is saved however briefly they played: the forfeit is theirs */
  /* (a mode game's rounds are short: mini-games, races, rounds of Knockout count from MODE_MIN_SECS, shared/modeXp.ts) */
  const minPlay = (PROGRESS_LIVE && g.result.mode ? MODE_MIN_SECS : 30) * TICK_RATE;
  const players = g.players.filter((p) => p.userId !== null && p.team !== TEAM_SPEC && (p.stats.playTicks >= minPlay || p.forfeit));
  /* left a public game early and not back: their streak ends (streaks.ts) */
  if (PAGING_LIVE && !g.isPrivate && !g.custom && Array.isArray(g.quit)) {
    const stayed = new Set(players.map((p) => p.userId));
    for (const uid of new Set(g.quit)) if (Number.isInteger(uid) && !stayed.has(uid)) noteStreak(db.sql, uid, 'left', now);
  }
  /* left and not back (shared/leaveLoss.ts): a free leave, or a loss saved with this game */
  const leaveLosses = settleLeaves(db, g, new Set(players.map((p) => p.userId!)), now);
  /* their profiles' cached stats (World's memory, hotCache.ts) are out of date from here */
  if (db.hot) for (const id of [...g.players.map((p) => p.userId), ...leaveLosses.map((l) => l.userId), ...(Array.isArray(g.quit) ? g.quit : [])]) if (typeof id === 'number') db.hot.bump(userTag(id));
  if (!players.length && !leaveLosses.length) return out;
  /* this game's accounts' rows in its queue, read once (each was read three times: the averages, the player's own and
     the board's); null: no row yet. Kept current below as each player's rating moves. */
  const qRows = new Map<number, QueueRating | null>();
  if (queue) {
    const uids = [...new Set(g.players.map((x) => x.userId).filter((u): u is number => typeof u === 'number'))];
    for (const u of uids) qRows.set(u, null);
    for (const r of db.sql.all<QueueRating & { user_id: number }>(`SELECT user_id, rating, rated FROM queue_ratings WHERE queue = ? AND user_id IN ${IN_JSON}`, queue, jsonList(uids))) qRows.set(r.user_id, { rating: r.rating, rated: r.rated });
  }
  const qRating = (uid: number): QueueRating => (qRows.has(uid) ? qRows.get(uid) ?? { rating: START_RATING, rated: 0 } : queueRating(db.sql, uid, queue!));
  /* Elo by team: each side's average rating in this game's queue (people without an account count as 1000) */
  const ratingOf = (pid: number) => {
    const pl = g.players.find((x) => x.id === pid);
    return pl?.userId && queue ? qRating(pl.userId).rating : 1000;
  };
  const teamAvg = (team: number) => {
    const ids = g.result.players.filter((p) => !p.bot && p.team === team).map((p) => p.id);
    return ids.length ? ids.reduce((a, id) => a + ratingOf(id), 0) / ids.length : 1000;
  };
  const avg = { 1: teamAvg(1), 2: teamAvg(2) } as Record<number, number>;
  /* (with its people and bots counted, so the row is written once) */
  const people = peopleCounts(g);
  const gameId = db.insertGame(now, g.mapId, g.mapName, g.mode, g.result.score[0], g.result.score[1], g.winner, g.ticks, g.isPrivate ? 1 : 0, people.humans, people.bots);
  /* each account's rating change, saved with its row in the game's people after the loop (history.ts) */
  const ratingNotes = new Map<number, { delta: number; note?: string }>();
  /* everyone's stats and the timeline, for the match, map and leaderboard pages (matchStats.ts) */
  saveMatch(db, gameId, g, now);
  saveLeaveLosses(db, gameId, leaveLosses, queue, now, g.quit);
  /* read once for every player, and written in one statement each after the loop (sqlChunks.ts insertRows; one a
     player before): the season's rows, the flairs owned, then the rating history and recent plays */
  const uidsAll = [...new Set(players.map((p) => p.userId!))];
  const seasonPre = queue ? seasonRowsFor(db, uidsAll, queue, now) : undefined;
  const ownedBy = new Map<number, string[]>(uidsAll.map((u) => [u, []]));
  for (const r of db.sql.all<{ user_id: number; flair: string }>(`SELECT user_id, flair FROM flairs WHERE user_id IN ${IN_JSON}`, jsonList(uidsAll))) ownedBy.get(r.user_id)?.push(r.flair);
  const historyRows: unknown[][] = [];
  const plays: { userId: number; r: Parameters<typeof notePlay>[2] }[] = [];
  for (const p of players) {
    const s = p.stats;
    const before = db.userById(p.userId!);
    if (!before) continue;
    
    /* left a ranked game and not back in time (outside a duel's forfeit): a loss, whatever the team did */
    const leaver = !!p.forfeit && !g.forfeit;
    const lost = leaver || (g.winner !== TEAM_SPEC && g.winner !== p.team);
    /* a loss after helping the losing team, or after joining a game you were already losing, isn't held against you */
    const forgiven = lost && !leaver && (!!p.helped || !!p.saveAttempt);
    const res = leaver ? -1 : g.winner === TEAM_SPEC || forgiven ? 0 : g.winner === p.team ? 1 : -1;
    /* a forfeit moves both ratings in full */
    const share = g.forfeit ? 1 : g.ticks > 0 ? s.playTicks / g.ticks : 0;
    /* rated for you: a rated game you played at least half of, and at least 2 minutes of */
    const counts = playerCounts(verdict, g, { registered: true, statsOff: p.statsOff, playTicks: s.playTicks, helped: p.helped, saveAttempt: p.saveAttempt, lost, role: leaver ? 'leaver' : p.replaced ? 'replacement' : undefined });
    const ranked = counts.counts ? 1 : 0;
    let rated: RatedResult = counts;
    /* the same sum as before, kept line by line for the end screen */
    /* (time played counts only active time once PROGRESS_LIVE: idle stretches of 15 s or more are left out) */
    const mins = activeTicks(p) / TICK_RATE / 60;
    /* the mode's own lines (shared/modeXp.ts): places, finishes, rounds; free-for-all and co-op games drop the team Win */
    const mx = PROGRESS_LIVE ? modeXp(g.result.mode, p.id, { ffa: g.ffa }) : { parts: [] as [string, number][], teamWin: true };
    const pace = (n: number) => Math.round(n * XP_PACE);
    const ev = xpEvents(s, mins);
    const parts: [string, number][] = [
      [`Time played (${Math.max(1, Math.round(mins))} min)`, pace(mins * 10)],
      ['Win', res === 1 && mx.teamWin ? pace(25) : 0],
      /* (at most XP_CAP of each a game: shared/progressRules.ts xpEvents) */
      [ev.capsLabel, pace(ev.caps * 10)],
      [ev.retsLabel, pace(ev.rets * 4)],
      [ev.tagsLabel, pace(ev.tags * 2)],
      ...mx.parts.map(([k, n]): [string, number] => [k, pace(n)]),
      ['Helped the losing team', p.helped ? pace(HELP_XP) : 0],
    ];
    const fullXp = Math.max(1, parts.reduce((a, [, n]) => a + n, 0));
    const crowd: number = 1;
    void humans;
    const baseXp = Math.max(1, Math.round(fullXp * crowd));
    if (crowd < 1) parts.push([humans <= 1 ? 'Playing alone (×¼)' : `Only ${humans} people (×${crowd})`, baseXp - fullXp]);
    /* TagBalls Plus: +25% XP */
    const plusXp = baseXp;
    /* the featured mode of the day (shared/featured.ts): a share of the base XP on top */
    const featXp = featuredXp(baseXp, g.featured, now);
    if (featXp) parts.push([`${featuredOn(now)?.label ?? 'Featured'} day (+${Math.round(FEATURED_BONUS * 100)}%)`, featXp]);
    const rankXp = PROGRESS_LIVE && ranked && !QP_XP_ON ? Math.max(1, Math.round(baseXp * RANKED_XP)) : 0;
    if (rankXp) parts.push([`Ranked +${Math.round(RANKED_XP * 100)}%`, rankXp]);
    /* Quick Play bonus (shared/qpXpLive.ts, QP_XP): a public game that isn't ranked pays a share of the base XP on top,
       the most with other people (shared/qpXpRule.ts), a little when you were the only person playing */
    const qpView = qpXpView(g, verdict.rated, humansOn(1) + humansOn(2));
    const qpShare = qpView?.share ?? 0;
    const qpXp = qpShare ? Math.max(1, Math.round(baseXp * qpShare)) : 0;
    if (qpXp && qpView) parts.push([qpXpLine(qpView), qpXp]);
    /* rested bonus (RESTED): a share of this game's base XP only, not of the Plus or helping bonus */
    /* (its new values are written with the XP below: one write to the account's row instead of two) */
    const rest = noteRestGame(db, p.userId!, before, now, (s.playTicks / TICK_RATE) * 1000, false);
    const helpXp = p.helped ? pace(HELP_XP) : 0;
    const restXp = rest.rested ? Math.min(RESTED.maxXp, Math.max(1, Math.round(Math.max(0, fullXp - helpXp) * crowd * RESTED.xp))) : 0;
    if (restXp) parts.push(['Rested bonus', restXp]);
    const xp = plusXp + restXp + featXp + rankXp + qpXp;
    if (!p.statsOff && !g.custom && p.showboat) addShowboats(db.sql, p.userId!, p.showboat);
    if (!p.statsOff && !g.custom) {
      /* (the deeper stats in the same write: matchStats.ts deepCols) */
      db.insertGPDeep(deepCols(s), gameId, p.userId!, now, p.team, res, s.score, s.tags, s.pops, s.grabs, s.drops, s.holdTicks, s.captures,
        s.returns, s.preventTicks, s.powerups, s.bombs, s.playTicks, p.botTags, ranked, xp, queue);
    }
    /* (the account row's write comes after the rating below: XP, rest and the CTF rating in one) */
    let ctfRating: number | null = null;
    const season = undefined;
    if (ranked && queue) {
      /* expected score from the two teams' averages; a win counts 1, a tie 0.5; K shrinks after 20 rated games and
         scales with how much of the game they played. All in this game's queue: its rating and its games. */
      const was = qRating(p.userId!);
      const mine = avg[p.team] ?? 1000, theirs = avg[p.team === 1 ? 2 : 1] ?? 1000;
      const expected = 1 / (1 + 10 ** ((theirs - mine) / 400));
      /* the fair share (shared/rated.ts ratingDelta): leavers lose in full, replacements by their share, a side a man
         down loses less and the side that beat it wins less, idle winners gain nothing */
      const ti = p.team === 1 ? 0 : 1;
      const down: [number, number] = g.down && g.ticks > 0 ? [g.down[ti] / g.ticks, g.down[1 - ti] / g.ticks] : [0, 0];
      const change = ratingDelta({ k: was.rated < 20 ? 32 : 24, score: res === 1 ? 1 : res === 0 ? 0.5 : 0, expected, share, role: leaver ? 'leaver' : p.replaced ? 'replacement' : undefined, forfeit: g.forfeit, down, afk: p.afk });
      const rating = was.rating + change.delta;
      setQueueRating(db.sql, p.userId!, queue, rating, false, qRows.has(p.userId!) ? qRows.get(p.userId!) : undefined);
      if (qRows.has(p.userId!)) qRows.set(p.userId!, { rating, rated: was.rated + 1 });
      if (queue === 'ctf') ctfRating = rating;
      /* the ranked season moves by the same change (rankedSeasons.ts) */
      const sr = seasonResult(db, p.userId!, queue, was.rating, change.delta, res === 1, now, seasonPre);
      rated = { ...counts, counts: true, queue, before: was.rating, after: rating, games: was.rated + 1, rank: boardRank(db, queue, rating, was.rated + 1) ?? undefined, note: change.note,
        season: { n: sr.season, before: sr.before, after: sr.after, games: sr.rated, rank: seasonBoardRank(db.sql, queue, sr.season, sr.after, sr.rated, !!db.hot) ?? undefined } };
      ratingNotes.set(p.userId!, { delta: change.delta, note: change.note });
      historyRows.push([p.userId!, now, Math.round(rating), queue]);
      /* rating milestones for the feed: each hundred from 1200 */
      for (let m = 1200; m <= 3000; m += 100) if (was.rating < m && rating >= m) logActivity(db, p.userId!, 'rating', { rating: m, queue }, now);
      /* a run of rated wins in this queue: 5, 10, 15 ... in a row */
      if (res === 1) {
        const last = db.sql.all<{ result: number }>('SELECT result FROM game_players WHERE user_id = ? AND ranked = 1 AND queue = ? ORDER BY ended DESC LIMIT 30', p.userId!, queue);
        let run = 0;
        for (const r of last) if (r.result === 1) run++; else break;
        if (run >= 5 && run % 5 === 0) logActivity(db, p.userId!, 'streak', { n: run, queue }, now);
      }
    }
    if (ctfRating === null) db.sql.run('UPDATE users SET xp = xp + ?, rest_end = ?, rest_play = ?, rested_at = ? WHERE id = ?', xp, ...rest.write, p.userId!);
    else db.sql.run('UPDATE users SET xp = xp + ?, rest_end = ?, rest_play = ?, rested_at = ?, rating = ?, rated = rated + 1 WHERE id = ?', xp, ...rest.write, ctfRating, p.userId!);
    const total = before.xp + xp;
    /* (kept in memory between games, db.ts careerTotals: the same sums) */
    const tot = db.careerTotals(p.userId!);
    const levelAfter = levelForXp(total);
    const earned: string[] = [];
    /* flairs already owned are skipped without a write (most checks, for anyone who has played a while) */
    const owned = new Set(ownedBy.get(p.userId!) ?? []);
    const tryGrant = (id: string, ok: boolean) => {
      if (!ok || g.custom || owned.has(id)) return;
      if (grantFlair(db, p.userId!, id)) earned.push(id);
      owned.add(id);
    };
    const ti = p.team === 1 ? 0 : 1;
    tryGrant('triangle', tot.captures >= 1);
    const gameCr = 0;
    /* rested: +50% of the game credits just paid (none past the daily limit), its own ledger line */
    const restCr = rest.rested && gameCr > 0 ? changeCredits(db, p.userId!, Math.min(RESTED.maxCredits, Math.max(1, Math.round(gameCr * RESTED.credits))), 'rested', `${gameId}:${p.userId}`, now) ?? 0 : 0;
    const credits = gameCr + restCr;
    /* win streak (streaks.ts): public games; a tie or a forgiven loss neither breaks nor extends it */
    const streak0 = PAGING_LIVE && !g.isPrivate && !g.custom && !p.statsOff
      ? noteStreak(db.sql, p.userId!, leaver ? 'left' : res === 1 ? 'win' : res === -1 ? 'loss' : 'draw', now)
      : undefined;
    /* the end screen's stats line (statsQuick.ts, shared/winTarget.ts), carried in `streak` (the room passes that key on
       whole): this game not counted for you (stats off), and wins to the target you picked over your last 300 */
    const streak: StreakEnd | undefined = PAGING_LIVE ? endStats(db, before, streak0, !!p.statsOff, !!g.custom) : undefined;
    /* Recently played (recentPlays.ts): yours to look back on (not with stats off) */
    if (PROGRESS_LIVE && !p.statsOff) plays.push({ userId: p.userId!, r: { at: now, mapId: g.mapId, mapName: g.mapName, mode: playMode(g), result: playResult(g, p.id, res), game: gameId, ticks: s.playTicks, xp } });
    out[p.id] = { xp, xpParts: parts.filter(([, n]) => n !== 0), xpTotal: total, levelBefore: levelForXp(before.xp), levelAfter, newFlairs: earned, credits, rated, ...(rest.rested ? { rested: { xp: restXp, credits: restCr } } : {}), ...(rest.ready ? { restReady: rest.ready } : {}), ...(season ? { season } : {}), game: gameId, ...(streak ? { streak } : {}) };
    const pet = undefined;
    if (pet) out[p.id].pet = pet;
    const drop = undefined;
    
    /* the bell: a new degree */
    if (levelAfter > levelForXp(before.xp)) {
      const name = before.name;
      notify(db.sql, p.userId!, 'notice', null, { text: `You reached ${levelAfter}°.`, join: name ? `/u/${encodeURIComponent(name)}` : '/achievements' });
    }
    /* the home page feed */
    const milestone = levelMilestone(levelForXp(before.xp), levelAfter);
    if (milestone) logActivity(db, p.userId!, 'level', { level: milestone }, now);
    for (const f of earned) logActivity(db, p.userId!, 'flair', { flair: f }, now);
  }
  insertRows(db.sql, 'INSERT INTO rating_history', ['user_id', 'at', 'rating', 'queue'], historyRows);
  notePlays(db.sql, plays);
  /* who played, people and bots, for the profile's game history (history.ts), with the rating changes above */
  saveParticipants(db, gameId, g, ratingNotes, true);
  return out;
}

/* ---------- XP for every game (shared/progressLive.ts) ---------- */

/* the ticks a player was active: play time less idle stretches (15 s or more without a key, room.ts seatTick).
   Before PROGRESS_LIVE, all of it. */
function activeTicks(p: { stats: PlayerStats; idle?: number }) {
  const t = p.stats.playTicks;
  return PROGRESS_LIVE ? Math.max(0, t - Math.min(t, Math.max(0, p.idle ?? 0))) : t;
}

/* the mode a play is saved under (recentPlays.ts): a mini-game by its id, a Party round as one */
function playMode(g: RecordPayload) {
  const m = g.result.mode;
  if (m?.k === 'mini') return `${g.result.party ? 'party' : 'mini'}:${m.id}`;
  return g.mode;
}

/* the result a play is saved with: a place in a free-for-all or co-op game, else win, loss or draw */
function playResult(g: RecordPayload, id: number, res: number) {
  const m = g.result.mode;
  const placed = m && (m.k === 'goal' || (m.k === 'race' && g.ffa) || (m.k === 'mini' && !m.teams));
  if (placed) {
    const p = (m.rows as { id: number; place?: number }[]).find((r) => r.id === id)?.place;
    return p ? `p${p}` : '';
  }
  return res === 1 ? 'w' : res === -1 ? 'l' : 'd';
}

/* What grantXp gives back: the end screen's XP lines and level (PersonalResult's XP fields) */
type XpGrant = Pick<PersonalResult, 'xp' | 'xpParts' | 'xpTotal' | 'levelBefore' | 'levelAfter' | 'newFlairs' | 'rested' | 'restReady' | 'season' | 'pet'>;

/* XP for a game that isn't saved as one (a Party round, an Endless run): `raw` lines before XP_PACE, then the same
   bonuses as recordGame (Plus, the featured mode, rested), levels and their flairs, season XP (no challenges), the
   level bell and feed line. `playMs`: the play behind it, for the rested bonus. */
function grantXp(db: Db, userId: number, raw: [string, number][], o: { now: number; playMs: number; featured?: string; pet?: string }): XpGrant | null {
  const before = db.userById(userId);
  if (!before) return null;
  const { now } = o;
  const parts: [string, number][] = raw.map(([k, n]) => [k, Math.round(n * XP_PACE)]);
  const baseXp = Math.max(1, parts.reduce((a, [, n]) => a + n, 0));
  const plusXp = baseXp;
  const featXp = featuredXp(baseXp, o.featured, now);
  if (featXp) parts.push([`${featuredOn(now)?.label ?? 'Featured'} day (+${Math.round(FEATURED_BONUS * 100)}%)`, featXp]);
  const rest = noteRestGame(db, userId, before, now, o.playMs);
  const restXp = rest.rested ? Math.min(RESTED.maxXp, Math.max(1, Math.round(baseXp * RESTED.xp))) : 0;
  if (restXp) parts.push(['Rested bonus', restXp]);
  const xp = plusXp + featXp + restXp;
  db.addXp(xp, userId);
  /* kept, so the account's XP adds up from its records (xpCurve.ts earnedXp) */
  xpGrantsSchema(db.sql);
  db.sql.run('INSERT INTO xp_grants (user_id, xp, kind, at) VALUES (?, ?, ?, ?)', userId, xp, raw[0]?.[0]?.slice(0, 40) ?? 'game', now);
  /* season XP from this XP (seasonXpOf); challenges only come from saved games */
  const season = undefined;
  const total = before.xp + xp;
  const levelBefore = levelForXp(before.xp), levelAfter = levelForXp(total);
  const earned: string[] = [];
  for (const [flair, deg] of Object.entries(LEVEL_FLAIRS)) if (levelAfter >= deg && grantFlair(db, userId, flair)) earned.push(flair);
  if (levelAfter > levelBefore) notify(db.sql, userId, 'notice', null, { text: `You reached ${levelAfter}°.`, join: `/u/${encodeURIComponent(before.name)}` });
  const milestone = levelMilestone(levelBefore, levelAfter);
  if (milestone) logActivity(db, userId, 'level', { level: milestone }, now);
  for (const f of earned) logActivity(db, userId, 'flair', { flair: f }, now);
  const pet = undefined;
  return {
    ...(pet ? { pet } : {}), xp, xpParts: parts.filter(([, n]) => n !== 0), xpTotal: total, levelBefore, levelAfter, newFlairs: earned,
    ...(rest.rested ? { rested: { xp: restXp, credits: 0 } } : {}), ...(rest.ready ? { restReady: rest.ready } : {}), ...(season ? { season } : {}),
  };
}

/* An XP-only game (RecordPayload.xpOnly: a Party round): time played (active), the team Win where it has one, caps,
   returns and tags, and the mode's lines; saved as a recent play, nothing else (no game, stats, rating or credits). */
function recordXpOnly(db: Db, g: RecordPayload, now: number): Record<number, PersonalResult> {
  const out: Record<number, PersonalResult> = {};
  const players = g.players.filter((p) => p.userId !== null && p.team !== TEAM_SPEC && p.stats.playTicks >= MODE_MIN_SECS * TICK_RATE);
  for (const p of players) {
    const s = p.stats;
    const res = g.winner === TEAM_SPEC ? 0 : g.winner === p.team ? 1 : -1;
    const mx = modeXp(g.result.mode, p.id, { ffa: g.ffa });
    const mins = activeTicks(p) / TICK_RATE / 60;
    const ev = xpEvents(s, mins);
    const raw: [string, number][] = [
      [`Time played (${Math.max(1, Math.round(mins))} min)`, mins * 10],
      ['Win', res === 1 && mx.teamWin ? 25 : 0],
      [ev.capsLabel, ev.caps * 10],
      [ev.retsLabel, ev.rets * 4],
      [ev.tagsLabel, ev.tags * 2],
      ...mx.parts,
    ];
    const got = grantXp(db, p.userId!, raw, { now, playMs: (s.playTicks / TICK_RATE) * 1000, featured: g.featured, pet: p.pet });
    if (!got) continue;
    if (!p.statsOff) notePlay(db.sql, p.userId!, { at: now, mapId: g.mapId, mapName: g.mapName, mode: playMode(g), result: playResult(g, p.id, res), ticks: s.playTicks, xp: got.xp });
    out[p.id] = { ...got, credits: 0 };
  }
  return out;
}

/* the end screen's stats line, only ever sent to you: the streak after this game (now 0 for a game that doesn't move
   it: a private, custom, ranked or stats-off game, so the line never shows a streak this game did not make), `off` when
   this game was not saved to your stats, and `to` the wins in a row to the target you picked (Settings winTarget) over
   your last 300 saved games, read after this game's row */
type StreakEnd = StreakView & { off?: true; to?: { p: number; n: number | null } };
/* (nothing when there is nothing to say: a game that doesn't move the streak, counted, with no target picked) */
function endStats(db: Db, u: Pick<UserRow, 'id' | 'settings'>, moved: StreakView | undefined, statsOff: boolean, custom: boolean): StreakEnd | undefined {
  let target: unknown;
  try {
    target = (JSON.parse(u.settings || '{}') as { winTarget?: unknown }).winTarget;
  } catch {
    target = undefined;
  }
  const to = isWinTarget(target) && !statsOff && !custom ? { p: target, n: winsToWindow(lastResults(db.sql, u.id), target) } : undefined;
  if (!moved && !statsOff && !to) return undefined;
  const out: StreakEnd = moved ? { ...moved } : { now: 0, best: 0 };
  if (statsOff && !custom) out.off = true;
  if (to) out.to = to;
  return out;
}
