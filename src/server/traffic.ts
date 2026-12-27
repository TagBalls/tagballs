import { limit } from './limits';
import type { Db, Sql, UserRow } from './db';
import type { RecordPayload } from './records';
import { TEAM_SPEC, TICK_RATE } from '../shared/constants';
import { limited, randomToken } from './auth';
import { networkOf } from '../shared/network';

const DAY = 86_400_000;
const SALT_KEY = 'traffic-salt';
const SINCE_KEY = 'traffic-since';
const NC_COOKIE = 'tb_nc';
const GID_RE = /^[A-Za-z0-9_-]{8,40}$/;
const TOK_RE = /^[A-Za-z0-9_-]{16,64}$/;
type TrafficRoom = 'public' | 'custom' | 'cup' | 'scrim' | 'visit';

export function trafficSchema(sql: Sql, now = Date.now()) {
  const had = !!sql.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'traffic_seen'");
  sql.exec('CREATE TABLE IF NOT EXISTS traffic_seen (day INTEGER NOT NULL, who TEXT NOT NULL, kind TEXT NOT NULL, room TEXT NOT NULL, test INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, who, room))');
  sql.exec('CREATE INDEX IF NOT EXISTS traffic_seen_who ON traffic_seen(who, day)');
  sql.exec('CREATE TABLE IF NOT EXISTS traffic_marks (day INTEGER NOT NULL, who TEXT NOT NULL, kind TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (day, who, hash))');
  sql.exec('CREATE TABLE IF NOT EXISTS traffic_games (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, day INTEGER NOT NULL, room TEXT NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS traffic_games_day ON traffic_games(day)');
  sql.exec('CREATE TABLE IF NOT EXISTS traffic_plays (game INTEGER NOT NULL, who TEXT NOT NULL, test INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, who))');
  sql.exec('CREATE TABLE IF NOT EXISTS traffic_excluded (hash TEXT PRIMARY KEY, device TEXT NOT NULL, at INTEGER NOT NULL)');
  /* added later: who played, in the game's own row (one write a game instead of one per person) */
  try {
    sql.exec('ALTER TABLE traffic_games ADD COLUMN people TEXT');
  } catch {
    /* already there */
  }
  /* the same statement db.ts runs later; here so a fresh database has it before the first setting */
  sql.exec('CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL)');
  if (had) return;
  /* the first time: accounts from saved games (guests weren't tracked before) */
  sql.run(
    `INSERT OR IGNORE INTO traffic_games (id, at, day, room)
     SELECT id, ended, ended / ${DAY}, CASE WHEN private = 1 THEN 'custom' ELSE 'public' END FROM games`,
  );
  sql.run("INSERT OR IGNORE INTO traffic_plays (game, who, test) SELECT game_id, 'u:' || user_id, 0 FROM game_players");
  sql.run(
    `INSERT OR IGNORE INTO traffic_seen (day, who, kind, room, test)
     SELECT gp.ended / ${DAY}, 'u:' || gp.user_id, 'account', CASE WHEN g.private = 1 THEN 'custom' ELSE 'public' END, 0
     FROM game_players gp JOIN games g ON g.id = gp.game_id`,
  );
  sql.run('INSERT OR IGNORE INTO site_settings (key, value, updated) VALUES (?, ?, ?)', SINCE_KEY, String(now), now);
}

/* the salt, made once and kept in site_settings (OR IGNORE: two first calls can't end up with two salts) */
function saltOf(sql: Sql) {
  const get = () => sql.get<{ value: string }>('SELECT value FROM site_settings WHERE key = ?', SALT_KEY)?.value;
  const have = get();
  if (have) return have;
  sql.run('INSERT OR IGNORE INTO site_settings (key, value, updated) VALUES (?, ?, ?)', SALT_KEY, randomToken(32), Date.now());
  return get()!;
}

async function hash(salt: string, kind: string, value: string) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}|${kind}:${value}`)));
  return [...d.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* who someone is from what a join or visit carries: the account, else the browser id, else the IP (hashed) */
interface Sighting { userId: number | null; gid?: string; ip?: string; nc?: string; auto?: boolean }
interface Who { who: string; kind: 'account' | 'guest'; test: number; marks: [string, string][] }
async function identify(salt: string, s: Sighting): Promise<Who | null> {
  const marks: [string, string][] = [];
  if (s.ip) marks.push(['ip', await hash(salt, 'ip', s.ip)]);
  const gid = s.gid && GID_RE.test(s.gid) ? await hash(salt, 'gid', s.gid) : '';
  if (gid) marks.push(['gid', gid]);
  if (s.nc && TOK_RE.test(s.nc)) marks.push(['tok', await hash(salt, 'tok', s.nc)]);
  const ip = marks.find((m) => m[0] === 'ip')?.[1];
  const who = s.userId ? `u:${s.userId}` : gid ? `g:${gid}` : ip ? `i:${ip}` : '';
  return who ? { who, kind: s.userId ? 'account' : 'guest', test: s.auto ? 1 : 0, marks } : null;
}

/* An account's sighting is written only if, in the same synchronous turn as the write (no await between), the account
   still exists and no deletion is pending (privacy.ts requestDeletion): a deletion while a sighting waits on its hashes
   leaves no row behind. Account ids are never given out twice (ids.ts nextId).
   Guests are not accounts. */
function stillThere(sql: Sql, w: Who): boolean {
  if (w.kind !== 'account') return true;
  const u = sql.get<{ delete_at?: number }>('SELECT * FROM users WHERE id = ?', Number(w.who.slice(2)));
  return !!u && !((u.delete_at ?? 0) > 0);
}

function saveSeen(sql: Sql, day: number, w: Who, room: TrafficRoom) {
  /* once a day per person and kind of room: a read first, so later games that day write nothing (each game used to
     rewrite every player's row). A real sighting beats a test one the same day. */
  const had = sql.get<{ test: number }>('SELECT test FROM traffic_seen WHERE day = ? AND who = ? AND room = ?', day, w.who, room);
  if (!had) sql.run('INSERT OR IGNORE INTO traffic_seen (day, who, kind, room, test) VALUES (?, ?, ?, ?, ?)', day, w.who, w.kind, room, w.test);
  else if (had.test > w.test) sql.run('UPDATE traffic_seen SET test = ? WHERE day = ? AND who = ? AND room = ?', w.test, day, w.who, room);
  /* (already there: ignored, nothing written) */
  for (const [kind, h] of w.marks) sql.run('INSERT OR IGNORE INTO traffic_marks (day, who, kind, hash) VALUES (?, ?, ?, ?)', day, w.who, kind, h);
}

const roomKind = (g: Pick<RecordPayload, 'cup' | 'teamMatch' | 'isPrivate'>): TrafficRoom =>
  g.cup ? 'cup' : g.teamMatch ? 'scrim' : g.isPrivate ? 'custom' : 'public';

/* one recorded game (records.ts): its people on teams at the end, not bots or watchers. Games under 30 s don't count. */
export async function recordTraffic(db: Db, g: RecordPayload, now = Date.now()) {
  if (g.ticks < 30 * TICK_RATE) return;
  const people = g.players.filter((p) => p.team !== TEAM_SPEC && g.result.players.some((r) => r.id === p.id && !r.bot));
  if (!people.length) return;
  const sql = db.sql, day = Math.floor(now / DAY), room = roomKind(g);
  const salt = saltOf(sql);
  const found = await Promise.all(people.map((p) => identify(salt, { userId: p.userId, ...p.traffic })));
  const who = found.filter((w): w is Who => !!w);
  if (!who.length) return;
  const kitSeen = new Set<string>();
  const kit = await Promise.all(found.map((w, i) => {
    if (!w || kitSeen.has(w.who)) return null;
    kitSeen.add(w.who);
    return undefined;
  }));
  /* every write after the hashing, together (no await from here on) */
  /* who played, in the game's row: the same person twice keeps their real sighting. An account deleted (or waiting to
     be) since the game was sent is left out of every write, checked here with no await before the writes */
  const kept = who.filter((w) => stillThere(sql, w));
  const played = new Map<string, number>();
  for (const w of kept) played.set(w.who, Math.min(w.test, played.get(w.who) ?? 1));
  if (kept.length) sql.run('INSERT INTO traffic_games (at, day, room, people) VALUES (?, ?, ?, ?)', now, day, room, JSON.stringify([...played]));
  for (const w of kept) saveSeen(sql, day, w, room);
  for (const p of kit) {}
}

/* someone loaded the site */
async function recordVisit(db: Db, s: Sighting, now = Date.now()) {
  const day = Math.floor(now / DAY);
  const w = await identify(saltOf(db.sql), s);
  if (!w) return;
  const kit = undefined;
  if (stillThere(db.sql, w)) saveSeen(db.sql, day, w, 'visit');
  
}

/* One-time clean-up (World's deletion sweep, api.ts sweepDeletions): account rows of traffic_seen whose account no
   longer exists (written back by a sighting that was hashing while its account was deleted, before the check above),
   with that day's marks; in their games' people lists the account becomes one anonymous someone, as privacy.ts
   eraseScanStep does. A slice of accounts a call by the who index, from where the last one stopped; done once it reaches
   the end. Idempotent: a second run finds nothing. Logs the count removed, never an id. Rows removed. */
const ORPHANS_KEY = 'traffic-orphans-1';
export function trafficOrphanStep(sql: Sql, slice = 500): number {
  let at: string | undefined;
  try {
    at = sql.get<{ value: string }>('SELECT value FROM site_settings WHERE key = ?', ORPHANS_KEY)?.value;
  } catch {
    return 0; /* no settings table yet */
  }
  /* the value: 'done <total>', or where the last slice stopped and the total so far ('<who> <total>') */
  const [from, sofar] = (at ?? 'u: 0').split(' ');
  if (from === 'done') return 0;
  let whos: { who: string }[];
  try {
    whos = sql.all<{ who: string }>("SELECT DISTINCT who FROM traffic_seen WHERE who > ? AND who < 'u;' ORDER BY who LIMIT ?", from, slice);
  } catch {
    return 0; /* no traffic table yet */
  }
  let removed = 0;
  for (const { who } of whos) {
    const id = Number(who.slice(2));
    if (Number.isInteger(id) && id > 0 && sql.get('SELECT 1 FROM users WHERE id = ?', id)) continue;
    const days = sql.all<{ day: number }>('SELECT day FROM traffic_seen WHERE who = ?', who).map((r) => r.day);
    const quoted = JSON.stringify(who), anon = JSON.stringify(`x:${randomToken(9)}`);
    for (const day of days) {
      sql.run('DELETE FROM traffic_marks WHERE day = ? AND who = ?', day, who);
      sql.run('UPDATE traffic_games SET people = replace(people, ?, ?) WHERE day = ? AND instr(people, ?) > 0', quoted, anon, day, quoted);
    }
    removed += sql.run('DELETE FROM traffic_seen WHERE who = ?', who).changes;
  }
  const end = whos.length < slice, total = (Number(sofar) || 0) + removed;
  sql.run(
    'INSERT INTO site_settings (key, value, updated) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated = excluded.updated',
    ORPHANS_KEY, `${end ? 'done' : whos[whos.length - 1]!.who} ${total}`, Date.now(),
  );
  if (end) console.log(`traffic: clean-up done, ${total} rows of deleted accounts removed`);
  return removed;
}

/* ---------- excluded devices ---------- */

const cookieOf = (headers: Headers) => {
  for (const part of (headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === NC_COOKIE) {
      const t = v.join('=');
      return TOK_RE.test(t) ? t : '';
    }
  }
  return '';
};

interface TrafficCtx { db: Db; user: UserRow | null; isAdmin(u: UserRow): boolean; ip: string; secure: boolean }

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

export async function trafficRoute(ctx: TrafficCtx, req: Request, path: string, url: URL): Promise<Response | null> {
  const { db, user, ip } = ctx;
  const sql = db.sql;
  const body = async () => {
    try {
      const t = await req.text();
      return t.length > 2000 ? {} : (JSON.parse(t || '{}') as Record<string, unknown>);
    } catch {
      return {};
    }
  };
  if (path === '/api/hello' && req.method === 'POST') {
    const b = await body();
    /* a page load: the client sends it once a day; this stops a loop from filling the table */
    if (!(ip && limited(`hello:${networkOf(ip)}`, limit('traffic.hello.count'), limit('traffic.hello.ms')))) {
      await recordVisit(db, { userId: user?.id ?? null, gid: String(b.gid ?? ''), ip, nc: cookieOf(req.headers), auto: b.auto === true || b.auto === 1 });
    }
    return reply(200, { ok: true });
  }
  return null;
}
