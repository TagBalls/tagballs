/* The editor's side of live co-editing (server: src/server/cowork.ts; the sync model: src/shared/mapOps.ts). One
 socket per session. Your edits go out as ops and stay pending until the server sends them back in its order;
 what you see is the server's copy with your pending ops on top. After a dropped connection it asks for the ops it
 missed (or the whole map, if too many) and sends your pending ops again; the server skips any it already has. */
import type { MapDef } from '../../shared/map';
import type { MapPatch } from '../../shared/mapPatch';
import { newCid, SyncDoc, type SeqOp } from '../../shared/mapOps';

export type CollabRole = 'owner' | 'editor' | 'viewer';
export interface CollabChatLine { id: number; from: number; name: string; color: string; text: string; at: number }
export interface Peer { id: number; name: string; color: string; x?: number; y?: number; sel?: [number, number, number, number] | null; userId: number | null; role?: CollabRole }
export type CollabStatus = 'connecting' | 'live' | 'reconnecting' | 'ended';
/* a code session (an invite link: its key says the role) or a shared draft (its people only; key: a draft link's
   token, shared/draftLinks.ts, lets in people who aren't on it) */
type CollabTarget = { code: string; key?: string } | { doc: string; key?: string };
export interface CollabKeys { owner: string; edit: string; view: string }
/* a group playtest (server/cowork.ts Playtest): its room, whether everyone is in it, who started it, and the op
   number of the draft last put in it */
export interface Playtest { code: string; in: boolean; by: string; seq: number }
type PlaytestAct = 'open' | 'in' | 'out' | 'push' | 'keep' | 'end' | 'gone';

interface CollabHandlers {
  /* before anything from the server is applied: send the edits you made since the last op */
  onFlush(): void;
  /* the whole map (joining, or after a gap): `view` is it with your pending edits on top */
  onState(view: MapDef, first: boolean): void;
  /* someone else's edit, in order: your view before and after it */
  onRemote(op: SeqOp, before: MapDef, after: MapDef): void;
  /* one of yours came back (the server may have moved it over someone else's): the view now */
  onConfirm(view: MapDef): void;
  onPeers(peers: Peer[]): void;
  onCursor(): void;
  onRole(role: CollabRole): void;
  onSaved(at: number): void;
  onNotSaved?(msg: string, kept?: number | false): void;
  onTest(code: string, by: string): void;
  /* the group playtest changed (act: what happened, by whom); null when there's none */
  onPlaytest?(pt: Playtest | null, act: PlaytestAct | null, by: string): void;
  /* its room closed: make a new one, then do what you asked for */
  onPlaytestGone?(want: 'in' | 'push'): void;
  onKeys?(keys: CollabKeys): void;
  /* chat lines: `all` replaces what you have (joining), else they're new */
  onChat?(lines: CollabChatLine[], all: boolean): void;
  onStatus(s: CollabStatus, msg?: string): void;
}

/* a fresh invite code: 10 letters and digits (and keys: 12) */
const rand = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
export const newEditCode = () => rand(10);
export const newEditKeys = (): CollabKeys => ({ owner: rand(12), edit: rand(12), view: rand(12) });
/* the link for a role: key is the session's edit or view key (none: an older session, where everyone edits) */
export const inviteUrl = (code: string, key?: string) => `${location.origin}/editor?collab=${code}${key ? `&k=${key}` : ''}`;

const ownKey = (code: string) => `tb.collab.own.${code}`;
export function ownKeys(code: string): CollabKeys | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(ownKey(code)) ?? 'null');
    return v && typeof v.owner === 'string' && typeof v.edit === 'string' && typeof v.view === 'string' ? v : null;
  } catch {
    return null;
  }
}
export function keepOwnKeys(code: string, keys: CollabKeys) {
  try {
    sessionStorage.setItem(ownKey(code), JSON.stringify(keys));
  } catch {
    /* private mode */
  }
}
export function linkKey(code: string, fromUrl?: string | null): string | undefined {
  try {
    if (fromUrl && /^[a-z0-9]{8,16}$/.test(fromUrl)) {
      sessionStorage.setItem(`tb.collab.key.${code}`, fromUrl);
      return fromUrl;
    }
    return sessionStorage.getItem(`tb.collab.key.${code}`) ?? undefined;
  } catch {
    return fromUrl ?? undefined;
  }
}

export class Collab {
  private ws: WebSocket | null = null;
  private closed = false;
  private tries = 0;
  private lastCursor = 0;
  private cursorTimer = 0;
  private epoch = '';
  private first = true;
  readonly cid = newCid();
  sync: SyncDoc | null = null;
  you = 0;
  role: CollabRole = 'editor';
  peers = new Map<number, Peer>();
  pt: Playtest | null = null;
  keys: CollabKeys | null = null;

  /* `start` is the map to begin a code session with, when you're the one inviting */
  constructor(readonly target: CollabTarget, private start: (() => MapDef) | null, private h: CollabHandlers) {
    this.open();
  }

  get code() {
    return 'code' in this.target ? this.target.code : null;
  }
  get doc() {
    return 'doc' in this.target ? this.target.doc : null;
  }

  private open() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const q = 'doc' in this.target ? `doc=${this.target.doc}${this.target.key ? `&k=${this.target.key}` : ''}` : `code=${this.target.code}`;
    const ws = new WebSocket(`${proto}://${location.host}/ws/edit?${q}`);
    this.ws = ws;
    this.h.onStatus(this.tries ? 'reconnecting' : 'connecting');
    ws.onopen = () => {
      /* whoever started a code session sends the map (and its keys), in case it's new (or the server forgot it) */
      const own = this.code ? ownKeys(this.code) : null;
      const key = own?.owner ?? ('code' in this.target ? this.target.key : undefined);
      ws.send(JSON.stringify({ t: 'hello', cid: this.cid, seq: this.sync?.seq, epoch: this.epoch || undefined, map: this.code ? this.start?.() : undefined, key, keys: this.start && own ? own : undefined }));
    };
    ws.onmessage = (e) => {
      let m: any;
      try {
        m = JSON.parse(e.data as string);
      } catch {
        return;
      }
      if (m.t === 'state' || m.t === 'catchup') {
        this.tries = 0;
        this.you = m.you;
        /* the session restarted (a deploy): it forgot the playtest, so an editor tells it again */
        const restarted = !!this.epoch && this.epoch !== m.epoch;
        this.epoch = m.epoch;
        this.setRole(m.role);
        this.setPeers(m.members);
        if (m.keys) this.setKeys(m.keys);
        const had = this.pt;
        this.pt = m.pt ?? (restarted && had && this.role !== 'viewer' ? had : null);
        if (this.pt && !m.pt) ws.send(JSON.stringify({ t: 'pt', code: this.pt.code, in: false, seq: 0 }));
        this.h.onPlaytest?.(this.pt, null, '');
        this.h.onFlush();
        if (m.t === 'state' || !this.sync) {
          if (!this.sync) this.sync = new SyncDoc(this.cid, m.map, m.seq);
          else this.sync.reset(m.map, m.seq, m.ack);
          this.h.onState(this.sync.view(), this.first);
        } else {
          for (const o of m.ops as SeqOp[]) this.apply(o);
          /* pending ops the server already had are gone now; drop any it confirmed past the log */
          this.sync.pending = this.sync.pending.filter((p) => p.n > (m.ack ?? 0));
        }
        this.first = false;
        /* whatever's still pending goes (again); the server skips ones it already applied */
        for (const op of this.sync.pending) ws.send(JSON.stringify({ t: 'op', ...op }));
        this.h.onStatus('live');
      } else if (m.t === 'op') {
        if (!this.sync) return;
        this.h.onFlush();
        if (!this.apply(m)) {
          /* missed one: reconnect, which asks for everything since the last one we have */
          ws.close();
        }
      } else if (m.t === 'members') this.setPeers(m.members);
      else if (m.t === 'cursor') {
        const p = this.peers.get(m.id);
        if (p) {
          p.x = m.x;
          p.y = m.y;
          p.sel = m.sel ?? null;
          this.h.onCursor();
        }
      } else if (m.t === 'role') this.setRole(m.role);
      else if (m.t === 'saved') this.h.onSaved(m.at);
      else if (m.t === 'notSaved') this.h.onNotSaved?.(String(m.msg ?? ''), typeof m.kept === 'number' ? m.kept : m.kept === false ? false : undefined);
      else if (m.t === 'denied') this.h.onStatus('live', m.msg);
      else if (m.t === 'test') this.h.onTest(m.code, m.by);
      else if (m.t === 'pt') {
        this.pt = m.pt ?? null;
        this.h.onPlaytest?.(this.pt, m.act ?? null, m.by ?? '');
      } else if (m.t === 'ptGone') this.h.onPlaytestGone?.(m.want === 'in' ? 'in' : 'push');
      else if (m.t === 'keys') this.setKeys(m.keys);
      else if (m.t === 'chat') this.h.onChat?.([m.line], false);
      else if (m.t === 'chatlog') this.h.onChat?.(m.lines, true);
      else if (m.t === 'error') {
        this.closed = true;
        this.h.onStatus('ended', m.msg);
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closed) return;
      /* dropped: try again, a little slower each time */
      this.tries++;
      this.h.onStatus('reconnecting');
      setTimeout(() => !this.closed && this.open(), Math.min(8000, 500 * 2 ** Math.min(4, this.tries)));
    };
  }

  /* one op from the server: false if one is missing before it */
  private apply(o: SeqOp) {
    const s = this.sync!;
    if (o.seq <= s.seq) return true;
    const before = s.view();
    if (!s.remote(o)) return false;
    if (o.cid === this.cid) this.h.onConfirm(s.view());
    else this.h.onRemote(o, before, s.view());
    return true;
  }

  private setRole(r: unknown) {
    const role: CollabRole = r === 'owner' || r === 'viewer' ? r : 'editor';
    const was = this.role;
    this.role = role;
    if (role !== was) this.h.onRole(role);
  }

  private setKeys(k: CollabKeys) {
    this.keys = k;
    if (this.code) keepOwnKeys(this.code, k);
    this.h.onKeys?.(k);
  }

  private setPeers(list: Peer[]) {
    this.peers = new Map(list.filter((p) => p.id !== this.you).map((p) => [p.id, p]));
    this.h.onPeers([...this.peers.values()]);
  }

  get live() {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }
  get ready() {
    return !!this.sync;
  }

  /* Your edit. While reconnecting it waits as pending and goes when the connection is back. */
  edit(p: MapPatch) {
    if (!this.sync || this.role === 'viewer') return;
    const op = this.sync.local(p);
    if (this.live) this.ws!.send(JSON.stringify({ t: 'op', ...op }));
  }

  view() {
    return this.sync?.view() ?? null;
  }

  /* where your pointer is and your selection box, at most ~20 times a second */
  cursor(x: number, y: number, sel: [number, number, number, number] | null = null) {
    if (!this.live) return;
    const send = () => {
      this.lastCursor = performance.now();
      this.ws?.send(JSON.stringify({ t: 'cursor', x, y, sel }));
    };
    clearTimeout(this.cursorTimer);
    if (performance.now() - this.lastCursor > 50) send();
    else this.cursorTimer = window.setTimeout(send, 50);
  }

  say(text: string) {
    if (this.live) this.ws!.send(JSON.stringify({ t: 'chat', text }));
    return this.live;
  }

  test(code: string) {
    if (this.live) this.ws!.send(JSON.stringify({ t: 'test', code }));
  }

  private out(msg: Record<string, unknown>) {
    if (!this.live) return false;
    this.ws!.send(JSON.stringify(msg));
    return true;
  }
  playtestOpen(code: string, inNow: boolean, seq: number) {
    return this.out({ t: 'pt', code, in: inNow, seq });
  }
  playtestIn() {
    return this.out({ t: 'ptIn' });
  }
  playtestOut() {
    return this.out({ t: 'ptOut' });
  }
  /* live: live edit's push (editor/liveEdit.tsx): the balls stay where they are, no chat line */
  playtestPush(keep: boolean, live = false) {
    return this.out({ t: 'ptPush', keep, ...(live ? { live: true } : {}) });
  }
  playtestEnd() {
    return this.out({ t: 'ptEnd' });
  }
  setMemberRole(id: number, role: 'editor' | 'viewer') {
    return this.out({ t: 'setRole', id, role });
  }
  removeMember(id: number) {
    return this.out({ t: 'remove', id });
  }
  relink() {
    return this.out({ t: 'relink' });
  }

  close() {
    this.closed = true;
    clearTimeout(this.cursorTimer);
    this.ws?.close();
    this.ws = null;
  }
}
