/* Global chat's storage and rules (Home and Games), kept apart from World: on Cloudflare in its own Durable Object
   (Chat, chatDO.ts) with its own SQLite, on Node in the main database. World (chat.ts) still checks who may post
   (signed in, not muted, link age, per-account rate) and handles reports and deletes; this keeps the lines and the
   rules that need them (the same line again, repeats collapsing into a count).

   Each line keeps the poster's name, flair, degree and Plus as they were when posted, so reading the list needs no
   accounts table: the same list answers everyone, and the Worker can serve it from its cache (blocked players are
   left out by each viewer's browser, and by World for older pages). */
import type { Sql } from './db';
import { nextId } from './ids';
import { CHAT_KEEP, type ChatMessage } from '../shared/social';

/* who posted, as shown */
export interface ChatAuthor {
  uid: number;
  user: string;
  name: string;
  flair: string | null;
  level: number;
  plus: boolean;
  reserved: boolean;
}

export interface ChatLine extends ChatAuthor {
  id: number;
  text: string;
  at: number;
  repeat: number;
}

interface ChatList {
  rev: string;
  lines: ChatLine[];
}

/* the same for everyone: no account ids, no "mine" */
export interface PublicChat {
  rev: string;
  messages: ChatMessage[];
}

/* no lines: global chat off (shared/globalChatLive.ts), or an account under 13 (chat.ts noChatFor). Its rev never
   matches a real list's. */
export const NO_CHAT: PublicChat = Object.freeze({ rev: 'none', messages: [] as ChatMessage[] });

export const publicMessage = (l: ChatLine): ChatMessage => {
  const m: ChatMessage = { id: l.id, at: l.at, text: l.text, user: l.user, name: l.name, flair: l.flair, level: l.level };
  if (l.repeat > 1) m.repeat = l.repeat;
  if (l.plus) m.plus = true;
  if (l.reserved) m.reserved = true;
  return m;
};

type Row = { id: number; uid: number; user: string; name: string; flair: string | null; level: number; plus: number; reserved: number; body: string; at: number; repeat: number };
const toLine = (r: Row): ChatLine => ({ id: r.id, uid: r.uid, user: r.user, name: r.name, flair: r.flair, level: r.level, plus: !!r.plus, reserved: !!r.reserved, text: r.body, at: r.at, repeat: r.repeat });
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export class ChatCore {
  /* bumps on every change; starts from the clock so a restart never repeats an old value */
  private rev = Date.now();
  private lines: ChatLine[] | null = null;

  constructor(private sql: Sql) {
    sql.exec(
      'CREATE TABLE IF NOT EXISTS chat_lines (id INTEGER PRIMARY KEY, uid INTEGER NOT NULL, user TEXT NOT NULL, name TEXT NOT NULL, flair TEXT, level INTEGER NOT NULL DEFAULT 0, plus INTEGER NOT NULL DEFAULT 0, reserved INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL, at INTEGER NOT NULL, repeat INTEGER NOT NULL DEFAULT 1)',
    );
  }

  private changed() {
    this.rev++;
    this.lines = null;
  }

  /* the last CHAT_KEEP lines, oldest first */
  list(): ChatList {
    this.lines ??= this.sql.all<Row>(`SELECT * FROM chat_lines ORDER BY id DESC LIMIT ${CHAT_KEEP}`).reverse().map(toLine);
    return { rev: String(this.rev), lines: this.lines };
  }

  publicList(): PublicChat {
    const l = this.list();
    return { rev: l.rev, messages: l.lines.map(publicMessage) };
  }

  post(a: ChatAuthor, text: string, now = Date.now()): { error: string } | { line: ChatLine } {
    const lines = this.list().lines;
    const last = lines[lines.length - 1];
    let id: number;
    if (last && last.uid === a.uid && same(last.text, text)) {
      this.sql.run('UPDATE chat_lines SET repeat = repeat + 1, at = ? WHERE id = ?', now, last.id);
      id = last.id;
    } else {
      id = this.sql.run('INSERT INTO chat_lines (id, uid, user, name, flair, level, plus, reserved, body, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', nextId(this.sql, 'chat_lines'), a.uid, a.user, a.name, a.flair, a.level, a.plus ? 1 : 0, a.reserved ? 1 : 0, text, now).lastId;
      this.sql.run('DELETE FROM chat_lines WHERE id <= ?', id - CHAT_KEEP);
    }
    this.changed();
    return { line: this.get(id)! };
  }

  get(id: number): ChatLine | null {
    const r = this.sql.get<Row>('SELECT * FROM chat_lines WHERE id = ?', id);
    return r ? toLine(r) : null;
  }

  remove(id: number): ChatLine | null {
    const l = this.get(id);
    if (!l) return null;
    this.sql.run('DELETE FROM chat_lines WHERE id = ?', id);
    this.changed();
    return l;
  }

  /* an account deleted: its lines go */
  purge(uid: number): number {
    const n = this.sql.run('DELETE FROM chat_lines WHERE uid = ?', uid).changes;
    if (n) this.changed();
    return n;
  }

  live(ids: number[]): number[] {
    const have = new Set(this.list().lines.map((l) => l.id));
    const out = ids.filter((id) => have.has(id));
    /* older than the kept list: look them up */
    for (const id of ids) if (!have.has(id) && this.get(id)) out.push(id);
    return out;
  }

  /* moving here from World's table (global_chat), once: only into an empty list, keeping ids */
  importLines(lines: ChatLine[]): number {
    if (this.sql.get<{ n: number }>('SELECT COUNT(*) n FROM chat_lines')?.n) return 0;
    for (const l of lines.slice(-CHAT_KEEP))
      this.sql.run('INSERT OR IGNORE INTO chat_lines (id, uid, user, name, flair, level, plus, reserved, body, at, repeat) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', l.id, l.uid, l.user, l.name, l.flair, l.level, l.plus ? 1 : 0, l.reserved ? 1 : 0, l.text, l.at, l.repeat);
    this.changed();
    return Math.min(lines.length, CHAT_KEEP);
  }
}

/* What World's chat route needs from wherever the lines live (the Chat object, or a ChatCore on Node). */
export interface ChatStore {
  list(): Promise<ChatList>;
  post(a: ChatAuthor, text: string, now: number): Promise<{ error: string } | { line: ChatLine }>;
  get(id: number): Promise<ChatLine | null>;
  remove(id: number): Promise<ChatLine | null>;
  purge(uid: number): Promise<void>;
  live(ids: number[]): Promise<number[]>;
}

/* Node: the lines in the main database */
export function localChatStore(core: ChatCore): ChatStore {
  return {
    list: async () => core.list(),
    post: async (a, text, now) => core.post(a, text, now),
    get: async (id) => core.get(id),
    remove: async (id) => core.remove(id),
    purge: async (uid) => void core.purge(uid),
    live: async (ids) => core.live(ids),
  };
}

/* The Chat Durable Object's HTTP face (chatDO.ts), shared by the object and World's client for it. */
export async function chatCall(core: ChatCore, req: Request): Promise<Response> {
  const url = new URL(req.url);
  const p = url.pathname;
  const body = req.method === 'POST' ? ((await req.json().catch(() => ({}))) as Record<string, unknown>) : {};
  const ok = (v: unknown) => Response.json(v);
  if (p === '/public') return ok(core.publicList());
  if (p === '/list') return ok(core.list());
  if (p === '/get') return ok({ line: core.get(Number(url.searchParams.get('id'))) });
  if (p === '/post' && req.method === 'POST') {
    const a = body.author as ChatAuthor | undefined;
    if (!a || !Number.isInteger(a.uid) || typeof a.user !== 'string' || typeof body.text !== 'string') return Response.json({ error: 'bad post' }, { status: 400 });
    return ok(core.post(a, body.text, Number(body.now) || Date.now()));
  }
  if (p === '/remove' && req.method === 'POST') return ok({ line: core.remove(Number(body.id)) });
  if (p === '/purge' && req.method === 'POST') return ok({ n: core.purge(Number(body.uid)) });
  if (p === '/live' && req.method === 'POST') return ok({ ids: core.live(Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isInteger).slice(0, 500) : []) });
  if (p === '/import' && req.method === 'POST') return ok({ n: core.importLines(Array.isArray(body.lines) ? (body.lines as ChatLine[]) : []) });
  return Response.json({ error: 'not found' }, { status: 404 });
}

/* World's side: the Chat object over fetch */
export function remoteChatStore(stub: () => { fetch(url: string, init?: RequestInit): Promise<Response> }): ChatStore {
  const get = async <T>(path: string): Promise<T> => {
    const r = await stub().fetch(`https://chat${path}`);
    if (!r.ok) throw new Error(`chat answered ${r.status}`);
    return r.json() as Promise<T>;
  };
  const post = async <T>(path: string, b: unknown): Promise<T> => {
    const r = await stub().fetch(`https://chat${path}`, { method: 'POST', body: JSON.stringify(b) });
    if (!r.ok) throw new Error(`chat answered ${r.status}`);
    return r.json() as Promise<T>;
  };
  return {
    list: () => get<ChatList>('/list'),
    post: (author, text, now) => post('/post', { author, text, now }),
    get: async (id) => (await get<{ line: ChatLine | null }>(`/get?id=${id}`)).line,
    remove: async (id) => (await post<{ line: ChatLine | null }>('/remove', { id })).line,
    purge: async (uid) => void (await post('/purge', { uid })),
    live: async (ids) => (await post<{ ids: number[] }>('/live', { ids })).ids,
  };
}
