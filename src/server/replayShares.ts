import { limit } from './limits';
import { ByteWriter, DecodeBudget, DECODE_MAX, RAW_MAX, RecReader, skipFrameBalls, TooBig, writeMsgRec, type DecodeCap } from '../shared/replayFrame';
import { parseMap } from '../shared/map';
import { noWriteMarked } from './roomWrites';
import { isRoomId } from './roomLife';
import { INIT_BYTES_MAX, msgWork, MSG_BYTES_MAX, playersOf } from '../shared/replayLimits';
import { mapBodyProblem } from '../shared/mapGate';
import { REPLAY_SHARING, SHARING_OFF_MSG, SHARE_ID_RE, SHARE_MAX_BYTES, SHARE_REPLAY_VERSION, SHARES_MAX, SHARES_MAX_PLUS, type SharedReplayInfo } from '../shared/replayShares';
import type { MapMode } from '../shared/map';
import { limited } from './auth';
import type { Db, Sql, UserRow } from './db';
import { notify } from './notify';
import { can, logStaff } from './staff';
import { isPlus } from './store';
import { blockedText } from './wordfilter';
import { networkOf } from '../shared/network';
import { hasLink, ipLink } from '../shared/chatRules';
import { PRIVATE_ROOM_ID, publicMsg } from '../shared/replayPrivacy';

/* the whole site's shared files, bytes; past it, sharing waits */
const SHARE_TOTAL_MAX = limit('replayShares.SHARE_TOTAL_MAX');
/* the longest match a replay can hold: an hour */
const TICKS_MAX = 60 * 60 * 60;
const MODES: readonly MapMode[] = ['ctf', 'nf', 'rally', 'egg'];

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function replaySharesSchema(sql: Sql) {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS replay_shares (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, user_id INTEGER, map_id TEXT NOT NULL, map_name TEXT NOT NULL, mode TEXT NOT NULL, gravity INTEGER NOT NULL DEFAULT 0, date INTEGER NOT NULL, ticks INTEGER NOT NULL, score TEXT NOT NULL, players TEXT NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL, views INTEGER NOT NULL DEFAULT 0)",
  );
  sql.exec('CREATE INDEX IF NOT EXISTS replay_shares_user ON replay_shares(user_id, created)');
  /* chat_free: the kept file has no players' chat (withoutChat) under rule CHAT_RULE; lower for files shared before,
     cleaned again when next fetched */
  if (!sql.all<{ name: string }>('PRAGMA table_info(replay_shares)').some((c) => c.name === 'chat_free')) sql.exec('ALTER TABLE replay_shares ADD COLUMN chat_free INTEGER NOT NULL DEFAULT 0');
  /* files moderators removed: never shared again */
  sql.exec('CREATE TABLE IF NOT EXISTS replay_share_blocks (hash TEXT PRIMARY KEY, at INTEGER NOT NULL)');
  blobStore.schema(sql);
}

/* ---------- the bytes (the one place to change for R2) ---------- */

/* Cloudflare's SQLite holds at most 2 MB in one value, so files are kept in 1 MB parts */
const PART = 1_000_000;

export const blobStore = {
  schema(sql: Sql) {
    /* the first version kept one row per file: those become part 0 */
    const cols = sql.all<{ name: string }>('PRAGMA table_info(replay_files)').map((c) => c.name);
    if (cols.length && !cols.includes('part')) sql.exec('ALTER TABLE replay_files RENAME TO replay_files_v1');
    sql.exec('CREATE TABLE IF NOT EXISTS replay_files (id TEXT NOT NULL, part INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY (id, part))');
    if (cols.length && !cols.includes('part')) {
      sql.exec('INSERT INTO replay_files (id, part, bytes) SELECT id, 0, bytes FROM replay_files_v1');
      sql.exec('DROP TABLE replay_files_v1');
    }
  },
  put(sql: Sql, id: string, bytes: Uint8Array) {
    sql.run('DELETE FROM replay_files WHERE id = ?', id);
    for (let i = 0, part = 0; i < bytes.length || part === 0; i += PART, part++)
      sql.run('INSERT INTO replay_files (id, part, bytes) VALUES (?, ?, ?)', id, part, bytes.subarray(i, i + PART));
  },
  /* node:sqlite gives Uint8Arrays, Durable Objects ArrayBuffers */
  get(sql: Sql, id: string): Uint8Array | null {
    const rows = sql.all<{ bytes: ArrayBuffer | Uint8Array }>('SELECT bytes FROM replay_files WHERE id = ? ORDER BY part', id);
    if (!rows.length) return null;
    const parts = rows.map((r) => (r.bytes instanceof Uint8Array ? r.bytes : new Uint8Array(r.bytes)));
    if (parts.length === 1) return parts[0];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  },
  delete(sql: Sql, id: string) {
    sql.run('DELETE FROM replay_files WHERE id = ?', id);
  },
};

/* account deleted: its shares go */
export function deleteSharesOf(sql: Sql, userId: number) {
  for (const r of sql.all<{ id: string }>('SELECT id FROM replay_shares WHERE user_id = ?', userId)) removeShare(sql, r.id);
}

function removeShare(sql: Sql, id: string) {
  blobStore.delete(sql, id);
  sql.run('DELETE FROM replay_shares WHERE id = ?', id);
}

/* ---------- checking a file ---------- */

export class ShareError extends Error {}

interface CheckedReplay {
  mapId: string;
  mapName: string;
  mode: MapMode;
  gravity: boolean;
  date: number;
  ticks: number;
  score: [number, number];
  players: { name: string; team: number; bot: boolean }[];
  /* ticks from the first frame to the last (what the file really holds, whatever the header says) */
  span: number;
  room: { test: boolean; codes: string[] };
}

const TEST_REPLAY_MSG = 'Replays of test rooms aren’t kept.';
function replayOfTestRoom(sql: Sql, c: Pick<CheckedReplay, 'room'>): boolean {
  return c.room.test || c.room.codes.some((code) => noWriteMarked(sql, code));
}
function roomFacts(room: unknown): CheckedReplay['room'] {
  const r = (room && typeof room === 'object' ? room : {}) as Record<string, unknown>;
  const test = (r.exp != null && r.exp !== '') || r.keysAhead === true || (r.tickRate != null && r.tickRate !== 60);
  const codes = [r.code, r.id].filter((x): x is string => isRoomId(x) && x !== PRIVATE_ROOM_ID);
  return { test, codes: [...new Set(codes)] };
}

const DAMAGED = 'That replay file is damaged.';
const TOO_BIG = 'That replay is too big to share.';
const dec = new TextDecoder();
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max) : '');
const int = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

async function gunzip(b: Uint8Array, max: number): Promise<Uint8Array> {
  const ds = new DecompressionStream('gzip');
  const w = ds.writable.getWriter();
  w.write(b as Uint8Array<ArrayBuffer>).catch(() => {});
  w.close().catch(() => {});
  const r = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    n += value.length;
    if (n > max) {
      r.cancel().catch(() => {});
      throw new ShareError('That replay is too big to share.');
    }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function walkRecords(raw: Uint8Array, v: number, cap: DecodeCap, seen: { room?: unknown } = {}) {
  const r = new RecReader(raw), flags = new Map<number, number>(), budget = new DecodeBudget(cap);
  let frames = 0, init = false, tick = 0, first = -1;
  try {
    while (!r.done) {
      const kind = r.u8();
      if (kind === 1) {
        if (!init) throw new Error('frame first');
        tick += r.varint();
        if (first < 0) first = tick;
        skipFrameBalls(r, v, flags, 64, budget);
        frames++;
      } else if (kind === 2) {
        r.varint();
        const len = r.varint();
        if (len > (init ? MSG_BYTES_MAX : INIT_BYTES_MAX)) throw new TooBig();
        const msg = JSON.parse(dec.decode(r.bytes(len)));
        if (!init && msg?.t !== 'shp') {
          if (!msg || msg.t !== 'init' || !msg.map || typeof msg.map !== 'object' || !Array.isArray(msg.players)) throw new Error('no init');
          if (mapBodyProblem(msg.map)) throw new Error('map');
          parseMap(msg.map);
          seen.room = msg.room;
          init = true;
        }
        budget.take(msgWork(msg));
      } else throw new Error(`record ${kind}`);
    }
  } catch (e) {
    if (e instanceof TooBig) throw new ShareError(TOO_BIG);
    if (frames < 2) throw new ShareError(DAMAGED);
  }
  if (frames < 2) throw new ShareError('That replay is empty.');
  return Math.max(0, tick - first);
}

/* Checks a .tbreplay file and returns the facts the list and the link preview show. Throws ShareError. `cap`: the most
   it may make a viewer decode (shared/replayFrame.ts: DECODE_MAX for shares, clipWork for clips). */
export async function checkReplay(file: Uint8Array, now = Date.now(), cap: DecodeCap = DECODE_MAX): Promise<CheckedReplay> {
  if (file.length > SHARE_MAX_BYTES) throw new ShareError('That replay is too big to share.');
  if (file.length < 10 || file[0] !== 0x54 || file[1] !== 0x42 || file[2] !== 0x52 || file[3] !== 0x50) throw new ShareError('That isn’t a TagBalls replay.');
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const version = v.getUint16(4, true);
  if (version < 1 || version > SHARE_REPLAY_VERSION) throw new ShareError('That replay’s version can’t be shared.');
  const len = v.getUint32(6, true);
  if (len > 20_000 || 10 + len > file.length) throw new ShareError(DAMAGED);
  let h: Record<string, unknown>;
  try {
    h = JSON.parse(dec.decode(file.subarray(10, 10 + len)));
  } catch {
    throw new ShareError(DAMAGED);
  }
  if (!h || typeof h !== 'object') throw new ShareError(DAMAGED);
  const mapId = str(h.mapId, 80), mapName = str(h.mapName, 60);
  const score = h.score as unknown[];
  const players = h.players as unknown[];
  if (
    !mapId || !mapName || !MODES.includes(h.mode as MapMode) || !int(h.date, Date.UTC(2026, 0, 1), now + 864e5) || !int(h.ticks, 1, TICKS_MAX) ||
    !Array.isArray(score) || score.length !== 2 || !score.every((s) => int(s, 0, 9999)) || !Array.isArray(players) || players.length > 64
  )
    throw new ShareError(DAMAGED);
  const people = players.map((p) => {
    const q = (p ?? {}) as Record<string, unknown>;
    const name = str(q.name, 40);
    if (!name || !int(q.team, 0, 3)) throw new ShareError(DAMAGED);
    return { name, team: q.team as number, bot: q.bot === true };
  });
  let raw: Uint8Array;
  try {
    raw = await gunzip(file.subarray(10 + len), Math.min(RAW_MAX, cap.raw));
  } catch (e) {
    throw e instanceof ShareError ? e : new ShareError(DAMAGED);
  }
  const seen: { room?: unknown } = {};
  const span = walkRecords(raw, version, cap, seen);
  return { room: roomFacts(seen.room), mapId, mapName, mode: h.mode as MapMode, gravity: h.gravity === true, date: h.date as number, ticks: h.ticks as number, score: [score[0] as number, score[1] as number], players: people, span };
}

async function gzip(raw: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([raw as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
}

const HOSTLIKE = /[a-z0-9-]\.[a-z]{2,}/i;
const forgedText = (t: unknown) => typeof t !== 'string' || blockedText(t) || hasLink(t) || ipLink(t) || HOSTLIKE.test(t);
const keptChat = (m: { id?: unknown; system?: unknown; bot?: unknown; whisper?: unknown; quick?: unknown; text?: unknown }, bots: Set<unknown>) =>
  ((m.system === true && m.quick === undefined) || (m.system !== true && m.bot === true && bots.has(m.id))) && !m.whisper && !forgedText(m.text);
const botsOf = (players: unknown) => new Set([...playersOf<{ id: number; bot?: unknown }>(players).values()].filter((p) => p.bot === true).map((p) => p.id));

async function withoutChat(file: Uint8Array, all = false): Promise<{ file: Uint8Array; dropped: number; scrubbed: number }> {
  if (file.length < 10) throw new ShareError(DAMAGED);
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const len = dv.getUint32(6, true), version = dv.getUint16(4, true);
  if (10 + len > file.length) throw new ShareError(DAMAGED);
  let raw: Uint8Array;
  try {
    raw = await gunzip(file.subarray(10 + len), RAW_MAX);
  } catch (e) {
    throw e instanceof ShareError ? e : new ShareError(DAMAGED);
  }
  const r = new RecReader(raw), flags = new Map<number, number>();
  /* (a range of `raw` kept as it is, or a message written again) */
  const keep: ([number, number] | Uint8Array)[] = [];
  let dropped = 0, scrubbed = 0, bots = new Set<unknown>(), seenInit = false;
  try {
    while (!r.done) {
      const start = r.o;
      const kind = r.u8();
      if (kind === 1) {
        r.varint();
        skipFrameBalls(r, version, flags);
      } else if (kind === 2) {
        const tick = r.varint();
        const text = dec.decode(r.bytes(r.varint()));
        let m: Record<string, unknown> | null = null;
        try {
          m = JSON.parse(text);
        } catch {
          /* not JSON: the viewer stops there, so it goes with the rest */
          throw new Error('message');
        }
        if (m && typeof m === 'object') {
          /* (the viewer reads the first init and each players message; a later init changes nothing there) */
          if ((m.t === 'init' && !seenInit) || m.t === 'players') bots = botsOf(m.players);
          if (m.t === 'init') seenInit = true;
          else if (m.t === 'chat' && (all || !keptChat(m, bots))) {
            dropped++;
            continue;
          }
          const p = publicMsg(m);
          if (p !== m) {
            const w = new ByteWriter();
            writeMsgRec(w, tick, JSON.stringify(p));
            keep.push(w.take());
            scrubbed++;
            continue;
          }
        }
      } else throw new Error(`record ${kind}`);
      keep.push([start, r.o]);
    }
  } catch {
    /* a cut-off tail: the viewer stops there too, so it goes */
    dropped++;
  }
  if (!dropped && !scrubbed) return { file, dropped, scrubbed };
  const pieces = keep.map((k) => (k instanceof Uint8Array ? k : raw.subarray(k[0], k[1])));
  const body = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pieces) {
    body.set(p, at);
    at += p.length;
  }
  const gz = await gzip(body);
  const out = new Uint8Array(10 + len + gz.length);
  out.set(file.subarray(0, 10 + len));
  out.set(gz, 10 + len);
  return { file: out, dropped, scrubbed };
}

const CHAT_RULE = 4;

/* 12 characters of base64url SHA-256, and the full hex for dedupe */
async function shareIdOf(file: Uint8Array) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', file as Uint8Array<ArrayBuffer>));
  let bin = '';
  for (const b of d) bin += String.fromCharCode(b);
  const hash = [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { id: btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').slice(0, 12), hash };
}

/* ---------- reading ---------- */

interface ShareRow {
  id: string; hash: string; user_id: number | null; map_id: string; map_name: string; mode: string; gravity: number; date: number; ticks: number;
  score: string; players: string; size: number; created: number; views: number; name: string | null; display_name: string | null; chat_free?: number;
}
const SELECT = 'SELECT s.*, u.name, u.display_name FROM replay_shares s LEFT JOIN users u ON u.id = s.user_id';

const info = (r: ShareRow): SharedReplayInfo => ({
  id: r.id, mapId: r.map_id, mapName: r.map_name, mode: r.mode as MapMode, gravity: !!r.gravity, date: r.date, ticks: r.ticks,
  score: JSON.parse(r.score), players: JSON.parse(r.players), size: r.size, created: r.created, views: r.views,
  by: r.name ? { name: r.name, displayName: r.display_name || null } : null,
});

const rowOf = (sql: Sql, id: string) => (SHARE_ID_RE.test(id) ? sql.get<ShareRow>(`${SELECT} WHERE s.id = ?`, id) ?? null : null);

export function getShare(sql: Sql, id: string): SharedReplayInfo | null {
  const r = rowOf(sql, id);
  return r ? info(r) : null;
}

const sharesMax = (u: UserRow) => (isPlus(u) ? SHARES_MAX_PLUS : SHARES_MAX);
const sharedBy = (sql: Sql, userId: number) => sql.get<{ n: number }>('SELECT COUNT(*) n FROM replay_shares WHERE user_id = ?', userId)?.n ?? 0;

/* ---------- writing ---------- */

/* Shares a file for this account. Same file again: the same link (whoever shared it first keeps it). */
async function shareReplay(sql: Sql, user: UserRow, file: Uint8Array, ip = '', now = Date.now()): Promise<{ id: string; mine: boolean; existed: boolean }> {
  if (file.length > SHARE_MAX_BYTES) throw new ShareError('That replay is too big to share.');
  const { id, hash } = await shareIdOf(file);
  const had = sql.get<{ id: string; hash: string; user_id: number | null }>('SELECT id, hash, user_id FROM replay_shares WHERE hash = ?', hash);
  if (had) return { id: had.id, mine: had.user_id === user.id, existed: true };
  if (sql.get('SELECT 1 FROM replay_share_blocks WHERE hash = ?', hash)) throw new ShareError('That replay was removed and can’t be shared.');
  if (sql.get('SELECT 1 FROM replay_shares WHERE id = ?', id)) throw new ShareError('That replay can’t be shared.');
  const max = sharesMax(user);
  if (sharedBy(sql, user.id) >= max) throw new ShareError(`You can share ${max} replays at a time. Unshare one first.`);
  if (limited(`rshare-gap:${user.id}`, limit('replayShares.rshare-gap.count'), limit('replayShares.rshare-gap.ms')) || limited(`rshare:${user.id}`, limit('replayShares.rshare.count'), limit('replayShares.rshare.ms')) || (ip && limited(`rshare-ip:${networkOf(ip)}`, limit('replayShares.rshare-ip.count'), limit('replayShares.rshare-ip.ms'))))
    throw new ShareError('Slow down a little.');
  const total = sql.get<{ n: number }>('SELECT COALESCE(SUM(size), 0) n FROM replay_shares')?.n ?? 0;
  if (total + file.length > SHARE_TOTAL_MAX) throw new ShareError('Sharing is full right now. Try again later.');
  const c = await checkReplay(file, now);
  if (replayOfTestRoom(sql, c)) throw new ShareError(TEST_REPLAY_MSG);
  /* its title (the map's name) and the players' names show on the public page: no slurs (wordfilter.ts) */
  if (blockedText(c.mapName) || c.players.some((p) => blockedText(p.name))) throw new ShareError('That replay has a name that can’t be shared.');
  /* the players' chat stays with the people who were there (withoutChat) */
  const kept = (await withoutChat(file)).file;
  blobStore.put(sql, id, kept);
  sql.run(
    'INSERT INTO replay_shares (id, hash, user_id, map_id, map_name, mode, gravity, date, ticks, score, players, size, created, chat_free) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, hash, user.id, c.mapId, c.mapName, c.mode, c.gravity ? 1 : 0, c.date, c.ticks, JSON.stringify(c.score), JSON.stringify(c.players), kept.length, now, CHAT_RULE,
  );
  return { id, mine: true, existed: false };
}

/* The sharer unshares, or a moderator removes it (logged, the sharer hears, and the file can't come back).
   Returns an error, or null. */
function unshare(sql: Sql, id: string, user: UserRow, reason = ''): string | null {
  const r = rowOf(sql, id);
  if (!r) return 'That replay isn’t shared.';
  if (r.user_id === user.id) {
    removeShare(sql, id);
    return null;
  }
  if (!can(sql, user, 'moderate')) return 'That replay isn’t yours.';
  removeShare(sql, id);
  sql.run('INSERT OR REPLACE INTO replay_share_blocks (hash, at) VALUES (?, ?)', r.hash, Date.now());
  const why = reason.replace(/\s+/g, ' ').trim().slice(0, 140);
  logStaff(sql, user, 'remove replay', { kind: 'user', ref: r.name ?? null, name: r.name ?? 'Deleted player', userId: r.user_id }, `${r.map_name} (${id})${why ? `: ${why}` : ''}`);
  if (r.user_id) notify(sql, r.user_id, 'notice', null, { text: `A moderator removed your shared replay of ${r.map_name}.` });
  return null;
}

/* ---------- routes ---------- */

/* REPLAY_SHARING, or turned on in this database (site_settings replay-sharing = on) */
export const sharingOn = (db: Db) => REPLAY_SHARING || db.setting('replay-sharing') === 'on';

interface ShareCtx {
  db: Db;
  user: UserRow | null;
  ip: string;
}

export async function replaySharesRoute(ctx: ShareCtx, req: Request, path: string): Promise<Response | null> {
  if (path !== '/api/shared-replays' && !path.startsWith('/api/shared-replays/')) return null;
  const { db, user, ip } = ctx;
  if (!sharingOn(db)) return json(503, { error: SHARING_OFF_MSG });
  const sql = db.sql;
  const method = req.method;

  if (path === '/api/shared-replays') {
    if (method !== 'POST') return json(405, { error: 'Not allowed.' });
    if (!user) return json(401, { error: 'Sign in to share.' });
    if (Number(req.headers.get('content-length') ?? 0) > SHARE_MAX_BYTES) return json(413, { error: 'That replay is too big to share.' });
    const file = new Uint8Array(await req.arrayBuffer());
    try {
      return json(200, await shareReplay(sql, user, file, ip));
    } catch (e) {
      if (e instanceof ShareError) return json(e.message.startsWith('Slow') ? 429 : 400, { error: e.message });
      throw e;
    }
  }

  if (path === '/api/shared-replays/mine' && method === 'GET') {
    if (!user) return json(401, { error: 'Sign in to share.' });
    const shares = sql.all<ShareRow>(`${SELECT} WHERE s.user_id = ? ORDER BY s.created DESC`, user.id).map(info);
    return json(200, { shares, max: sharesMax(user) });
  }

  const m = path.match(/^\/api\/shared-replays\/([^/]+)(\/file)?$/);
  if (!m) return json(404, { error: 'Not found.' });
  const id = m[1];

  if (m[2]) {
    if (method !== 'GET') return json(405, { error: 'Not allowed.' });
    const row = rowOf(sql, id);
    let bytes = row ? blobStore.get(sql, id) : null;
    if (!row || !bytes) return json(404, { error: 'This replay isn’t shared anymore.' });
    /* shared before chat was left out, or before the last rule (CHAT_RULE: the sharer's own end result and the room
       code since 3, the code as the room's id since 4): cleaned now, once, before it is sent (withoutChat); a file that won't clean isn't sent */
    if ((row.chat_free ?? 0) < CHAT_RULE) {
      try {
        const clean = await withoutChat(bytes);
        /* unshared while it was cleaned (the await lets a DELETE in): nothing is written back or sent */
        if (!rowOf(sql, id)) return json(404, { error: 'This replay isn’t shared anymore.' });
        if (clean.file !== bytes) blobStore.put(sql, id, clean.file);
        bytes = clean.file;
        sql.run('UPDATE replay_shares SET chat_free = ?, size = ? WHERE id = ?', CHAT_RULE, bytes.length, id);
      } catch {
        return json(404, { error: 'This replay can’t be opened.' });
      }
    }
    const own = !!user && row.user_id === user.id;
    if (!own && !limited(`rview:${networkOf(ip) || user?.id || ''}:${id}`, limit('replayShares.rview.count'), limit('replayShares.rview.ms'))) sql.run('UPDATE replay_shares SET views = views + 1 WHERE id = ?', id);
    return new Response(bytes as Uint8Array<ArrayBuffer>, { status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'content-length': String(bytes.length) } });
  }

  if (method === 'GET') {
    const row = rowOf(sql, id);
    if (!row) return json(404, { error: 'This replay isn’t shared anymore.' });
    const mine = !!user && row.user_id === user.id;
    return json(200, { replay: info(row), mine, canRemove: mine || can(sql, user, 'moderate') });
  }
  if (method === 'DELETE') {
    if (!user) return json(401, { error: 'Sign in first.' });
    const reason = new URL(req.url).searchParams.get('reason') ?? '';
    const err = unshare(sql, id, user, reason);
    return err ? json(err.includes('isn’t shared') ? 404 : 403, { error: err }) : json(200, { ok: true });
  }
  return json(405, { error: 'Not allowed.' });
}
