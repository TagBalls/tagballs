import { parseChatFile, type ChatFile, type KeptLine } from '../shared/replayChat';
import { keepUntil, keptUntil, type ReplayKind } from '../shared/replaysAllLive';
import type { Sql } from './db';

/* ---------- the bucket ---------- */
export interface ReplayStore {
  put(key: string, body: Uint8Array, type: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}
interface R2Like {
  put(key: string, body: Uint8Array, o?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  delete(key: string): Promise<unknown>;
}
export function r2ReplayStore(b: R2Like): ReplayStore {
  return {
    put: async (k, body, type) => void (await b.put(k, body, { httpMetadata: { contentType: type } })),
    get: async (k) => {
      const o = await b.get(k);
      return o ? new Uint8Array(await o.arrayBuffer()) : null;
    },
    delete: async (k) => void (await b.delete(k)),
  };
}
/* tests and the Node dev server */
export function memoryReplayStore(): ReplayStore & { data: Map<string, Uint8Array> } {
  const data = new Map<string, Uint8Array>();
  return {
    data,
    put: async (k, b) => void data.set(k, new Uint8Array(b)),
    get: async (k) => data.get(k) ?? null,
    delete: async (k) => void data.delete(k),
  };
}
const fileKey = (id: string) => `g/${id}.tbreplay`;
const chatKey = (id: string) => `g/${id}.chat.json`;

/* ---------- the index ---------- */
export function replaysAllSchema(sql: Sql) {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS game_replays (id TEXT PRIMARY KEY, link TEXT NOT NULL, game_id INTEGER, room TEXT NOT NULL, kind TEXT NOT NULL, private INTEGER NOT NULL, facts INTEGER NOT NULL DEFAULT 0, map_id TEXT NOT NULL DEFAULT \'\', map_name TEXT NOT NULL DEFAULT \'\', mode TEXT NOT NULL DEFAULT \'\', ticks INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, expires INTEGER NOT NULL, bytes INTEGER NOT NULL DEFAULT 0, chat_bytes INTEGER NOT NULL DEFAULT 0)',
  );
  sql.exec('CREATE INDEX IF NOT EXISTS game_replays_expires ON game_replays(expires)');
  sql.exec('CREATE INDEX IF NOT EXISTS game_replays_link ON game_replays(link)');
  sql.exec('CREATE INDEX IF NOT EXISTS game_replays_game ON game_replays(game_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS replay_people (replay_id TEXT NOT NULL, user_id INTEGER NOT NULL, team INTEGER NOT NULL, spoke INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (replay_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS replay_people_user ON replay_people(user_id, replay_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS replay_keeps (user_id INTEGER NOT NULL, replay_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, replay_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS replay_keeps_replay ON replay_keeps(replay_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS replay_scrub (replay_id TEXT NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (replay_id, user_id))');
  sql.exec('CREATE TABLE IF NOT EXISTS replay_totals (k TEXT PRIMARY KEY, bytes INTEGER NOT NULL)');
}

interface ReplayRow {
  id: string;
  link: string;
  game_id: number | null;
  room: string;
  kind: ReplayKind;
  private: number;
  facts: number;
  map_id: string;
  map_name: string;
  mode: string;
  ticks: number;
  created: number;
  expires: number;
  bytes: number;
  chat_bytes: number;
}

const bytesStored = (sql: Sql) => sql.get<{ bytes: number }>("SELECT bytes FROM replay_totals WHERE k = 'all'")?.bytes ?? 0;
/* the total moved by n bytes, never below 0 (one row read, one written) */
const moveBytes = (sql: Sql, n: number) => {
  if (!n) return;
  const cur = bytesStored(sql);
  sql.run("INSERT INTO replay_totals (k, bytes) VALUES ('all', ?) ON CONFLICT(k) DO UPDATE SET bytes = excluded.bytes", Math.max(0, cur + n));
};

/* The room's frames file for a game (World __internal/replay?room=&key=): kept without any players' chat line
   (replayShares.ts withoutChat: the chat lives in the chat file, filtered per viewer). */
export async function storeFrames(sql: Sql, store: ReplayStore | null, file: Uint8Array, o: { room: string; key: string; now?: number }): Promise<{ ok: boolean; id?: string; why?: string }> {
  return { ok: false, why: 'off' };
}

/* ---------- expiry, kept games, deleted accounts ---------- */
const SWEEP_MAX = 20;
const dropRows = (sql: Sql, id: string) => {
  for (const t of ['replay_people', 'replay_keeps', 'replay_scrub']) sql.run(`DELETE FROM ${t} WHERE replay_id = ?`, id);
  sql.run('DELETE FROM game_replays WHERE id = ?', id);
};
/* Expired replays: their objects deleted, then their rows (a delete that fails stops the sweep; the row stays, and
   its bytes stay counted, so the bill's limit is never under the truth). */
export async function sweepReplays(sql: Sql, store: ReplayStore | null, now = Date.now(), max = SWEEP_MAX): Promise<number> {
  if (!store) return 0;
  const rows = sql.all<{ id: string; bytes: number; chat_bytes: number }>('SELECT id, bytes, chat_bytes FROM game_replays WHERE expires <= ? ORDER BY expires LIMIT ?', now, max);
  let n = 0;
  for (const r of rows) {
    try {
      if (r.bytes) await store.delete(fileKey(r.id));
      if (r.chat_bytes) await store.delete(chatKey(r.id));
    } catch (e) {
      console.error('replay sweep', e);
      break;
    }
    dropRows(sql, r.id);
    moveBytes(sql, -(r.bytes + r.chat_bytes));
    n++;
  }
  return n;
}

/* the expiry a replay has from its kind and its keepers */
function expiryOf(sql: Sql, r: Pick<ReplayRow, 'id' | 'kind' | 'created'>): number {
  const k = sql.get<{ at: number | null }>('SELECT MAX(at) AS at FROM replay_keeps WHERE replay_id = ?', r.id)?.at;
  return Math.max(keepUntil(r.kind, r.created), k ? keptUntil(k) : 0);
}

/* An account is being deleted (privacy.ts eraseRest): its rows go now; the chat files it spoke in are queued to have
   its lines removed (flushReplayScrub, within minutes); games only it kept go back to their kind's expiry. Every view
   leaves its lines out from now on anyway (the account is gone). */
export function eraseReplaysOf(sql: Sql, userId: number, now = Date.now()) {
  try {
    sql.run('INSERT OR IGNORE INTO replay_scrub (replay_id, user_id, at) SELECT replay_id, user_id, ? FROM replay_people WHERE user_id = ? AND spoke = 1', now, userId);
    sql.run('DELETE FROM replay_people WHERE user_id = ?', userId);
    const kept = sql.all<{ replay_id: string }>('SELECT replay_id FROM replay_keeps WHERE user_id = ?', userId);
    sql.run('DELETE FROM replay_keeps WHERE user_id = ?', userId);
    for (const k of kept) {
      const r = sql.get<ReplayRow>('SELECT * FROM game_replays WHERE id = ?', k.replay_id);
      if (r) sql.run('UPDATE game_replays SET expires = ? WHERE id = ?', expiryOf(sql, r), r.id);
    }
  } catch {
    /* no tables yet (never on) */
  }
}

/* Deleted accounts' lines taken out of the chat files (World's alarm). A file left with no lines is deleted. */
export async function flushReplayScrub(sql: Sql, store: ReplayStore | null, max = 10): Promise<number> {
  if (!store) return 0;
  let rows: { replay_id: string; user_id: number }[];
  try {
    rows = sql.all('SELECT replay_id, user_id FROM replay_scrub ORDER BY at LIMIT ?', max);
  } catch {
    return 0;
  }
  let n = 0;
  for (const s of rows) {
    const r = sql.get<ReplayRow>('SELECT * FROM game_replays WHERE id = ?', s.replay_id);
    if (r && r.chat_bytes > 0) {
      try {
        const raw = await store.get(chatKey(r.id));
        const f = raw ? parseChatFile(new TextDecoder().decode(raw)) : null;
        if (f) {
          const lines = f.lines.filter((l) => l.u !== s.user_id).map((l) => (l.to ? { ...l, to: l.to.filter((t) => t !== s.user_id) } : l));
          if (lines.length) {
            const body = new TextEncoder().encode(JSON.stringify({ v: 1, lines } satisfies ChatFile));
            await store.put(chatKey(r.id), body, 'application/json');
            moveBytes(sql, body.length - r.chat_bytes);
            sql.run('UPDATE game_replays SET chat_bytes = ? WHERE id = ?', body.length, r.id);
          } else {
            await store.delete(chatKey(r.id));
            moveBytes(sql, -r.chat_bytes);
            sql.run('UPDATE game_replays SET chat_bytes = 0 WHERE id = ?', r.id);
          }
        } else if (!raw) sql.run('UPDATE game_replays SET chat_bytes = 0 WHERE id = ?', r.id);
      } catch (e) {
        console.error('replay scrub', e);
        break;
      }
    }
    sql.run('DELETE FROM replay_scrub WHERE replay_id = ? AND user_id = ?', s.replay_id, s.user_id);
    n++;
  }
  return n;
}

async function readChat(store: ReplayStore, r: ReplayRow): Promise<KeptLine[]> {
  if (!r.chat_bytes) return [];
  const raw = await store.get(chatKey(r.id));
  return raw ? parseChatFile(new TextDecoder().decode(raw))?.lines ?? [] : [];
}

/* The privacy export: the account's own lines in replays still kept. */
export async function replayChatExport(sql: Sql, store: ReplayStore | null, userId: number, now = Date.now(), max = 200) {
  if (!store) return [];
  let rows: ReplayRow[];
  try {
    rows = sql.all<ReplayRow>('SELECT r.* FROM replay_people p JOIN game_replays r ON r.id = p.replay_id WHERE p.user_id = ? AND p.spoke = 1 AND r.chat_bytes > 0 AND r.expires > ? ORDER BY r.created DESC LIMIT ?', userId, now, max);
  } catch {
    return [];
  }
  const out: { replay: string; when: number; map: string; lines: { tick: number; scope: string; text: string }[] }[] = [];
  for (const r of rows) {
    const mine = (await readChat(store, r).catch(() => [])).filter((l) => l.u === userId);
    if (mine.length) out.push({ replay: r.id, when: r.created, map: r.map_name, lines: mine.map((l) => ({ tick: l.k, scope: ['all', 'team', 'spectators'][l.s], text: l.x })) });
  }
  return out;
}

const facts = (r: ReplayRow) => ({ id: r.id, gameId: r.game_id, mapId: r.map_id, mapName: r.map_name, mode: r.mode, ticks: r.ticks, created: r.created, expires: r.expires, kind: r.kind, private: !!r.private, file: r.bytes > 0, chat: false });

