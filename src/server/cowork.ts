import { patchOk } from '../shared/mapPatch';
import { isCid, OpLog } from '../shared/mapOps';
import { validateMap, type MapDef } from '../shared/map';
import { withArt } from '../shared/mapArt';
import type { Conn } from './conn';
import { KID_MSG } from '../shared/age';

/* (viewers count too: a playtest group watches and plays) */
const EDIT_MAX_MEMBERS = 16;
/* one map's JSON can be large (a 1000 by 1000 map is about 1 MB) */
export const EDIT_MAX_MESSAGE = 4_000_000;
const COLORS = ['#ff6b6b', '#4dabf7', '#ffd43b', '#69db7c', '#da77f2', '#ff922b', '#3bc9db', '#f783ac'];

export type EditRole = 'owner' | 'editor' | 'viewer';
export const REVOKED_MSG = 'The owner removed you from this map.';
export const DOC_GONE_MSG = 'This map was deleted or moved to the trash.';
const BAD_KEY_MSG = 'This invite link no longer works. Ask for a new one.';
const REMOVED_MSG = 'The map’s owner removed you from this session.';

export const isEditCode = (c: string | null | undefined): c is string => !!c && /^[a-z0-9]{6,16}$/.test(c);
export const isEditDoc = (c: string | null | undefined): c is string => !!c && /^d-[a-z0-9]{6,16}$/.test(c);

/* A code session's invite keys (the starter makes them; editor/collab.ts): the link's key says your role */
export interface EditKeys { owner: string; edit: string; view: string }
const isEditKey = (k: unknown): k is string => typeof k === 'string' && /^[a-z0-9]{8,16}$/.test(k);
export const editKeysOk = (k: unknown): k is EditKeys => {
  const o = k as EditKeys;
  return !!o && typeof o === 'object' && isEditKey(o.owner) && isEditKey(o.edit) && isEditKey(o.view) && new Set([o.owner, o.edit, o.view]).size === 3;
};
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

/* A group playtest: the private room made for the session (its code), whether everyone is in it, who started it,
   and the op number of the draft last put in it */
interface Playtest { code: string; in: boolean; by: string; seq: number }
/* the session's draft as a playtest map: the problems that stop it, or the map with a fresh id (the room switches
   maps by id, so every push is a new one) */
function playtestMap(def: MapDef): MapDef | string {
  const errs = validateMap(def);
  if (errs.length) return errs[0];
  return withArt(def, { ...def, id: `test-${newKey().slice(0, 6)}` });
}
export type PushMap = (code: string, def: MapDef, o: { session: string; keep: boolean; by: string; cohosts: string[]; live?: boolean }) => Promise<boolean>;

type Sel = [number, number, number, number];
/* kid: an account under 13 (privacy.ts isKid, set by the server from the account at the join, never by the page): quick
   chat only, so it sends no typed line and is sent none (the room's rule, server-rs chat.rs; kid-text-2-test) */
interface Member { id: number; name: string; userId: number | null; color: string; role: EditRole; cid: string; x?: number; y?: number; sel?: Sel | null; conn: Conn; joined: boolean; said?: number[]; via?: 'view' | 'edit'; kid: boolean }
/* the session's chat (kept in memory while it runs; only for the people there when it was said) */
interface EditChatLine { id: number; from: number; name: string; color: string; text: string; at: number }
const EDIT_CHAT_MAX = 200;
const CHAT_KEEP = 60;
/* an account away this long comes back as someone new (no earlier lines); within it, it gets back what it saw */
const CHAT_HOLD_MS = 60_000;
type Msg = { t?: string; text?: unknown; map?: unknown; p?: unknown; x?: unknown; y?: unknown; sel?: unknown; code?: unknown; cid?: unknown; seq?: unknown; epoch?: unknown; n?: unknown; base?: unknown; key?: unknown; keys?: unknown; id?: unknown; role?: unknown; in?: unknown; keep?: unknown; live?: unknown };

/* Is this a map we can start from: rows of text, not absurdly big? */
function mapOk(m: unknown): m is MapDef {
  const d = m as MapDef;
  return !!d && typeof d === 'object' && Array.isArray(d.tiles) && d.tiles.length > 0 && d.tiles.length <= 1000 && d.tiles.every((r) => typeof r === 'string' && r.length <= 1000);
}
const selOk = (s: unknown): s is Sel => Array.isArray(s) && s.length === 4 && s.every((n) => Number.isInteger(n) && Math.abs(n) <= 2000);

/* a refused save is said again this often while saves keep being refused */
const NOT_SAVED_MS = 30_000;

export class EditSession {
  log: OpLog | null = null;
  /* a new one per session object: a client that saw another one (a restart) gets the whole map */
  readonly epoch = Math.random().toString(36).slice(2, 10);
  private members = new Map<Conn, Member>();
  private nextId = 1;
  private chat: EditChatLine[] = [];
  private chatId = 0;
  /* accounts by id: the last chat line before they first came in, and when their last tab left (0: here) */
  private heard = new Map<number, { from: number; gone: number }>();
  /* called after edits (throttled by the caller if it saves somewhere slow) */
  onChange: ((def: MapDef) => void) | null = null;
  /* the last person left */
  onEmpty: (() => void) | null = null;
  /* accounts whose edits landed since the last save (server/coEditors.ts credits editors who changed the map) */
  private edited = new Set<number>();
  takeEdited() {
    const out = [...this.edited];
    this.edited.clear();
    return out;
  }
  /* who edited since the last save that went through (names, guests too), for a refused save's copy (mapRoom.ts) */
  private editedBy = new Set<string>();
  /* the session and who made its edits, sent with each doc save (mapShares.ts EditFrom) */
  saveFrom() {
    return { session: this.epoch, by: [...this.editedBy].slice(0, 6) };
  }
  /* the session's own name: its invite code or shared draft id (a playtest room is made for it) */
  id = '';
  /* a code session's invite keys (null: an older session, where everyone edits); onKeys keeps them */
  keys: EditKeys | null = null;
  onKeys: ((k: EditKeys) => void) | null = null;
  /* the group playtest, and how to put a draft into its room (the server this runs on: index.ts, worker.ts) */
  pt: Playtest | null = null;
  onPush: PushMap | null = null;
  private ptBusy = false;
  /* a live edit push that came while one was going: sent again after it, so the game ends with the latest */
  private ptAgain: Member | null = null;
  private roleOf = new Map<string, EditRole>();
  private seen = new Map<string, EditRole>();
  private out = new Set<string>();

  /* doc: the shared draft's id, or null for a code session */
  constructor(saved?: MapDef | null, readonly doc: string | null = null) {
    if (saved && mapOk(saved)) this.log = new OpLog(saved);
  }

  get def() {
    return this.log?.def ?? null;
  }
  get v() {
    return this.log?.seq ?? 0;
  }
  get size() {
    return this.members.size;
  }

  private list() {
    return [...this.members.values()].filter((m) => m.joined).map(({ id, name, color, x, y, sel, userId, role }) => ({ id, name, color, x, y, sel, userId, role }));
  }
  private send(m: Member, msg: unknown) {
    if (m.conn.isOpen()) m.conn.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  private all(msg: unknown, except?: Member) {
    const s = JSON.stringify(msg);
    for (const m of this.members.values()) if (m.joined && m !== except) this.send(m, s);
  }

  /* A new socket. `who` is the signed-in player (with their role in a doc session), or null for a guest. via: a doc
     session's draft link they came in by (shared/draftLinks.ts; a guest's name is empty). kid: the account is under 13
     (from the account on the server: mapShares.ts editOpen, api.ts userLite) */
  join(conn: Conn, who: { name: string; userId: number | null; role?: EditRole; via?: 'view' | 'edit'; kid?: boolean } | null) {
    if (this.members.size >= EDIT_MAX_MEMBERS) {
      conn.send(JSON.stringify({ t: 'error', msg: `This map already has ${EDIT_MAX_MEMBERS} people editing it.` }));
      conn.close();
      return null;
    }
    const taken = new Set([...this.members.values()].map((m) => m.color));
    const id = this.nextId++;
    const m: Member = {
      id,
      name: who?.name || `Guest ${id}`,
      userId: who?.userId ?? null,
      color: COLORS.find((c) => !taken.has(c)) ?? COLORS[id % COLORS.length],
      role: this.doc ? (who?.role ?? 'viewer') : 'editor',
      cid: `m${id}${this.epoch}`,
      conn,
      joined: false,
      kid: who?.kid === true && who.userId !== null,
      ...(who?.via ? { via: who.via } : {}),
    };
    this.members.set(conn, m);
    /* a burst limit, so one socket can't flood the others */
    let budget = 120, last = Date.now();
    return {
      onMessage: (raw: string | ArrayBuffer | Uint8Array) => {
        if (typeof raw !== 'string' || raw.length > EDIT_MAX_MESSAGE) return;
        const now = Date.now();
        budget = Math.min(120, budget + ((now - last) / 1000) * 60);
        last = now;
        if (budget < 1) return;
        budget--;
        let msg: Msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          return;
        }
        this.handle(m, msg);
      },
      onClose: () => this.leave(conn),
    };
  }

  private codeRole(m: Member, key: unknown): EditRole | null {
    const ids = [`c:${m.cid}`, ...(m.userId !== null ? [`u:${m.userId}`] : [])];
    if (ids.some((k) => this.out.has(k))) return null;
    const byKey: EditRole | null = !this.keys ? 'editor' : key === this.keys.owner ? 'owner' : key === this.keys.edit ? 'editor' : key === this.keys.view ? 'viewer' : null;
    if (byKey === 'owner') return 'owner';
    return (m.userId !== null ? this.roleOf.get(`u:${m.userId}`) : undefined) ?? this.roleOf.get(`c:${m.cid}`) ?? this.seen.get(m.cid) ?? byKey;
  }
  private kick(m: Member, msg: string) {
    this.send(m, { t: 'error', msg });
    this.members.delete(m.conn);
    this.forget(m);
    m.conn.close();
    if (!this.members.size) this.onEmpty?.();
  }
  /* put out: let back in later, they come in as someone new (no chat from before) */
  private forget(m: Member) {
    if (m.userId !== null) this.heard.delete(m.userId);
  }

  private handle(m: Member, msg: Msg) {
    if (msg.t === 'hello') {
      if (!this.log) {
        if (this.doc || !mapOk(msg.map)) {
          this.send(m, { t: 'error', msg: 'This editing session has ended. Ask for a new invite.' });
          return m.conn.close();
        }
        this.log = new OpLog(msg.map);
        this.onChange?.(this.log.def);
        /* whoever starts it brings the keys (a restart keeps the old ones: worker.ts stores them) */
        if (!this.keys && editKeysOk(msg.keys) && msg.key === msg.keys.owner) {
          this.keys = { owner: msg.keys.owner, edit: msg.keys.edit, view: msg.keys.view };
          this.onKeys?.(this.keys);
        }
      }
      if (isCid(msg.cid)) m.cid = msg.cid;
      if (!this.doc) {
        const role = this.codeRole(m, msg.key);
        if (!role) return this.kick(m, this.out.has(`c:${m.cid}`) || (m.userId !== null && this.out.has(`u:${m.userId}`)) ? REMOVED_MSG : BAD_KEY_MSG);
        m.role = role;
        this.seen.set(m.cid, role);
      }
      m.joined = true;
      const log = this.log;
      const ops = msg.epoch === this.epoch && typeof msg.seq === 'number' ? log.since(msg.seq) : null;
      const head = { seq: log.seq, epoch: this.epoch, ack: log.applied.get(m.cid) ?? 0, you: m.id, role: m.role, members: this.list(), pt: this.pt, ...(m.role === 'owner' && this.keys ? { keys: this.keys } : {}) };
      this.send(m, ops ? { t: 'catchup', ops, ...head } : { t: 'state', map: log.def, ...head });
      this.all({ t: 'members', members: this.list() }, m);
      const lines = this.chatFor(m);
      if (lines.length) this.send(m, { t: 'chatlog', lines });
      /* saves are being refused: told at once, not at the next notice */
      if (this.refused) this.send(m, this.notSavedFor(m, this.refused));
      return;
    }
    if (!m.joined || !this.log) return;
    if (msg.t === 'chat') {
      const text = String(msg.text ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim().slice(0, EDIT_CHAT_MAX);
      if (!text) return;
      /* under 13: quick chat only, and the editor's chat has none */
      if (m.kid) return this.send(m, { t: 'denied', msg: KID_MSG.chat });
      /* five lines in six seconds */
      const now = Date.now();
      m.said = (m.said ?? []).filter((t) => now - t < 6000);
      if (m.said.length >= 5) return this.send(m, { t: 'denied', msg: 'Slow down a little.' });
      /* slurs aren't dropped from chat: each viewer's browser masks them (Hide slurs, shared/profanity.ts) */
      m.said.push(now);
      const line: EditChatLine = { id: ++this.chatId, from: m.id, name: m.name, color: m.color, text, at: now };
      this.chat.push(line);
      if (this.chat.length > CHAT_KEEP) this.chat.splice(0, this.chat.length - CHAT_KEEP);
      /* a typed line reaches no account under 13 */
      const out = JSON.stringify({ t: 'chat', line });
      for (const o of this.members.values()) if (o.joined && !o.kid) this.send(o, out);
      return;
    }
    if (msg.t === 'op') {
      const n = Number(msg.n), base = Number(msg.base);
      if (!Number.isInteger(n) || n < 1 || !Number.isInteger(base) || base < 0 || !patchOk(msg.p)) return;
      if (m.role === 'viewer') return this.send(m, { t: 'denied', msg: 'You can only view this map.' });
      const out = this.log.submit(m.cid, m.id, { n, base, p: msg.p });
      if (!out) return;
      if (m.userId !== null) this.edited.add(m.userId);
      if (this.editedBy.size < 6) this.editedBy.add(m.name);
      this.all({ t: 'op', ...out });
      this.onChange?.(this.log.def);
      return;
    }
    if (msg.t === 'cursor') {
      const x = Number(msg.x), y = Number(msg.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      m.x = x;
      m.y = y;
      if (msg.sel === null || selOk(msg.sel)) m.sel = msg.sel;
      this.all({ t: 'cursor', id: m.id, x, y, sel: m.sel ?? null }, m);
      return;
    }
    if (msg.t === 'test') {
      if (m.role === 'viewer') return;
      const code = String(msg.code ?? '');
      if (!/^[a-z0-9]{3,12}$/.test(code)) return;
      this.all({ t: 'test', code, by: m.name });
      return;
    }
    if (msg.t === 'setRole' || msg.t === 'remove' || msg.t === 'relink') {
      if (m.role !== 'owner' || this.doc) return;
      if (msg.t === 'relink') {
        if (!this.keys) return;
        this.keys = { owner: this.keys.owner, edit: newKey(), view: newKey() };
        this.onKeys?.(this.keys);
        for (const o of this.members.values()) if (o.joined && o.role === 'owner') this.send(o, { t: 'keys', keys: this.keys });
        return;
      }
      const t = [...this.members.values()].find((o) => o.joined && o.id === msg.id);
      if (!t || t === m || t.role === 'owner') return;
      const ids = [`c:${t.cid}`, ...(t.userId !== null ? [`u:${t.userId}`] : [])];
      if (msg.t === 'remove') {
        for (const k of ids) this.out.add(k);
        this.kick(t, REMOVED_MSG);
      } else {
        if (msg.role !== 'editor' && msg.role !== 'viewer') return;
        for (const k of ids) this.roleOf.set(k, msg.role);
        this.seen.set(t.cid, msg.role);
        t.role = msg.role;
        this.send(t, { t: 'role', role: t.role });
      }
      this.all({ t: 'members', members: this.list() });
      return;
    }
    if (msg.t === 'pt' || msg.t === 'ptIn' || msg.t === 'ptOut' || msg.t === 'ptPush' || msg.t === 'ptEnd') {
      if (m.role === 'viewer') return this.send(m, { t: 'denied', msg: 'Only editors run the playtest.' });
      void this.playtest(m, msg);
    }
  }

  /* ---------- group playtests ---------- */
  private ptSay(act: string, by: string) {
    this.all({ t: 'pt', pt: this.pt, by, act });
  }
  /* the latest draft into the room: false (and the asker told) if it can't go */
  private async ptPushNow(m: Member, keep: boolean, want: 'in' | 'push', live = false): Promise<boolean> {
    if (!this.pt || !this.log) return false;
    const def = playtestMap(this.log.def);
    if (typeof def === 'string') {
      this.send(m, { t: 'denied', msg: def });
      return false;
    }
    const seq = this.log.seq, code = this.pt.code;
    const cohosts = [...this.members.values()].filter((o) => o.joined && o.role !== 'viewer' && o.userId !== null).map((o) => `u:${o.userId}`);
    const ok = this.onPush ? await this.onPush(code, def, { session: this.id, keep, by: m.name, cohosts, ...(live ? { live } : {}) }).catch(() => false) : false;
    if (!this.pt || this.pt.code !== code) return false;
    if (!ok) {
      /* the room closed (everyone was out too long): the asker makes a new one */
      this.pt = null;
      this.ptSay('gone', m.name);
      this.send(m, { t: 'ptGone', want });
      return false;
    }
    this.pt.seq = seq;
    return true;
  }
  private async playtest(m: Member, msg: Msg) {
    /* one thing at a time (a push waits on the room) */
    if (this.ptBusy || !this.log) {
      if (msg.t === 'ptPush' && msg.live === true) this.ptAgain = m;
      return;
    }
    this.ptBusy = true;
    try {
      if (msg.t === 'pt') {
        const code = String(msg.code ?? '');
        if (!/^[a-z0-9]{3,12}$/.test(code)) return;
        const seq = Number(msg.seq);
        this.pt = { code, in: msg.in === true, by: m.name, seq: Number.isInteger(seq) && seq >= 0 && seq <= this.log.seq ? seq : this.log.seq };
        return this.ptSay(msg.in === true ? 'in' : 'open', m.name);
      }
      if (!this.pt) return;
      if (msg.t === 'ptEnd') {
        this.pt = null;
        return this.ptSay('end', m.name);
      }
      if (msg.t === 'ptOut') {
        this.pt.in = false;
        return this.ptSay('out', m.name);
      }
      if (msg.t === 'ptIn') {
        if (this.pt.seq !== this.log.seq && !(await this.ptPushNow(m, false, 'in'))) return;
        this.pt.in = true;
        return this.ptSay('in', m.name);
      }
      if (msg.t === 'ptPush' && msg.live === true) {
        if (await this.ptPushNow(m, false, 'push', true)) this.ptSay('live', m.name);
        return;
      }
      if (msg.t === 'ptPush') {
        const keep = msg.keep === true;
        if (await this.ptPushNow(m, keep, 'push')) this.ptSay(keep ? 'keep' : 'push', m.name);
      }
    } finally {
      this.ptBusy = false;
      const again = this.ptAgain;
      this.ptAgain = null;
      if (again && this.members.get(again.conn) === again) void this.playtest(again, { t: 'ptPush', live: true });
    }
  }

  setAccess(userId: number | null, role: EditRole | null, msg = REVOKED_MSG) {
    let changed = false;
    for (const m of [...this.members.values()]) {
      if (userId !== null && m.userId !== userId) continue;
      if (userId !== null && m.role === 'owner') continue;
      changed = true;
      if (!role) {
        this.send(m, { t: 'error', msg });
        this.members.delete(m.conn);
        this.forget(m);
        m.conn.close();
      } else {
        m.role = role;
        this.send(m, { t: 'role', role });
      }
    }
    if (changed) this.all({ t: 'members', members: this.list() });
    if (!this.members.size) this.onEmpty?.();
  }

  /* A draft link was turned off or reset (server/draftLinks.ts): out go those in only through it (guestsOnly: those
     not signed in, when it became signed-in only). People on the draft's People list stay. */
  dropLink(kind: 'view' | 'edit', guestsOnly: boolean, msg: string) {
    let changed = false;
    for (const m of [...this.members.values()]) {
      if (m.via !== kind || (guestsOnly && m.userId !== null)) continue;
      changed = true;
      this.send(m, { t: 'error', msg });
      this.members.delete(m.conn);
      this.forget(m);
      m.conn.close();
    }
    if (!changed) return;
    this.all({ t: 'members', members: this.list() });
    if (!this.members.size) this.onEmpty?.();
  }

  /* a doc session saved its draft */
  saved(at: number) {
    this.notSavedAt = 0;
    this.refused = null;
    this.editedBy.clear();
    this.all({ t: 'saved', at });
  }

  /* what a doc session's save came to (mapShares.ts EditSaved, through index.ts or editRoom.ts): saved, or refused */
  afterSave(r: number | { owner: string; others: string; kept?: number | false } | null | undefined, editors: readonly number[] = []) {
    if (typeof r === 'number') this.saved(r);
    else if (r && typeof r === 'object' && typeof r.owner === 'string') this.notSaved({ owner: r.owner, others: String(r.others ?? r.owner), kept: typeof r.kept === 'number' ? r.kept : r.kept === false ? false : undefined }, editors);
  }

  private notSavedAt = 0;
  private refused: { owner: string; others: string; kept?: number | false } | null = null;
  private notSavedFor(m: Member, r: { owner: string; others: string; kept?: number | false }) {
    return { t: 'notSaved', msg: m.role === 'owner' ? r.owner : r.others, ...(r.kept !== undefined ? { kept: r.kept } : {}) };
  }
  notSaved(r: { owner: string; others: string; kept?: number | false }, editors: readonly number[] = [], now = Date.now()) {
    for (const id of editors) this.edited.add(id);
    const turned = !!this.refused && (this.refused.kept === false) !== (r.kept === false);
    this.refused = r;
    if (!turned && this.notSavedAt && now - this.notSavedAt < NOT_SAVED_MS) return;
    this.notSavedAt = now;
    for (const m of this.members.values()) if (m.joined) this.send(m, this.notSavedFor(m, r));
  }

  /* Chat lines for a socket saying hello: someone new gets none (they weren't there); an account back within
     CHAT_HOLD_MS (a dropped connection, a reload, another tab) gets the lines since it first came in. Guests are known
     only by their tab id, which other people's pages see in every edit, so they get none: their page keeps its own. */
  private chatFor(m: Member, now = Date.now()): EditChatLine[] {
    /* (under 13: no typed line, so none from before either) */
    if (m.userId === null || m.kid) return [];
    const h = this.heard.get(m.userId);
    if (!h || (h.gone && now - h.gone > CHAT_HOLD_MS)) {
      this.heard.set(m.userId, { from: this.chatId, gone: 0 });
      return [];
    }
    h.gone = 0;
    return this.chat.filter((l) => l.id > h.from);
  }

  private leave(conn: Conn) {
    const m = this.members.get(conn);
    if (!m) return;
    this.members.delete(conn);
    /* their last tab left: the hold starts */
    const h = m.userId !== null ? this.heard.get(m.userId) : undefined;
    if (h && ![...this.members.values()].some((x) => x.userId === m.userId)) h.gone = Date.now();
    this.all({ t: 'members', members: this.list() });
    if (!this.members.size) this.onEmpty?.();
  }
}
