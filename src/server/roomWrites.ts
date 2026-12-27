import type { Db, Sql } from './db';
import { levelForXp } from '../shared/protocol';
import { TEST_GAME_LINE } from '../shared/testGame';
import { isRoomId, ROOM_ID_MAX } from './roomLife';
import { parsePageBody } from './pageBody';

interface RoomPost {
  durable: boolean;
  /* the answer a room that may not write gets: the handler's own shape, so the room carries on (status 200) */
  quiet?: (body: unknown, db: Db, sql: Sql, room: string | null) => Record<string, unknown>;
}
const no = (quiet: NonNullable<RoomPost['quiet']>): RoomPost => ({ durable: true, quiet: (b, db, sql, room) => ({ ...quiet(b, db, sql, room), test: true }) });
const free: RoomPost = { durable: false };

export const ROOM_POSTS: ReadonlyMap<string, RoomPost> = new Map<string, RoomPost>([
  /* durable: a game's or a player's earnings */
  ['record', no((b, db, sql, room) => ({ results: trialResults(db, b) }))],
  ['golden', no(() => ({ result: null }))],
  ['thumb', no(() => ({ error: 'Thumbs are off in test games.' }))],
  ['clap', no(() => ({ result: { err: 'Claps are off in test games.' } }))],
  ['fun-use', no(() => ({ error: 'Items are off in test games.' }))],
  ['taunt-pay', no(() => ({ error: 'Paid taunts are off in test games.' }))],
  ['taunt-refund', no(() => ({ error: 'Paid taunts are off in test games.' }))],
  ['test-skip', no(() => ({ ok: true }))],
  ['scrim-noshow', no(() => ({ ok: true }))],
  ['run', no(() => ({ result: null }))],
  ['clear', no(() => ({ ok: false }))],
  ['endless', no(() => ({ result: null }))],
  ['challenge', no(() => ({ error: 'Test games are not saved.' }))],
  ['ranked-sub', no(() => ({ ok: false }))],
  ['replay', no(() => ({ ok: false, why: 'test' }))],
  /* not earnings: reads, seats, the rooms directory, ops lines, moderation */
  ['name-taken', free],
  ['party-maps', free],
  ['staff-action', free],
  ['mod-call', free],
  ['seat', free],
  ['wait-seat', free],
  ['guest-chat', free],
  ['auto-mute', free],
  ['report', free],
  ['reports', free],
  ['ops-room', free],
  ['ops-conn', free],
  ['ops-host', free],
  ['rotation', free],
  ['mapdefs', free],
  ['group-seat', free],
  ['scrim-seat', free],
]);
/* the two read families by pattern (a map by id, a custom game's setup by code) */
export const ROOM_READ_PATTERNS: readonly RegExp[] = [/^map\/[A-Za-z0-9_-]{1,80}$/, /^config\/[a-z0-9]{3,12}$/];

export function roomPostOf(path: string): RoomPost | null {
  return ROOM_POSTS.get(path) ?? (ROOM_READ_PATTERNS.some((r) => r.test(path)) ? free : null);
}

export function roomConfigsSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS room_configs (code TEXT PRIMARY KEY, def TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL)');
  /* a group playtest's editing session (cowork.ts), for rooms made for one */
  try {
    sql.exec('ALTER TABLE room_configs ADD COLUMN playtest TEXT');
  } catch {
    /* already there */
  }
  try {
    sql.exec('ALTER TABLE room_configs ADD COLUMN endless TEXT');
  } catch {
    /* already there */
  }
  /* Home's Hangout rooms (room.ts makeHangout) */
  try {
    sql.exec('ALTER TABLE room_configs ADD COLUMN hangout INTEGER');
  } catch {
    /* already there */
  }
  try {
    sql.exec('ALTER TABLE room_configs ADD COLUMN challenge TEXT');
  } catch {
    /* already there */
  }
  /* the day's cleanup by age (createRoom): without it each one walked every kept row, reading each map's JSON to get
     at the age behind it (19 ms typical, 190 ms cold at 500 rooms of 60 KB, on every custom game made) */
  sql.exec('CREATE INDEX IF NOT EXISTS room_configs_created ON room_configs(created)');
  /* where the host wants it: 'cloud', or NULL for the default, a Dedicated server when one has room (roomPlace.ts) */
  try {
    sql.exec('ALTER TABLE room_configs ADD COLUMN runs TEXT');
  } catch {
    /* already there */
  }
  /* a custom game's lock, the keyed hash of its password its room reports, and when it was last refreshed (roomLock.ts) */
  try {
    sql.exec('ALTER TABLE room_configs ADD COLUMN lock TEXT');
  } catch {
    /* already there */
  }
  try {
    sql.exec('ALTER TABLE room_configs ADD COLUMN lock_at INTEGER');
  } catch {
    /* already there */
  }
  try {
    sql.exec('ALTER TABLE room_configs ADD COLUMN trial TEXT');
  } catch {
    /* already there */
  }
}
const made = new WeakSet<Sql>();
function noWriteSchema(sql: Sql) {
  if (made.has(sql)) return;
  const had = !!sql.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'no_write_rooms'");
  const make = () => {
    sql.exec('CREATE TABLE IF NOT EXISTS no_write_rooms (code TEXT PRIMARY KEY, at INTEGER NOT NULL, why TEXT NOT NULL)');
    if (!had) noWriteBackfill(sql);
  };
  if (!had && sql.tx) sql.tx(make);
  else make();
  made.add(sql);
}
function noWriteBackfill(sql: Sql, now = Date.now()) {
  const has = (t: string) => !!sql.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", t);
  if (has('room_configs') && sql.all<{ name: string }>('PRAGMA table_info(room_configs)').some((c) => c.name === 'trial'))
    sql.run("INSERT OR IGNORE INTO no_write_rooms (code, at, why) SELECT code, COALESCE(created, ?), 'backfill: trial' FROM room_configs WHERE trial IS NOT NULL", now);
  if (has('test_rooms')) sql.run("INSERT OR IGNORE INTO no_write_rooms (code, at, why) SELECT code, COALESCE(at, ?), 'backfill: load test' FROM test_rooms", now);
}
export function noWriteMarked(sql: Sql, code: string): boolean {
  noWriteSchema(sql);
  return !!sql.get('SELECT 1 AS x FROM no_write_rooms WHERE code = ?', code);
}

export function roomMayWrite(sql: Sql, code: string | null | undefined, roomMark?: string | null): boolean {
  if (roomMark != null && roomMark !== '0') return false;
  if (!code) return false;
  if (noWriteMarked(sql, code)) return false;
  const row = sql.get<{ trial: string | null }>('SELECT trial FROM room_configs WHERE code = ?', code);
  return row?.trial == null || row.trial === '';
}

/* a test room's end screen: each signed-in player's level as it is, nothing earned, nothing saved (read only) */
function trialResults(db: Db, body: unknown): Record<number, { xp: number; xpParts: [string, number][]; xpTotal: number; levelBefore: number; levelAfter: number; newFlairs: string[]; credits: number; test: true }> {
  const out: ReturnType<typeof trialResults> = {};
  const players = (body as { players?: unknown } | null)?.players;
  if (!Array.isArray(players)) return out;
  for (const p of players.slice(0, 64) as { id?: unknown; userId?: unknown }[]) {
    if (!Number.isInteger(p?.id) || !Number.isInteger(p?.userId)) continue;
    const u = db.userById(p.userId as number);
    if (!u) continue;
    const level = levelForXp(u.xp);
    out[p.id as number] = { xp: 0, xpParts: [], xpTotal: u.xp, levelBefore: level, levelAfter: level, newFlairs: [], credits: 0, test: true };
  }
  return out;
}

interface PagePost extends RoomPost {
  /* 'page': the body is the page's JSON, read by gate and handler alike through pageBody.ts parsePageBody whatever the
     content type; 'file': the body is a replay file the gate never reads (its room comes from the query) */
  body: 'page' | 'file';
  names: (body: Record<string, unknown>, url: URL) => unknown[];
  /* what a test room's post gets: a refusal, or (feedback) the same post without its clip */
  quietPage: (body: Record<string, unknown>) => { refuse: Record<string, unknown> } | { body: Record<string, unknown> };
}
const refusePage = (): { refuse: Record<string, unknown> } => ({ refuse: { error: TEST_GAME_LINE, test: true } });
const fromGamePage = (page: unknown) => (typeof page === 'string' ? new RegExp(`^/g/([A-Za-z0-9_-]{1,${ROOM_ID_MAX}})(?:[/?#]|$)`).exec(page)?.[1] ?? null : null);
const PAGE_POSTS: ReadonlyMap<string, PagePost> = new Map<string, PagePost>([
  ['POST /api/clips', { durable: true, body: 'page', names: (b) => [b.room], quietPage: refusePage }],
  ['POST /api/home-clips', { durable: true, body: 'page', names: (b) => [b.room], quietPage: refusePage }],
  ['POST /api/shared-replays', { durable: true, body: 'file', names: (_b, url) => [url.searchParams.get('room')], quietPage: refusePage }],
  /* the report is kept (staff report bugs from test games); its clip is not */
  ['POST /api/feedback', { durable: true, body: 'page', names: (b) => [b.room, fromGamePage(b.page)], quietPage: (b) => ({ body: { ...b, clip: undefined, clipTest: true } }) }],
]);
/* null: go on to the handler. A Response: the answer. A Request: the handler gets this one instead. */
export async function pagePostGate(sql: Sql, req: Request, path: string): Promise<Response | Request | null> {
  const p = PAGE_POSTS.get(`${req.method} ${path}`);
  if (!p) return null;
  const url = new URL(req.url);
  const ans = (status: number, b: Record<string, unknown>) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  /* the same text and the same parse the handler reads, whatever the content type (a text/plain or form post is read
     as JSON by the handler too, so it is checked here the same) */
  const body: Record<string, unknown> = p.body === 'page' ? parsePageBody(await req.clone().text()) : {};
  const codes: string[] = [];
  for (const n of p.names(body, url)) {
    /* A value not shaped like a room id (roomLife.ts ROOM_ID_RE, the one rule for every id the server makes) names no
       room World marked: no_write_rooms and room_configs hold only ids the server made. So it is treated like null and
       the post goes on, never refused: a normal player never loses a clip to the shape check. (A page that sends a
       false value instead of its room is the recorded limit c, the same as one that sends null.) */
    if (!isRoomId(n)) continue;
    codes.push(n);
  }
  /* no room named: handled exactly as before the gate, and the store is not consulted (a store hiccup cannot cost it) */
  if (codes.length === 0) return null;
  let test: boolean;
  try {
    test = codes.some((c) => !roomMayWrite(sql, c, null));
  } catch (e) {
    console.error('pagePostGate', e);
    return ans(503, { error: 'Try again in a moment.', retry: true });
  }
  if (!test) return null;
  const q = p.quietPage(body);
  if ('refuse' in q) return ans(400, q.refuse);
  return new Request(req.url, { method: req.method, headers: req.headers, body: JSON.stringify(q.body) });
}
