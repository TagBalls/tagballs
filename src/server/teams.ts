import { limit } from './limits';
import { avatarOfRow } from '../shared/avatars';
import type { Db, Sql, UserRow } from './db';
import { nextId } from './ids';
import { chunkedAll } from './sqlChunks';
import { limited } from './auth';
import { blockedText } from './wordfilter';
import { notify } from './notify';
import { kidMayRead } from './kidText';
import { choice } from './privacyChoices';
import { isPlus } from './store';
import { presenceOfUsers, type PresenceRoom } from './social';
import { isMuted, MUTED_MSG } from './moderation';
import { nameKey } from '../shared/communities';
import { keyTaken, sharesWithLed } from './groupNames';
import { clanTeamCheck } from './clans';
import type { RecordPayload } from './records';
import type { MapDef } from '../shared/map';
import { BUILTIN_BY_ID, LISTED_MAPS, isRemovedBuiltin, queueOf, rotationFor } from '../shared/maps';
import { levelForXp } from '../shared/protocol';
import { GUESTY_RE } from '../shared/names';
import type { SocialUser } from '../shared/social';
import { START_RATING, TEAM_K, TEAM_PLACEMENT, eloPair, teamTierOf } from '../shared/ranks';
import {
  CHALLENGE_TTL_MS, NO_SHOW_MS, OPEN_CHALLENGES, SCRIM_MODES, SCRIM_SIZES, STARTERS_MAX, TEAM_CHAT_KEEP, TEAM_CHAT_MAX, TEAM_COLOR_BY_ID, TEAM_COLORS, TEAM_MAX,
  TEAM_NAME_RE, TEAM_NOTE_MAX, TEAM_TAG_RE, TEAMS_PER_PLAYER, cleanTag, cleanTeamName, isTeamColor,
  type MyTeams, type ScrimMode, type ScrimSeat, type ScrimStatus, type ScrimView, type TeamBoardRow, type TeamChatData, type TeamChatLine, type TeamCupRow, type TeamHistory,
  type TeamHistoryRow, type TeamLite, type TeamMemberView, type TeamNote, type TeamRank, type TeamRole, type TeamSlot, type TeamTotals, type TeamView,
} from '../shared/teams';
import { networkOf } from '../shared/network';
import { isKid } from './privacy';

export interface TeamHooks {
  createRoom(def: MapDef, name: string, req: Request): Promise<string> | string;
  /* a running private room by code (its phase), or null when it isn't running */
  roomState(code: string): { phase: string } | null;
  presence(): PresenceRoom[];
  isAdmin(u: UserRow): boolean;
}

interface TeamRow {
  id: number;
  name: string;
  tag: string;
  tag_lc: string | null;
  color: string;
  created: number;
  disbanded: number;
  rating: number;
  rated: number;
}
interface MemberRow {
  team_id: number;
  user_id: number;
  role: TeamRole;
  slot: TeamSlot;
  joined: number;
}
interface ScrimRow {
  id: number;
  a: number;
  b: number;
  by_id: number | null;
  size: number;
  mode: ScrimMode;
  map: string;
  minutes: number;
  caps: number;
  status: ScrimStatus;
  created: number;
  answered: number;
  room: string;
  deadline: number;
  winner: number | null;
  score_a: number;
  score_b: number;
  ended: number;
  came_a: number;
  came_b: number;
  /* who played for each side: JSON account ids, '' before rosters were kept */
  played_a: string;
  played_b: string;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
const CAPTAINS: TeamRole[] = ['captain', 'co'];
const isCaptain = (m: MemberRow | undefined | null): m is MemberRow => !!m && CAPTAINS.includes(m.role);
const ROLE_ORDER: Record<TeamRole, number> = { captain: 0, co: 1, member: 2 };

export function teamsSchema(sql: Sql) {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL, tag TEXT NOT NULL, tag_lc TEXT UNIQUE, color TEXT NOT NULL, created INTEGER NOT NULL, created_by INTEGER, disbanded INTEGER NOT NULL DEFAULT 0)",
  );
  sql.exec('CREATE TABLE IF NOT EXISTS team_members (team_id INTEGER NOT NULL, user_id INTEGER NOT NULL, role TEXT NOT NULL, slot TEXT NOT NULL, joined INTEGER NOT NULL, PRIMARY KEY (team_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS team_members_user ON team_members(user_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS team_invites (team_id INTEGER NOT NULL, user_id INTEGER NOT NULL, by_id INTEGER, at INTEGER NOT NULL, PRIMARY KEY (team_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS team_invites_user ON team_invites(user_id)');
  sql.exec(
    `CREATE TABLE IF NOT EXISTS team_scrims (id INTEGER PRIMARY KEY, a INTEGER NOT NULL, b INTEGER NOT NULL, by_id INTEGER, size INTEGER NOT NULL, mode TEXT NOT NULL,
     map TEXT NOT NULL DEFAULT '', minutes INTEGER NOT NULL, caps INTEGER NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, answered INTEGER NOT NULL DEFAULT 0,
     room TEXT NOT NULL DEFAULT '', deadline INTEGER NOT NULL DEFAULT 0, winner INTEGER, score_a INTEGER NOT NULL DEFAULT 0, score_b INTEGER NOT NULL DEFAULT 0,
     ended INTEGER NOT NULL DEFAULT 0, came_a INTEGER NOT NULL DEFAULT 0, came_b INTEGER NOT NULL DEFAULT 0)`,
  );
  sql.exec('CREATE INDEX IF NOT EXISTS team_scrims_a ON team_scrims(a, created)');
  sql.exec('CREATE INDEX IF NOT EXISTS team_scrims_b ON team_scrims(b, created)');
  sql.exec("CREATE INDEX IF NOT EXISTS team_scrims_room ON team_scrims(room) WHERE room != ''");
  sql.exec('CREATE INDEX IF NOT EXISTS team_scrims_open ON team_scrims(status)');
  /* added with team ratings: each team's Elo and how many scrims moved it */
  let fresh = false;
  try {
    sql.exec(`ALTER TABLE teams ADD COLUMN rating REAL NOT NULL DEFAULT ${START_RATING}`);
    fresh = true;
  } catch {
    /* already there */
  }
  try {
    sql.exec('ALTER TABLE teams ADD COLUMN rated INTEGER NOT NULL DEFAULT 0');
  } catch {
    /* already there */
  }
  /* added with communities: the name and tag folded as a community's are (shared/communities.ts nameKey), so a team and
     a community can't pass as each other and N0WL reads as NOWL; filled once for the teams made before */
  for (const col of ['name_key', 'tag_key']) {
    try {
      sql.exec(`ALTER TABLE teams ADD COLUMN ${col} TEXT`);
    } catch {
      /* already there */
    }
  }
  sql.exec('CREATE INDEX IF NOT EXISTS teams_name_key ON teams(name_key)');
  sql.exec('CREATE INDEX IF NOT EXISTS teams_tag_key ON teams(tag_key)');
  for (const t of sql.all<{ id: number; name: string; tag: string; disbanded: number }>('SELECT id, name, tag, disbanded FROM teams WHERE name_key IS NULL')) {
    sql.run('UPDATE teams SET name_key = ?, tag_key = ? WHERE id = ?', nameKey(t.name), t.disbanded ? null : nameKey(t.tag), t.id);
  }
  /* added with team history: who played for each side */
  try {
    sql.exec("ALTER TABLE team_scrims ADD COLUMN played_a TEXT NOT NULL DEFAULT ''");
  } catch {
    /* already there */
  }
  try {
    sql.exec("ALTER TABLE team_scrims ADD COLUMN played_b TEXT NOT NULL DEFAULT ''");
  } catch {
    /* already there */
  }
  sql.exec('CREATE TABLE IF NOT EXISTS team_rating_history (team_id INTEGER NOT NULL, scrim_id INTEGER NOT NULL, at INTEGER NOT NULL, before REAL NOT NULL, after REAL NOT NULL, PRIMARY KEY (team_id, scrim_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS team_rating_history_scrim ON team_rating_history(scrim_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS team_chat (id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS team_chat_team ON team_chat(team_id, id)');
  sql.exec('CREATE TABLE IF NOT EXISTS team_chat_read (team_id INTEGER NOT NULL, user_id INTEGER NOT NULL, last_id INTEGER NOT NULL, PRIMARY KEY (team_id, user_id))');
  teamCupsSchema(sql);
  /* the first time: rate the scrims already decided, oldest first */
  if (fresh) for (const s of sql.all<ScrimRow>("SELECT * FROM team_scrims WHERE status IN ('done', 'forfeit') ORDER BY ended, id")) rateScrim(sql, s, s.ended);
}

/* A decided scrim moves both teams' ratings, once (the history row is the guard). A forfeit with no winner (nobody
   showed) is void and never gets here. */
function rateScrim(sql: Sql, s: ScrimRow, at: number) {
  if (s.status !== 'done' && s.status !== 'forfeit') return;
  if (s.status === 'forfeit' && s.winner === null) return;
  if (sql.get('SELECT 1 FROM team_rating_history WHERE scrim_id = ?', s.id)) return;
  const a = teamById(sql, s.a), b = teamById(sql, s.b);
  if (!a || !b) return;
  const score = s.winner === s.a ? 1 : s.winner === s.b ? 0 : 0.5;
  const [ra, rb] = eloPair(a.rating, b.rating, score, s.status === 'forfeit' ? TEAM_K / 2 : TEAM_K);
  for (const [t, r] of [[a, ra], [b, rb]] as const) {
    sql.run('UPDATE teams SET rating = ?, rated = rated + 1 WHERE id = ?', r, t.id);
    sql.run('INSERT INTO team_rating_history (team_id, scrim_id, at, before, after) VALUES (?, ?, ?, ?, ?)', t.id, s.id, at, t.rating, r);
  }
}

/* place on the Teams board (placed and not disbanded, highest rating first); null before placement */
function teamRank(sql: Sql, t: TeamRow): TeamRank {
  const tier = teamTierOf(t.rating, t.rated);
  const above = tier ? sql.get<{ n: number }>('SELECT COUNT(*) n FROM teams WHERE disbanded = 0 AND rated >= ? AND rating > ?', TEAM_PLACEMENT, t.rating)?.n ?? 0 : 0;
  return { rating: Math.round(t.rating), rated: t.rated, tier: tier?.id ?? null, rank: tier && !t.disbanded ? above + 1 : null };
}

/* team chat messages after where they read up to, from others, since they joined */
const unreadOf = (sql: Sql, teamId: number, userId: number, joined: number) =>
  sql.get<{ n: number }>(
    `SELECT COUNT(*) n FROM team_chat WHERE team_id = ? AND user_id != ? AND at >= ?
     AND id > COALESCE((SELECT last_id FROM team_chat_read WHERE team_id = ? AND user_id = ?), 0)
     AND user_id NOT IN (SELECT blocked_id FROM blocks WHERE user_id = ?)`,
    teamId, userId, joined, teamId, userId, userId,
  )?.n ?? 0;

const markRead = (sql: Sql, teamId: number, userId: number) =>
  sql.run(
    `INSERT INTO team_chat_read (team_id, user_id, last_id) VALUES (?, ?, COALESCE((SELECT MAX(id) FROM team_chat WHERE team_id = ?), 0))
     ON CONFLICT(team_id, user_id) DO UPDATE SET last_id = excluded.last_id`,
    teamId, userId, teamId,
  );

/* one line: no control or direction-override characters, spaces collapsed (as chat.ts) */
const cleanLine = (v: unknown) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const playedIds = (v: string): number[] | null => {
  if (!v) return null;
  try {
    const a = JSON.parse(v);
    return Array.isArray(a) ? a.filter((x): x is number => Number.isInteger(x)) : null;
  } catch {
    return null;
  }
};

/* totals over decided scrims, oldest first */
function teamTotals(rows: { winner: number | null; status: string }[], teamId: number): TeamTotals {
  const t: TeamTotals = { played: 0, wins: 0, losses: 0, draws: 0, forfeitWins: 0, forfeitLosses: 0, winRate: null, streak: null, best: 0 };
  let run = 0;
  for (const r of rows) {
    if (r.status !== 'done' && r.status !== 'forfeit') continue;
    t.played++;
    const res = r.winner === null ? 'draw' : r.winner === teamId ? 'won' : 'lost';
    if (res === 'won') t.wins++;
    else if (res === 'lost') t.losses++;
    else t.draws++;
    if (r.status === 'forfeit') res === 'won' ? t.forfeitWins++ : t.forfeitLosses++;
    if (res === 'draw') t.streak = null;
    else t.streak = t.streak?.result === res ? { result: res, n: t.streak.n + 1 } : { result: res, n: 1 };
    run = res === 'won' ? run + 1 : 0;
    t.best = Math.max(t.best, run);
  }
  if (t.played) t.winRate = Math.round((100 * t.wins) / t.played);
  return t;
}

/* ---------- reads ---------- */

const teamById = (sql: Sql, id: number) => sql.get<TeamRow>('SELECT * FROM teams WHERE id = ?', id);
const teamByTag = (sql: Sql, tag: string) => sql.get<TeamRow>('SELECT * FROM teams WHERE tag_lc = ?', tag.toLowerCase());
const membersOf = (sql: Sql, teamId: number) =>
  sql.all<MemberRow>('SELECT * FROM team_members WHERE team_id = ?', teamId).sort((x, y) => ROLE_ORDER[x.role] - ROLE_ORDER[y.role] || x.joined - y.joined);
const memberOf = (sql: Sql, teamId: number, userId: number) => sql.get<MemberRow>('SELECT * FROM team_members WHERE team_id = ? AND user_id = ?', teamId, userId);
const teamCount = (sql: Sql, userId: number) => sql.get<{ n: number }>('SELECT COUNT(*) n FROM team_members WHERE user_id = ?', userId)?.n ?? 0;
const friends = (sql: Sql, a: number, b: number) => !!sql.get('SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ?', a, b);
const usersByIds = (sql: Sql, ids: number[]) =>
  new Map(ids.length ? chunkedAll<UserRow>(sql, ids, (q) => `SELECT * FROM users WHERE id IN ${q}`).map((u) => [u.id, u]) : []);

const lite = (u: UserRow): SocialUser => ({
  name: u.name,
  displayName: u.display_name || null,
  flair: u.flair === 'plus' && !isPlus(u) ? null : u.flair,
  level: levelForXp(u.xp),
  plus: isPlus(u) || undefined,
  av: avatarOfRow(u),
});

function record(sql: Sql, id: number) {
  const r = sql.get<{ w: number; l: number; d: number }>(
    `SELECT SUM(winner = ?) w, SUM(winner IS NOT NULL AND winner != ?) l, SUM(winner IS NULL AND status = 'done') d
     FROM team_scrims WHERE (a = ? OR b = ?) AND status IN ('done', 'forfeit')`,
    id, id, id, id,
  );
  return { wins: r?.w ?? 0, losses: r?.l ?? 0, draws: r?.d ?? 0 };
}

function teamLite(sql: Sql, t: TeamRow): TeamLite {
  const { wins, losses } = record(sql, t.id);
  const members = sql.get<{ n: number }>('SELECT COUNT(*) n FROM team_members WHERE team_id = ?', t.id)?.n ?? 0;
  return { tag: t.tag, name: t.name, color: TEAM_COLOR_BY_ID[t.color] ?? TEAM_COLORS[0].hex, members, wins, losses };
}

function teamCupsSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS team_cups (team_id INTEGER NOT NULL, cup_id INTEGER NOT NULL, name TEXT NOT NULL, start INTEGER NOT NULL, finish INTEGER NOT NULL, players TEXT NOT NULL, PRIMARY KEY (team_id, cup_id))');
}

/* The bell (notify.ts): a team notification's state now. data: what teams.ts stored ({ t, id }). */
export function teamNote(sql: Sql, userId: number, data: unknown): TeamNote | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const d = data as { t?: string; id?: number };
  const id = Number(d.id);
  if (!Number.isInteger(id)) return undefined;
  if (d.t === 'invite') {
    const t = teamById(sql, id);
    if (!t) return undefined;
    const pending = !t.disbanded && !!sql.get('SELECT 1 FROM team_invites WHERE team_id = ? AND user_id = ?', id, userId);
    return { kind: 'invite', tag: t.tag, color: TEAM_COLOR_BY_ID[t.color] ?? '', pending };
  }
  if (d.t === 'challenge' || d.t === 'ready') {
    const s = sql.get<ScrimRow>('SELECT * FROM team_scrims WHERE id = ?', id);
    if (!s) return undefined;
    const a = teamById(sql, s.a), b = teamById(sql, s.b);
    if (!a || !b) return undefined;
    /* the challenged team as "yours", the other one as vs */
    const mine = d.t === 'challenge' ? b : memberOf(sql, b.id, userId) ? b : a;
    const other = mine === a ? b : a;
    const fresh = d.t === 'challenge' ? s.status === 'asked' && Date.now() - s.created < CHALLENGE_TTL_MS : s.status === 'set';
    return { kind: d.t, tag: mine.tag, color: TEAM_COLOR_BY_ID[mine.color] ?? '', vs: { tag: other.tag, color: TEAM_COLOR_BY_ID[other.color] ?? '' }, size: s.size, scrim: s.id, pending: fresh };
  }
  return undefined;
}

/* account deleted: out of every team (as if they left) and its invites */
export function deleteTeamsOf(sql: Sql, userId: number) {
  for (const m of sql.all<MemberRow>('SELECT * FROM team_members WHERE user_id = ?', userId)) leaveTeam(sql, m.team_id, userId);
  sql.run('DELETE FROM team_invites WHERE user_id = ? OR by_id = ?', userId, userId);
  sql.run('DELETE FROM team_chat WHERE user_id = ?', userId);
}

/* takes someone off a team: a leaving captain hands over to the first co-captain (else the longest-standing member),
   and the last one out disbands it */
function leaveTeam(sql: Sql, teamId: number, userId: number) {
  const m = memberOf(sql, teamId, userId);
  if (!m) return;
  sql.run('DELETE FROM team_members WHERE team_id = ? AND user_id = ?', teamId, userId);
  sql.run('DELETE FROM team_chat_read WHERE team_id = ? AND user_id = ?', teamId, userId);
  const rest = membersOf(sql, teamId);
  if (!rest.length) {
    const now = Date.now();
    sql.run('UPDATE teams SET disbanded = ?, tag_lc = NULL, tag_key = NULL WHERE id = ?', now, teamId);
    sql.run('DELETE FROM team_invites WHERE team_id = ?', teamId);
    /* out of its clan at once (clans.ts clanTeamCheck) */
    clanTeamCheck(sql, teamId);
    sql.run("UPDATE team_scrims SET status = 'cancelled', ended = ? WHERE (a = ? OR b = ?) AND status = 'asked'", now, teamId, teamId);
    return;
  }
  if (m.role === 'captain') {
    const next = rest.find((x) => x.role === 'co') ?? rest[0];
    sql.run("UPDATE team_members SET role = 'captain' WHERE team_id = ? AND user_id = ?", teamId, next.user_id);
  }
}

const SHARED_MSG = 'A clan or community you lead shares this team’s name or tag. Change one first.';
const sharesLed = (sql: Sql, t: TeamRow, leader: number) => sharesWithLed(sql, { kind: 'team', id: t.id }, leader, { name: nameKey(t.name), tag: nameKey(t.tag), lc: t.tag_lc ?? t.tag.toLowerCase() });

/* ---------- the API ---------- */

export class Teams {
  private settled = 0;

  constructor(private db: Db, private hooks: TeamHooks) {}

  private get sql() {
    return this.db.sql;
  }

  private views(rows: ScrimRow[], teamId: number): ScrimView[] {
    const ids = [...new Set(rows.flatMap((r) => [r.a, r.b]))];
    const teams = new Map(ids.length ? chunkedAll<TeamRow>(this.sql, ids, (q) => `SELECT * FROM teams WHERE id IN ${q}`).map((t) => [t.id, t]) : []);
    return rows.map((r) => {
      const home = r.a === teamId;
      const o = teams.get(home ? r.b : r.a);
      const v: ScrimView = {
        id: r.id, status: r.status, home, vs: { tag: o?.tag ?? '?', name: o?.name ?? 'A team', color: TEAM_COLOR_BY_ID[o?.color ?? ''] ?? TEAM_COLORS[7].hex },
        size: r.size, mode: r.mode, map: BUILTIN_BY_ID[r.map]?.name ?? '', minutes: r.minutes, caps: r.caps, at: r.ended || r.answered || r.created,
      };
      if (r.status === 'set') {
        v.join = `/g/${r.room}`;
        v.watch = `/g/${r.room}?watch=1`;
        v.deadline = r.deadline;
      }
      if (r.status === 'done' || r.status === 'forfeit') {
        v.result = r.winner === null ? 'draw' : r.winner === teamId ? 'won' : 'lost';
        v.score = home ? [r.score_a, r.score_b] : [r.score_b, r.score_a];
      }
      return v;
    });
  }

  private teamView(t: TeamRow, user: UserRow | null): TeamView {
    const sql = this.sql;
    const ms = membersOf(sql, t.id);
    const users = usersByIds(sql, ms.map((m) => m.user_id));
    const rows = ms.filter((m) => users.has(m.user_id));
    const pres = presenceOfUsers({ db: this.db, user, isAdmin: (u) => this.hooks.isAdmin(u), presence: () => this.hooks.presence() }, rows.map((m) => users.get(m.user_id)!));
    const roster: TeamMemberView[] = rows.map((m, i) => ({ ...lite(users.get(m.user_id)!), role: m.role, slot: m.slot, joined: m.joined, presence: pres[i] }));
    const me = user ? ms.find((m) => m.user_id === user.id) : undefined;
    const { draws } = record(sql, t.id);
    const open = sql.all<ScrimRow>("SELECT * FROM team_scrims WHERE (a = ? OR b = ?) AND status IN ('asked', 'set') ORDER BY created DESC LIMIT 20", t.id, t.id);
    const recent = sql.all<ScrimRow>("SELECT * FROM team_scrims WHERE (a = ? OR b = ?) AND status IN ('done', 'forfeit') ORDER BY ended DESC LIMIT 10", t.id, t.id);
    const view: TeamView = {
      ...teamLite(sql, t), created: t.created, roster, you: me ? { role: me.role, slot: me.slot } : null,
      invited: !!user && !!sql.get('SELECT 1 FROM team_invites WHERE team_id = ? AND user_id = ?', t.id, user.id),
      draws, open: this.views(open, t.id), recent: this.views(recent, t.id), rank: teamRank(sql, t),
    };
    if (me) view.unread = unreadOf(sql, t.id, me.user_id, me.joined);
    if (isCaptain(me)) {
      const inv = sql.all<{ user_id: number }>('SELECT user_id FROM team_invites WHERE team_id = ? ORDER BY at', t.id);
      const iu = usersByIds(sql, inv.map((r) => r.user_id));
      view.pending = inv.map((r) => iu.get(r.user_id)).filter((u): u is UserRow => !!u).map(lite);
    }
    return view;
  }

  private mine(user: UserRow): MyTeams {
    const sql = this.sql;
    const ms = sql.all<MemberRow & TeamRow>('SELECT m.*, t.* FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id = ? ORDER BY m.joined', user.id);
    const live = new Set(sql.all<{ a: number; b: number }>("SELECT a, b FROM team_scrims WHERE status = 'set'").flatMap((r) => [r.a, r.b]));
    const inv = sql.all<TeamRow & { by_id: number | null }>('SELECT t.*, i.by_id FROM team_invites i JOIN teams t ON t.id = i.team_id WHERE i.user_id = ? AND t.disbanded = 0 ORDER BY i.at DESC', user.id);
    const by = usersByIds(sql, inv.map((r) => r.by_id).filter((x): x is number => x !== null));
    return {
      teams: ms.map((m) => ({
        ...teamLite(sql, { ...m, id: m.team_id }), role: m.role, slot: m.slot, live: live.has(m.team_id) || undefined,
        unread: unreadOf(sql, m.team_id, user.id, m.joined) || undefined,
      })),
      invites: inv.map((t) => ({ ...teamLite(sql, t), by: t.by_id !== null && by.has(t.by_id) ? lite(by.get(t.by_id)!) : null })),
    };
  }

  private nameProblem(name: string) {
    if (!TEAM_NAME_RE.test(name)) return 'Team names are 3 to 24 letters, numbers, spaces, dots, dashes, apostrophes or &.';
    if (GUESTY_RE.test(name) || blockedText(name)) return 'Pick another name.';
    return null;
  }
  private classicGameblem(tag: string) {
    if (!TEAM_TAG_RE.test(tag)) return 'Tags are 2 to 4 letters or numbers.';
    if (blockedText(tag)) return 'Pick another tag.';
    return null;
  }

  private notifyTeam(teamId: number, kind: 'invite' | 'notice', actor: number | null, data: Record<string, unknown>, skip?: number) {
    for (const m of membersOf(this.sql, teamId)) if (m.user_id !== skip) notify(this.sql, m.user_id, kind, actor, data);
  }
  private notifyCaptains(teamId: number, kind: 'invite' | 'notice', actor: number | null, data: Record<string, unknown>, skip?: number) {
    for (const m of membersOf(this.sql, teamId)) if (isCaptain(m) && m.user_id !== skip) notify(this.sql, m.user_id, kind, actor, data);
  }

  /* ---------- scrims: rooms and results ---------- */

  /* does the room `code` hold a scrim (World's placing, worker.ts placeCustom: never a write) */
  holdsScrim(code: string): boolean {
    return !!code && !!this.db.sql.get<{ id: number }>("SELECT id FROM team_scrims WHERE room = ? AND room != '' LIMIT 1", code);
  }

  /* A private room asks whether it holds a scrim (`code`), and the joiner's account. null: it doesn't. */
  seat(code: string, userId: number | null, now = Date.now()): ScrimSeat | null {
    if (!code) return null;
    const s = this.sql.get<ScrimRow>("SELECT * FROM team_scrims WHERE room = ? AND room != '' ORDER BY id DESC LIMIT 1", code);
    if (!s) return null;
    this.settle(now);
    const row = this.sql.get<ScrimRow>('SELECT * FROM team_scrims WHERE id = ?', s.id)!;
    const side = (teamId: number) => {
      const t = teamById(this.sql, teamId);
      const ms = membersOf(this.sql, teamId);
      return {
        team: teamId, tag: t?.tag ?? '?', name: t?.name ?? '', color: TEAM_COLOR_BY_ID[t?.color ?? ''] ?? TEAM_COLORS[7].hex,
        /* starters first, then subs */
        members: [...ms.filter((m) => m.slot === 'starter'), ...ms.filter((m) => m.slot !== 'starter')].map((m) => ({ id: m.user_id, starter: m.slot === 'starter', captain: isCaptain(m) })),
      };
    };
    const red = side(row.a), blue = side(row.b);
    /* who came, for settle() when the room is gone */
    if (userId !== null && row.status === 'set') {
      if (red.members.some((m) => m.id === userId)) this.sql.run('UPDATE team_scrims SET came_a = ? WHERE id = ?', now, row.id);
      else if (blue.members.some((m) => m.id === userId)) this.sql.run('UPDATE team_scrims SET came_b = ? WHERE id = ?', now, row.id);
    }
    return {
      id: row.id, over: row.status !== 'set', size: row.size, deadline: row.deadline, sides: [red, blue],
      settings: { timeLimitMin: row.minutes, capLimit: row.caps, teamSize: row.size },
    };
  }

  /* the room's no-show call at the deadline: missing[0] red had nobody, missing[1] blue */
  noShow(code: string, missing: [boolean, boolean], now = Date.now()) {
    const s = this.sql.get<ScrimRow>("SELECT * FROM team_scrims WHERE room = ? AND room != '' AND status = 'set'", code);
    if (!s || (!missing[0] && !missing[1])) return;
    this.forfeit(s, missing[0] && missing[1] ? null : missing[0] ? s.b : s.a, now);
  }

  private forfeit(s: ScrimRow, winner: number | null, now: number) {
    const a = teamById(this.sql, s.a), b = teamById(this.sql, s.b);
    if (winner === null) {
      this.sql.run("UPDATE team_scrims SET status = 'void', ended = ? WHERE id = ? AND status = 'set'", now, s.id);
      const text = `${a?.tag ?? '?'} vs ${b?.tag ?? '?'}: nobody showed.`;
      this.notifyCaptains(s.a, 'notice', null, { text });
      this.notifyCaptains(s.b, 'notice', null, { text });
      return;
    }
    const changed = this.sql.run("UPDATE team_scrims SET status = 'forfeit', winner = ?, ended = ? WHERE id = ? AND status = 'set'", winner, now, s.id).changes;
    if (!changed) return;
    rateScrim(this.sql, this.sql.get<ScrimRow>('SELECT * FROM team_scrims WHERE id = ?', s.id)!, now);
    const w = winner === s.a ? a : b, l = winner === s.a ? b : a;
    const text = `${l?.tag ?? '?'} didn’t show. ${w?.tag ?? '?'} wins by forfeit.`;
    this.notifyTeam(s.a, 'notice', null, { text });
    this.notifyTeam(s.b, 'notice', null, { text });
  }

  /* A saved game (records.ts): a scrim room's game sets that scrim's result, once. */
  report(p: RecordPayload, now = Date.now()) {
    const tm = p.teamMatch;
    if (!tm || !Number.isInteger(tm.id)) return;
    const s = this.sql.get<ScrimRow>("SELECT * FROM team_scrims WHERE id = ? AND status = 'set'", tm.id);
    if (!s || s.room !== tm.room) return;
    const [ra, rb] = p.result.score;
    const winner = p.winner === 1 ? s.a : p.winner === 2 ? s.b : null;
    /* who played for each side (red is the challenging team), for the History tab */
    const played = (team: number) => JSON.stringify([...new Set(p.players.filter((x) => x.team === team && x.userId !== null).map((x) => x.userId))]);
    const changed = this.sql.run(
      "UPDATE team_scrims SET status = 'done', winner = ?, score_a = ?, score_b = ?, ended = ?, played_a = ?, played_b = ? WHERE id = ? AND status = 'set'",
      winner, ra, rb, now, played(1), played(2), s.id,
    ).changes;
    if (!changed) return;
    rateScrim(this.sql, this.sql.get<ScrimRow>('SELECT * FROM team_scrims WHERE id = ?', s.id)!, now);
    const a = teamById(this.sql, s.a), b = teamById(this.sql, s.b);
    const text =
      winner === null ? `${a?.tag} and ${b?.tag} drew ${ra}-${rb}.` : winner === s.a ? `${a?.tag} beat ${b?.tag} ${ra}-${rb}.` : `${b?.tag} beat ${a?.tag} ${rb}-${ra}.`;
    this.notifyTeam(s.a, 'notice', null, { text });
    this.notifyTeam(s.b, 'notice', null, { text });
  }

  /* Lapsed challenges, and scrims whose room is gone without a result: one side came (the other forfeits), or
     neither or both and nothing was played (called off). A game that started but never reported is called off after
     3 hours. Runs on API calls, at most every 5 s. */
  settle(now = Date.now(), force = false) {
    if (!force && now - this.settled < 5000) return;
    this.settled = now;
    const sql = this.sql;
    sql.run("UPDATE team_scrims SET status = 'expired', ended = ? WHERE status = 'asked' AND created < ?", now, now - CHALLENGE_TTL_MS);
    for (const s of sql.all<ScrimRow>("SELECT * FROM team_scrims WHERE status = 'set' AND deadline < ?", now - 90_000)) {
      let st: { phase: string } | null = null;
      try {
        st = this.hooks.roomState(s.room);
      } catch {
        st = null;
      }
      if (st && st.phase !== 'warmup') {
        if (now > s.deadline + 3 * 3600_000) this.forfeit(s, null, now);
        continue;
      }
      /* the room decides at the deadline itself; this is for a room that's gone or never answered */
      if (st && now < s.deadline + 3 * 60_000) continue;
      const a = s.came_a > 0, b = s.came_b > 0;
      this.forfeit(s, a && !b ? s.a : b && !a ? s.b : null, now);
    }
  }

  /* Node: the map and name to bring a scrim's room back with, if it closed before the game (rooms close when empty) */
  roomFor(code: string): { map: string; name: string } | null {
    const s = this.sql.get<ScrimRow>("SELECT * FROM team_scrims WHERE room = ? AND room != '' AND status = 'set'", code);
    if (!s) return null;
    const a = teamById(this.sql, s.a), b = teamById(this.sql, s.b);
    return { map: s.map, name: `${a?.tag ?? '?'} vs ${b?.tag ?? '?'}` };
  }

  /* ---------- routes ---------- */

  async route(req: Request, path: string, user: UserRow | null, ip: string): Promise<Response | null> {
    const isTeams = path === '/api/teams' || path.startsWith('/api/teams/');
    const isScrims = path.startsWith('/api/scrims/');
    if (!isTeams && !isScrims) return null;
    const sql = this.sql;
    const now = Date.now();
    this.settle(now);
    const method = req.method;
    let b: Record<string, any> = {};
    if (method === 'POST') {
      const text = await req.text();
      if (text.length > 4000) return json(413, { error: 'Too large.' });
      try {
        b = JSON.parse(text || '{}') ?? {};
      } catch {
        b = {};
      }
    }

    if (path === '/api/teams/mine' && method === 'GET') {
      if (!user) return json(200, { teams: [], invites: [] } satisfies MyTeams);
      return json(200, this.mine(user));
    }

    if (path === '/api/teams' && method === 'POST') {
      if (!user) return json(401, { error: 'Sign in to make a team.' });
      /* (a team's name is words for everyone: not while muted, as a clan's) */
      if (isMuted(user)) return json(403, { error: MUTED_MSG, mutedUntil: user.muted_until });
      const name = cleanTeamName(b.name), tag = cleanTag(b.tag);
      const bad = this.nameProblem(name) ?? this.classicGameblem(tag);
      if (bad) return json(400, { error: bad });
      if (!isTeamColor(b.color)) return json(400, { error: 'Pick a color.' });
      if (teamCount(sql, user.id) >= TEAMS_PER_PLAYER) return json(400, { error: `You can be in ${TEAMS_PER_PLAYER} teams at most.` });
      /* one key space with communities and clans (groupNames.ts) */
      const self = { kind: 'team' as const, id: 0 };
      if (teamByTag(sql, tag) || keyTaken(sql, { kind: 'tag', key: nameKey(tag), lc: tag.toLowerCase(), self, leader: user.id, now })) return json(409, { error: 'That tag is taken.' });
      if (keyTaken(sql, { kind: 'name', key: nameKey(name), self, leader: user.id, now })) return json(409, { error: 'That name is taken.' });
      if (limited(`teammake:${user.id}`, limit('teams.teammake.count'), limit('teams.teammake.ms'))) return json(429, { error: 'You’ve made a lot of teams. Try again later.' });
      const id = sql.run('INSERT INTO teams (name, tag, tag_lc, color, created, created_by, name_key, tag_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', name, tag, tag.toLowerCase(), b.color, now, user.id, nameKey(name), nameKey(tag)).lastId;
      sql.run("INSERT INTO team_members (team_id, user_id, role, slot, joined) VALUES (?, ?, 'captain', 'starter', ?)", id, user.id, now);
      return json(200, { tag });
    }

    if (path === '/api/teams/board' && method === 'GET') return json(200, { rows: this.board() });

    const sp = /^\/api\/scrims\/(\d+)\/(accept|decline|cancel)$/.exec(path);
    if (sp) {
      if (method !== 'POST') return json(404, { error: 'Not found.' });
      if (!user) return json(401, { error: 'Sign in first.' });
      return this.answerScrim(Number(sp[1]), sp[2] as 'accept' | 'decline' | 'cancel', user, req, ip, now);
    }

    const tp = /^\/api\/teams\/([A-Za-z0-9]{1,8})(?:\/([a-z]+))?$/.exec(path);
    if (!tp) return json(404, { error: 'Not found.' });
    const t = teamByTag(sql, tp[1]);
    if (!t) return json(404, { error: 'No team with that tag.' });
    const action = tp[2] ?? '';
    if (!action) return method === 'GET' ? json(200, { team: this.teamView(t, user) }) : json(404, { error: 'Not found.' });
    if (action === 'history' && method === 'GET') return json(200, this.history(t));
    if (action === 'chat' && method === 'GET') {
      if (!user) return json(401, { error: 'Sign in first.' });
      if (!memberOf(sql, t.id, user.id)) return json(403, { error: 'Team chat is for members.' });
      return json(200, this.chat(t, user, Number(new URL(req.url).searchParams.get('after')) || 0));
    }
    if (method !== 'POST') return json(404, { error: 'Not found.' });
    if (!user) return json(401, { error: 'Sign in first.' });
    if (limited(`teamact:${user.id}`, limit('teams.teamact.count'), limit('teams.teamact.ms'))) return json(429, { error: 'Slow down a little.' });
    const me = memberOf(sql, t.id, user.id);
    const ok = () => json(200, { team: this.teamView(teamById(sql, t.id)!, user) });
    const target = () => {
      const u = this.db.userByName(String(b.name ?? ''));
      return u ? { u, m: memberOf(sql, t.id, u.id) } : null;
    };

    switch (action) {
      case 'invite': {
        if (!isCaptain(me)) return json(403, { error: 'Only captains invite.' });
        const x = target();
        if (!x || x.u.id === user.id) return json(404, { error: 'No player by that name.' });
        if (x.m) return json(400, { error: 'They’re already on the team.' });
        if (!friends(sql, user.id, x.u.id) || !kidMayRead(sql, x.u, user.id, 'invite')) return json(403, { error: 'You can only invite friends.' });
        /* a block either way (as every invite), then their Who can invite me: Nobody (privacyChoices.ts; team invites were
           friends only already, so Friends changes nothing here) */
        if (sql.get('SELECT 1 FROM blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)', x.u.id, user.id, user.id, x.u.id)) return json(403, { error: 'You can’t invite this player.' });
        if (choice(x.u, 'invitesFrom') === 'nobody') return json(403, { error: 'They’ve turned invites off.' });
        const n = membersOf(sql, t.id).length;
        if (n >= TEAM_MAX) return json(400, { error: `Teams have ${TEAM_MAX} players at most.` });
        if (teamCount(sql, x.u.id) >= TEAMS_PER_PLAYER) return json(400, { error: `They’re in ${TEAMS_PER_PLAYER} teams already.` });
        if ((sql.get<{ n: number }>('SELECT COUNT(*) n FROM team_invites WHERE team_id = ?', t.id)?.n ?? 0) >= TEAM_MAX * 2) return json(400, { error: 'Too many invites waiting.' });
        if (limited(`teaminv:${t.id}:${x.u.id}`, limit('teams.teaminv.count'), limit('teams.teaminv.ms'))) return json(429, { error: 'You just invited them.' });
        sql.run('INSERT OR REPLACE INTO team_invites (team_id, user_id, by_id, at) VALUES (?, ?, ?, ?)', t.id, x.u.id, user.id, now);
        notify(sql, x.u.id, 'invite', user.id, { join: `/team/${t.tag}`, map: '', team: { t: 'invite', id: t.id } });
        return ok();
      }
      case 'uninvite': {
        if (!isCaptain(me)) return json(403, { error: 'Only captains do that.' });
        const x = target();
        if (x) sql.run('DELETE FROM team_invites WHERE team_id = ? AND user_id = ?', t.id, x.u.id);
        return ok();
      }
      case 'answer': {
        const had = sql.run('DELETE FROM team_invites WHERE team_id = ? AND user_id = ?', t.id, user.id).changes;
        if (!had) return me ? ok() : json(404, { error: 'That invite is gone.' });
        if (!b.accept) return ok();
        if (me) return ok();
        if (teamCount(sql, user.id) >= TEAMS_PER_PLAYER) return json(400, { error: `You can be in ${TEAMS_PER_PLAYER} teams at most. Leave one first.` });
        const ms = membersOf(sql, t.id);
        if (ms.length >= TEAM_MAX) return json(400, { error: 'The team is full.' });
        const slot: TeamSlot = ms.filter((m) => m.slot === 'starter').length < STARTERS_MAX ? 'starter' : 'sub';
        sql.run("INSERT INTO team_members (team_id, user_id, role, slot, joined) VALUES (?, ?, 'member', ?, ?)", t.id, user.id, slot, now);
        /* someone outside the team's clan: the team comes out of it at once (clans.ts clanTeamCheck) */
        clanTeamCheck(sql, t.id);
        this.notifyCaptains(t.id, 'notice', null, { text: `${user.display_name || user.name} joined ${t.tag}.` }, user.id);
        return ok();
      }
      case 'leave': {
        if (!me) return json(400, { error: 'You’re not on this team.' });
        /* a captain leaving hands the team on (leaveTeam): the same rule as a hand-over */
        if (me.role === 'captain' && membersOf(sql, t.id).length > 1 && sharesLed(sql, t, user.id)) return json(400, { error: SHARED_MSG });
        leaveTeam(sql, t.id, user.id);
        return json(200, { ok: true, disbanded: !!teamById(sql, t.id)?.disbanded });
      }
      case 'kick': {
        if (!isCaptain(me)) return json(403, { error: 'Only captains do that.' });
        const x = target();
        if (!x?.m) return json(404, { error: 'They’re not on the team.' });
        if (x.u.id === user.id) return json(400, { error: 'Use Leave.' });
        if (x.m.role === 'captain' || (x.m.role === 'co' && me.role !== 'captain')) return json(403, { error: 'Only the captain removes co-captains.' });
        leaveTeam(sql, t.id, x.u.id);
        return ok();
      }
      case 'slot': {
        if (!isCaptain(me)) return json(403, { error: 'Only captains do that.' });
        const x = target();
        if (!x?.m) return json(404, { error: 'They’re not on the team.' });
        if (b.slot !== 'starter' && b.slot !== 'sub') return json(400, { error: 'Starter or sub.' });
        if (b.slot === 'starter' && x.m.slot !== 'starter' && membersOf(sql, t.id).filter((m) => m.slot === 'starter').length >= STARTERS_MAX) {
          return json(400, { error: `${STARTERS_MAX} starters at most. Make someone a sub first.` });
        }
        sql.run('UPDATE team_members SET slot = ? WHERE team_id = ? AND user_id = ?', b.slot, t.id, x.u.id);
        return ok();
      }
      case 'role': {
        if (me?.role !== 'captain') return json(403, { error: 'Only the captain does that.' });
        const x = target();
        if (!x?.m) return json(404, { error: 'They’re not on the team.' });
        if (x.u.id === user.id) return json(400, { error: 'Hand over the captaincy instead.' });
        if (b.role !== 'co' && b.role !== 'member') return json(400, { error: 'Co-captain or member.' });
        sql.run('UPDATE team_members SET role = ? WHERE team_id = ? AND user_id = ?', b.role, t.id, x.u.id);
        return ok();
      }
      case 'captain': {
        if (me?.role !== 'captain') return json(403, { error: 'Only the captain does that.' });
        const x = target();
        if (!x?.m) return json(404, { error: 'They’re not on the team.' });
        if (x.u.id === user.id) return ok();
        if (sharesLed(sql, t, user.id)) return json(400, { error: SHARED_MSG });
        sql.run("UPDATE team_members SET role = 'captain' WHERE team_id = ? AND user_id = ?", t.id, x.u.id);
        sql.run("UPDATE team_members SET role = 'co' WHERE team_id = ? AND user_id = ?", t.id, user.id);
        notify(sql, x.u.id, 'notice', null, { text: `You’re the captain of ${t.tag} now.` });
        return ok();
      }
      case 'edit': {
        if (me?.role !== 'captain') return json(403, { error: 'Only the captain does that.' });
        if (b.name !== undefined) {
          if (isMuted(user)) return json(403, { error: MUTED_MSG, mutedUntil: user.muted_until });
          const name = cleanTeamName(b.name);
          const bad = this.nameProblem(name);
          if (bad) return json(400, { error: bad });
          if (keyTaken(sql, { kind: 'name', key: nameKey(name), self: { kind: 'team', id: t.id }, leader: user.id, now })) return json(409, { error: 'That name is taken.' });
          sql.run('UPDATE teams SET name = ?, name_key = ? WHERE id = ?', name, nameKey(name), t.id);
        }
        if (b.color !== undefined) {
          if (!isTeamColor(b.color)) return json(400, { error: 'Pick a color.' });
          sql.run('UPDATE teams SET color = ? WHERE id = ?', b.color, t.id);
        }
        return ok();
      }
      case 'challenge':
        if (!isCaptain(me)) return json(403, { error: 'Only captains challenge.' });
        return this.challenge(t, user, b, now);
      case 'chat': {
        if (!me) return json(403, { error: 'Team chat is for members.' });
        if (isMuted(user)) return json(403, { error: MUTED_MSG, mutedUntil: user.muted_until });
        const text = cleanLine(b.text);
        if (!text) return json(400, { error: 'Say something.' });
        if (text.length > TEAM_CHAT_MAX) return json(400, { error: `Up to ${TEAM_CHAT_MAX} characters.` });
        /* slurs aren't dropped from chat: each viewer's browser masks them (Hide slurs, shared/profanity.ts) */
        if (limited(`teamchat:${user.id}`, limit('teams.teamchat.count'), limit('teams.teamchat.ms')) || limited(`teamchat-min:${user.id}`, limit('teams.teamchat-min.count'), limit('teams.teamchat-min.ms'))) return json(429, { error: 'Slow down a little.' });
        const id = sql.run('INSERT INTO team_chat (id, team_id, user_id, body, at) VALUES (?, ?, ?, ?, ?)', nextId(sql, 'team_chat'), t.id, user.id, text, now).lastId;
        /* the last TEAM_CHAT_KEEP per team */
        sql.run(
          'DELETE FROM team_chat WHERE team_id = ? AND id <= (SELECT id FROM team_chat WHERE team_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)',
          t.id, t.id, TEAM_CHAT_KEEP,
        );
        return json(200, { ...this.chat(t, user, Number(b.after) || 0), id });
      }
      case 'message': {
        if (me) return json(400, { error: 'Use team chat.' });
        if (isMuted(user)) return json(403, { error: MUTED_MSG, mutedUntil: user.muted_until });
        const text = cleanLine(b.text);
        if (!text) return json(400, { error: 'Say something.' });
        if (text.length > TEAM_NOTE_MAX) return json(400, { error: `Up to ${TEAM_NOTE_MAX} characters.` });
        if (blockedText(text)) return json(400, { error: 'That message can’t be sent.' });
        if (limited(`teammsg:${t.id}:${user.id}`, limit('teams.teammsg.count'), limit('teams.teammsg.ms')) || limited(`teammsg:${user.id}`, limit('teams.teammsg.count.2'), limit('teams.teammsg.ms.2'))) return json(429, { error: 'You just wrote to them. Try again later.' });
        /* the note's words only to a captain who may read them: an under-13 captain gets the notice without it (kidText.ts) */
        const who = user.display_name || user.name, join = `/u/${encodeURIComponent(user.name)}`;
        for (const c of membersOf(sql, t.id)) {
          if (!isCaptain(c)) continue;
          notify(sql, c.user_id, 'notice', user.id, { text: kidMayRead(sql, c.user_id, user.id, 'text') ? `${who} to ${t.tag} captains: “${text}”` : `${who} wrote to ${t.tag} captains.`, join });
        }
        return json(200, { ok: true });
      }
    }
    return json(404, { error: 'Not found.' });
  }

  /* the Teams board: placed teams (TEAM_PLACEMENT scrims), highest rating first; ties go to the earlier last scrim */
  board(): TeamBoardRow[] {
    const rows = this.sql.all<TeamRow & { last: number | null }>(
      `SELECT t.*, (SELECT MAX(s.ended) FROM team_scrims s WHERE (s.a = t.id OR s.b = t.id) AND s.status IN ('done', 'forfeit')) last
       FROM teams t WHERE t.disbanded = 0 AND t.rated >= ? ORDER BY t.rating DESC, last ASC, t.id ASC LIMIT 100`,
      TEAM_PLACEMENT,
    );
    return rows.map((t) => {
      const { wins, losses, draws } = record(this.sql, t.id);
      return {
        tag: t.tag, name: t.name, color: TEAM_COLOR_BY_ID[t.color] ?? TEAM_COLORS[0].hex, rating: Math.round(t.rating),
        tier: teamTierOf(t.rating, t.rated)!.id, wins, losses, draws, last: t.last ?? 0,
      };
    });
  }

  /* the History tab: the newest 100 decided scrims with who played and the rating change, and totals over all */
  history(t: TeamRow): TeamHistory {
    const sql = this.sql;
    const all = sql.all<{ winner: number | null; status: string }>("SELECT winner, status FROM team_scrims WHERE (a = ? OR b = ?) AND status IN ('done', 'forfeit') ORDER BY ended, id", t.id, t.id);
    const rows = sql.all<ScrimRow>("SELECT * FROM team_scrims WHERE (a = ? OR b = ?) AND status IN ('done', 'forfeit') ORDER BY ended DESC, id DESC LIMIT 100", t.id, t.id);
    const ids = rows.map((r) => (r.status === 'done' ? playedIds(r.a === t.id ? r.played_a : r.played_b) : null));
    const users = usersByIds(sql, [...new Set(ids.flatMap((x) => x ?? []))]);
    const changes = new Map(
      rows.length
        ? chunkedAll<{ scrim_id: number; before: number; after: number }>(sql, rows.map((r) => r.id), (q) => `SELECT scrim_id, before, after FROM team_rating_history WHERE team_id = ? AND scrim_id IN ${q}`, { before: [t.id] })
            .map((h) => [h.scrim_id, { before: Math.round(h.before), after: Math.round(h.after) }])
        : [],
    );
    const views = this.views(rows, t.id);
    const cupRows = sql.all<{ cup_id: number; name: string; start: number; finish: number; players: string }>('SELECT * FROM team_cups WHERE team_id = ? ORDER BY start DESC LIMIT 50', t.id);
    const cupIds = cupRows.map((r) => playedIds(r.players) ?? []);
    const cupUsers = usersByIds(sql, [...new Set(cupIds.flat())]);
    const cups: TeamCupRow[] = cupRows.map((r, i) => ({
      id: r.cup_id, name: r.name, start: r.start, finish: (r.finish >= 0 && r.finish <= 3 ? r.finish : 0) as TeamCupRow['finish'],
      players: cupIds[i].map((id) => cupUsers.get(id)).filter((u): u is UserRow => !!u).map(lite),
    }));
    return {
      cups,
      rows: views.map((v, i): TeamHistoryRow => {
        const p = ids[i];
        const out: TeamHistoryRow = { ...v, players: p ? p.map((id) => users.get(id)).filter((u): u is UserRow => !!u).map(lite) : null };
        const c = changes.get(v.id);
        if (c) out.rating = c;
        return out;
      }),
      totals: teamTotals(all, t.id),
    };
  }

  /* team chat after `after` (the newest TEAM_CHAT_KEEP), said since you joined, minus people you blocked; reading
     marks it read */
  private chat(t: TeamRow, user: UserRow, after: number): TeamChatData {
    const sql = this.sql;
    const joined = memberOf(sql, t.id, user.id)?.joined ?? Date.now();
    const rows = sql.all<UserRow & { mid: number; body: string; mat: number }>(
      `SELECT u.*, c.id mid, c.body, c.at mat FROM team_chat c JOIN users u ON u.id = c.user_id
       WHERE c.team_id = ? AND c.id > ? AND c.at >= ? AND c.user_id NOT IN (SELECT blocked_id FROM blocks WHERE user_id = ?) ORDER BY c.id DESC LIMIT ?`,
      t.id, after, joined, user.id, TEAM_CHAT_KEEP,
    );
    markRead(sql, t.id, user.id);
    const muted = isMuted(user);
    /* under 13 (privacy.ts isKid): no line another member typed, as in a game (server-rs chat.rs) */
    const kid = isKid(user);
    return {
      lines: rows.reverse().filter((r) => !kid || r.id === user.id).map((r): TeamChatLine => {
        const l: TeamChatLine = { id: r.mid, at: r.mat, text: r.body, user: r.name, name: r.display_name || r.name, level: levelForXp(r.xp) };
        if (isPlus(r)) l.plus = true;
        if (r.id === user.id) l.mine = true;
        return l;
      }),
      canPost: !muted,
      ...(muted ? { mutedUntil: user.muted_until } : {}),
    };
  }

  private challenge(t: TeamRow, user: UserRow, b: Record<string, any>, now: number): Response {
    const sql = this.sql;
    const vs = teamByTag(sql, cleanTag(b.vs));
    if (!vs) return json(404, { error: 'No team with that tag.' });
    if (vs.id === t.id) return json(400, { error: 'Pick another team.' });
    const size = SCRIM_SIZES.includes(b.size) ? (b.size as number) : 4;
    const mode: ScrimMode = SCRIM_MODES.includes(b.mode) ? b.mode : 'ctf';
    const map = typeof b.map === 'string' && b.map ? b.map : '';
    if (map && !(LISTED_MAPS.some((m) => m.id === map) && !isRemovedBuiltin(map) && queueOf(BUILTIN_BY_ID[map]) === mode)) return json(400, { error: 'Pick a map for that mode.' });
    const minutes = clamp(b.minutes, 2, 20, 8), caps = clamp(b.caps, 0, 10, 3);
    const open = sql.get('SELECT 1 FROM team_scrims WHERE ((a = ? AND b = ?) OR (a = ? AND b = ?)) AND status IN (\'asked\', \'set\')', t.id, vs.id, vs.id, t.id);
    if (open) return json(400, { error: 'You already have a scrim with them.' });
    if ((sql.get<{ n: number }>("SELECT COUNT(*) n FROM team_scrims WHERE a = ? AND status = 'asked'", t.id)?.n ?? 0) >= OPEN_CHALLENGES) return json(400, { error: 'Wait for an answer to your other challenges.' });
    if (this.shared(t.id, vs.id)) return json(400, { error: 'Someone is on both teams.' });
    if (limited(`challenge:${user.id}`, limit('teams.challenge.count'), limit('teams.challenge.ms'))) return json(429, { error: 'Slow down a little.' });
    const id = sql.run(
      "INSERT INTO team_scrims (a, b, by_id, size, mode, map, minutes, caps, status, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'asked', ?)",
      t.id, vs.id, user.id, size, mode, map, minutes, caps, now,
    ).lastId;
    this.notifyCaptains(vs.id, 'invite', user.id, { join: `/team/${vs.tag}`, map: '', team: { t: 'challenge', id } });
    return json(200, { team: this.teamView(t, user), scrim: id });
  }

  private shared(a: number, b: number) {
    return !!this.sql.get('SELECT 1 FROM team_members x JOIN team_members y ON x.user_id = y.user_id WHERE x.team_id = ? AND y.team_id = ?', a, b);
  }

  private async answerScrim(id: number, action: 'accept' | 'decline' | 'cancel', user: UserRow, req: Request, ip: string, now: number): Promise<Response> {
    const sql = this.sql;
    const s = sql.get<ScrimRow>('SELECT * FROM team_scrims WHERE id = ?', id);
    if (!s) return json(404, { error: 'No such scrim.' });
    const a = teamById(sql, s.a)!, bt = teamById(sql, s.b)!;
    const side = action === 'cancel' ? a : bt;
    if (!isCaptain(memberOf(sql, side.id, user.id))) return json(403, { error: 'Only captains answer.' });
    if (s.status !== 'asked') return json(400, { error: s.status === 'set' ? 'It’s already on.' : 'That challenge is closed.' });
    if (action === 'cancel') {
      sql.run("UPDATE team_scrims SET status = 'cancelled', ended = ? WHERE id = ?", now, id);
      return json(200, { team: this.teamView(a, user) });
    }
    if (action === 'decline') {
      sql.run("UPDATE team_scrims SET status = 'declined', answered = ?, ended = ? WHERE id = ?", now, now, id);
      this.notifyCaptains(a.id, 'notice', null, { text: `${bt.tag} declined your scrim.` });
      return json(200, { team: this.teamView(bt, user) });
    }
    if (a.disbanded || bt.disbanded) return json(400, { error: 'That team is gone.' });
    if (this.shared(a.id, bt.id)) return json(400, { error: 'Someone is on both teams.' });
    if (limited(`scrimroom:${networkOf(ip)}`, limit('teams.scrimroom.count'), limit('teams.scrimroom.ms'))) return json(429, { error: 'Wait a few minutes.' });
    const pool = rotationFor(s.mode).filter((m) => BUILTIN_BY_ID[m]);
    const mapId = s.map && BUILTIN_BY_ID[s.map] ? s.map : pool[Math.floor(Math.random() * pool.length)];
    const def = BUILTIN_BY_ID[mapId];
    if (!def) return json(503, { error: 'No map for that mode right now.' });
    let code: string;
    try {
      code = await this.hooks.createRoom(def, `${a.tag} vs ${bt.tag}`, req);
    } catch (e) {
      return json(503, { error: (e as Error).message || 'Servers are busy right now.' });
    }
    const changed = sql.run(
      "UPDATE team_scrims SET status = 'set', answered = ?, room = ?, map = ?, deadline = ? WHERE id = ? AND status = 'asked'",
      now, code, mapId, now + NO_SHOW_MS, id,
    ).changes;
    if (!changed) return json(400, { error: 'That challenge is closed.' });
    const data = { join: `/g/${code}`, map: def.name, team: { t: 'ready', id } };
    this.notifyTeam(a.id, 'invite', user.id, data, user.id);
    this.notifyTeam(bt.id, 'invite', user.id, data, user.id);
    return json(200, { join: `/g/${code}`, team: this.teamView(bt, user) });
  }
}
