import { TICK_RATE } from '../../shared/constants';
import { parseMap, type MapDef, type MapMode, type ParsedMap } from '../../shared/map';
import { BF_ALIVE, BK_SHIELD, type BallSnap, type EndResult, type GameEvent, type GameState, type PlayerInfo, type RoomInfo, type ServerMsg } from '../../shared/protocol';
import type { BallView } from './client';
import { ratedQueueOf, type RatedQueue } from '../../shared/ranks';
import { lerpAngle } from '../../shared/shapes';
import { BALL_EXTRAS, BALL_EXTRAS_BEFORE_AB, DecodeBudget, DECODE_MAX, readFrameBalls, RecReader, REPLAY_FORMAT, TooBig, type ByteWriter, type DecodeCap } from '../../shared/replayFrame';
import { dashSnap } from './dashFx';
import { ABIL } from '../../shared/abilitySets';
export { QA, QP, QV, R_FRAME, R_MSG } from '../../shared/replayFrame';
import { MAGIC, QA } from '../../shared/replayFrame';
import { INIT_BYTES_MAX, msgWork, MSG_BYTES_MAX, playersOf } from '../../shared/replayLimits';
import { shownSeats } from '../../shared/botLooks';
import { mapBodyProblem } from '../../shared/mapGate';

/* the format every writer here makes (shared/replayFrame.ts); readers take it and every older one */
const REPLAY_VERSION = REPLAY_FORMAT;
export const REPLAY_EXT = '.tbreplay';
/* the ability extras a ball carries (shared/replayFrame.ts BALL_EXTRAS from BALL_EXTRAS_BEFORE_AB) */
const AB_N = BALL_EXTRAS.length - BALL_EXTRAS_BEFORE_AB;
export const ARROWS_STATE_MAX = 64 * ABIL.arrow.max * 2;
const R_FRAME = 1, R_MSG = 2;

export type ReplayResult = 'win' | 'loss' | 'draw' | 'watch' | 'left';

/* What the list needs without opening the file. Also the file's header. */
export interface ReplayHeader {
  v: number;
  mapId: string;
  mapName: string;
  mode: MapMode;
  gravity: boolean;
  /* when it started, ms since 1970 */
  date: number;
  /* time played, ticks */
  ticks: number;
  score: [number, number];
  you: number;
  /* your team at the end (0: watching) */
  team: number;
  result: ReplayResult;
  room: string;
  private: boolean;
  players: { name: string; team: number; bot: boolean }[];
  /* the physics set the game played (missing: recorded before there were two, which was TagBalls) */
  physics?: 'Classic' | 'TagBalls';
  /* public games: the ranked queue it plays for (null: none, like gravity), and whether it counted as ranked for you
     (missing on older replays: replayTypes works it out from the mode) */
  queue?: RatedQueue | null;
  ranked?: boolean;
  kind?: ReplayKind;
  abOff?: boolean;
}

/* Casual or Ranked on each row and the Replays page's filter. A replay saved before `kind` was kept gets one only where
   the stored header settles it: private games are never ranked, a game that counted as ranked for you was ranked, a
   mode with no rating is casual. Anything else (a public game that didn't count for you, or one you watched) shows
   nothing rather than a guess. An imported file's header is the sender's word, like its score and players. */
export type ReplayKind = 'casual' | 'ranked';
export const REPLAY_KINDS: readonly (readonly [ReplayKind, string])[] = [['casual', 'Casual'], ['ranked', 'Ranked']];
export const isReplayKind = (v: unknown): v is ReplayKind => v === 'casual' || v === 'ranked';
export function replayKind(h: Pick<ReplayHeader, 'private' | 'queue' | 'ranked' | 'kind'>): ReplayKind | null {
  if (isReplayKind(h.kind)) return h.kind;
  if (h.private === true) return 'casual';
  if (h.ranked === true) return 'ranked';
  if (h.queue === null) return 'casual';
  return null;
}

/* " · Casual" or " · Ranked" after the mode (nothing when an older replay can't say: replay.ts replayKind), then
   " · Private" for a private game */
export const kindLabel = (m: Pick<ReplayHeader, 'private' | 'queue' | 'ranked' | 'kind'>) => {
  const k = replayKind(m);
  return `${k ? ` · ${k === 'ranked' ? 'Ranked' : 'Casual'}` : ''}${m.private ? ' · Private' : ''}`;
};

export const REPLAY_TYPES = [
  ['ranked-ctf', 'Ranked CTF'], ['ranked-nf', 'Ranked NF'], ['ranked-duel', 'Ranked duels'], ['public', 'Other public'], ['private', 'Private'], ['gravity', 'Gravity'],
] as const;
export type ReplayType = (typeof REPLAY_TYPES)[number][0];
export function replayTypes(h: Pick<ReplayHeader, 'private' | 'gravity' | 'mode' | 'queue' | 'ranked' | 'kind'>): ReplayType[] {
  const out: ReplayType[] = [];
  if (h.gravity) out.push('gravity');
  if (h.private) return [...out, 'private'];
  const q = h.queue !== undefined ? h.queue : ratedQueueOf({ mode: h.mode, gravity: h.gravity });
  out.push(q && replayKind(h) === 'ranked' ? (`ranked-${q}` as ReplayType) : 'public');
  return out;
}

export interface ReplayMeta extends ReplayHeader {
  id: string;
  /* the player's own name for it ('' = none) */
  title: string;
  starred: boolean;
  /* bytes, the whole file */
  size: number;
  map: MapDef;
}

/* ---------- bytes ---------- */

/* (the writers live in shared/replayFrame.ts, beside the frame codec: RecordWriter is the only way the app makes a
   file, and it stamps its own format; writeFrame and packFile are for tests that make files by hand) */
export { ByteWriter, packFile, RecordWriter } from '../../shared/replayFrame';

const dec = new TextDecoder();

export class ReplayError extends Error {}
export const TOO_BIG = 'This replay is too big to open.';
/* the most feature states Replay keeps for seeking (buildFeatKeys): about 80 MB */
const FEAT_KEY_CELLS = 2_000_000;
const featIn = (i: unknown, n: number): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < n;

/* `version`: the file's format, from its bytes (the header JSON's own `v` is not trusted for reading) */
export function readHeader(file: ArrayBuffer): { header: ReplayHeader; body: Uint8Array; version: number } {
  const u8 = new Uint8Array(file);
  if (u8.length < 10 || MAGIC.some((m, i) => u8[i] !== m)) throw new ReplayError('That isn’t a TagBalls replay.');
  const v = new DataView(file);
  const version = v.getUint16(4, true);
  if (version > REPLAY_VERSION) throw new ReplayError('This replay was made by a newer version of TagBalls. Reload the page to update, then try again.');
  if (version < 1) throw new ReplayError('That isn’t a TagBalls replay.');
  const len = v.getUint32(6, true);
  if (10 + len > u8.length) throw new ReplayError('This replay file is damaged.');
  let header: ReplayHeader;
  try {
    header = JSON.parse(dec.decode(u8.subarray(10, 10 + len)));
  } catch {
    throw new ReplayError('This replay file is damaged.');
  }
  if (!header || typeof header !== 'object') throw new ReplayError('This replay file is damaged.');
  header.v = version;
  return { header, body: u8.subarray(10 + len), version };
}

/* unzipped, at most `max` bytes (TooBig past it: a small gzip can unzip to gigabytes) */
export async function gunzip(b: Uint8Array, max: number) {
  const r = new Blob([b as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    if ((n += value.length) > max) {
      r.cancel().catch(() => {});
      throw new TooBig();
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

/* ---------- playback ---------- */

interface RFrame {
  tick: number;
  balls: Map<number, BallSnap>;
}
type At<T> = { tick: number; v: T };
type InitMsg = Extract<ServerMsg, { t: 'init' }>;
type ChatMsg = Extract<ServerMsg, { t: 'chat' }> & { tick: number; key: number };

/* Balls between two frames, as ClipPlayer and the replay viewer draw them. A jump (portal, respawn) or a pop
   isn't slid across: it switches halfway. */
function lerpBalls(a: Map<number, BallSnap>, b: Map<number, BallSnap>, t: number): BallView[] {
  const out: BallView[] = [];
  for (const [id, sb] of b) {
    const sa = a.get(id) ?? sb;
    const jump = Math.hypot(sb.x - sa.x, sb.y - sa.y) > 3 || (sa.flags & BF_ALIVE) !== (sb.flags & BF_ALIVE);
    const src = jump ? (t < 0.5 ? sa : sb) : null;
    out.push({
      id,
      x: src ? src.x : sa.x + (sb.x - sa.x) * t,
      y: src ? src.y : sa.y + (sb.y - sa.y) * t,
      vx: sb.vx,
      vy: sb.vy,
      flags: src ? src.flags : sb.flags,
      z: src ? src.z ?? 0 : (sa.z ?? 0) + ((sb.z ?? 0) - (sa.z ?? 0)) * t,
      shield: (((src ?? sb).keys ?? 0) & BK_SHIELD) !== 0,
      /* (format 2's extras, as the game's own client.ts draws them; a format 1 file has none) */
      ...(sb.can ? { cannon: { n: sb.can, aim: sb.aim ?? 0, chg: sb.chg ?? 0, in: sb.cin ?? 0 } } : {}),
      ...((src ?? sb).layer! & 7 ? { fl: (src ?? sb).layer! & 7 } : {}),
      ...((src ?? sb).oily ? { oily: (src ?? sb).oily } : {}),
      ...((src ?? sb).slow ? { slow: (src ?? sb).slow } : {}),
      ...((src ?? sb).slh ? { slh: 1 } : {}),
      ...((src ?? sb).hvy ? { hvy: (src ?? sb).hvy } : {}),
      ...((src ?? sb).hvo ? { hvo: 1 } : {}),
      ...((src ?? sb).sr ? { sr: (src ?? sb).sr } : {}),
      ...((src ?? sb).gp ? { gp: (src ?? sb).gp } : {}),
      ...((sb.z ?? 0) > 0 && sb.vz ? { vz: sb.vz } : {}),
      ...(sb.sh && sb.a !== undefined ? { shape: sb.sh, a: src ? src.a ?? sb.a : lerpAngle(sa.a ?? sb.a, sb.a, t) } : {}),
    });
  }
  return out;
}

/* last entry at or before t (binary search); -1 if none */
function idx<T extends { tick: number }>(list: T[], t: number) {
  let lo = 0, hi = list.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].tick <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

export class Replay {
  header: ReplayHeader;
  init: InitMsg;
  map: ParsedMap;
  frames: RFrame[] = [];
  events: { tick: number; ev: GameEvent }[] = [];
  states: At<GameState>[] = [];
  players: At<Map<number, PlayerInfo>>[] = [];
  rooms: At<RoomInfo>[] = [];
  stats: At<Map<number, number[]>>[] = [];
  chat: ChatMsg[] = [];
  end: { tick: number; result: EndResult } | null = null;
  ab = new Map<number, { f: number[]; v: number[] }>();
  /* the recorder stopped keeping abilities at this tick (its cap: recorder.ts AB_STOP); none: kept to the end */
  abCut: number | undefined;
  /* the ball's ability values on frame `i` (the last change at or before it); undefined: none (all at rest) */
  abOf(id: number, i: number): readonly number[] | undefined {
    const t = this.ab.get(id);
    if (!t) return undefined;
    let lo = 0, hi = t.f.length - 1, k = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (t.f[m] <= i) [k, lo] = [m, m + 1];
      else hi = m - 1;
    }
    if (k < 0) return undefined;
    const v = t.v.slice(k * AB_N, k * AB_N + AB_N);
    return v.some((x) => x) ? v : undefined;
  }
  /* every gate, boost and powerup state each second, so a seek only replays a second of feature events */
  private featKeys: At<{ s: number; u: number }[]>[] = [];
  start = 0;
  last = 0;

  private constructor(header: ReplayHeader, init: InitMsg) {
    this.header = header;
    this.init = init;
    this.map = parseMap(init.map);
  }

  /* `cap`: the most it decodes (shared/replayFrame.ts DECODE_MAX; clips: clipWork); past it the file is refused, as the
     server refuses it */
  static async open(file: ArrayBuffer, cap: DecodeCap = DECODE_MAX) {
    const { header, body, version } = readHeader(file);
    let raw: Uint8Array;
    try {
      raw = await gunzip(body, cap.raw);
    } catch (e) {
      throw new ReplayError(e instanceof TooBig ? TOO_BIG : 'This replay file is damaged.');
    }
    const r = new RecReader(raw), budget = new DecodeBudget(cap);
    let replay: Replay | null = null;
    const prev = new Map<number, Int32Array>();
    let ftick = 0, chatKey = 0;
    try {
      while (!r.done) {
        const kind = r.u8();
        if (kind === R_FRAME) {
          ftick += r.varint();
          const balls = readFrameBalls(r, prev, version, budget, replay ? (id, vals) => {
            let t = replay!.ab.get(id);
            if (!t) replay!.ab.set(id, (t = { f: [], v: [] }));
            t.f.push(replay!.frames.length);
            for (let k = 0; k < AB_N; k++) t.v.push(vals[k]);
          } : undefined);
          replay?.frames.push({ tick: ftick, balls });
        } else if (kind === R_MSG) {
          const tick = r.varint();
          /* (sizes, counts and the init's map as the server checks them: shared/replayLimits.ts) */
          const len = r.varint();
          if (len > (replay ? MSG_BYTES_MAX : INIT_BYTES_MAX)) throw new TooBig();
          const msg = JSON.parse(dec.decode(r.bytes(len))) as ServerMsg;
          budget.take(msgWork(msg));
          /* ball shapes' angles for the frame just read (see the top) */
          const shp = msg as unknown as { t: string; s?: number; a?: number[] };
          if (shp.t === 'shp') {
            const f = replay?.frames[replay.frames.length - 1];
            if (f && shp.s && Array.isArray(shp.a)) for (let k = 0; k + 1 < shp.a.length; k += 2) {
              const b = f.balls.get(shp.a[k]);
              if (b) {
                b.sh = shp.s;
                b.a = shp.a[k + 1] / QA;
              }
            }
            continue;
          }
          if (!replay) {
            if (msg.t !== 'init') throw new Error('no init');
            if (!msg.map || typeof msg.map !== 'object' || mapBodyProblem(msg.map)) throw new Error('map');
            replay = new Replay(header, msg);
            replay.states.push({ tick, v: msg.state });
            replay.players.push({ tick, v: shownSeats(playersOf<PlayerInfo>(msg.players)) });
            replay.rooms.push({ tick, v: msg.room });
            replay.featKeys.push({ tick, v: msg.feats.map((f) => ({ s: f.s, u: f.u ?? 0 })) });
            continue;
          }
          switch (msg.t) {
            case 'ev':
              if (Array.isArray(msg.ev)) for (const ev of msg.ev) replay.events.push({ tick: msg.tick, ev });
              break;
            case 'state':
              if (msg.state && Array.isArray(msg.state.arrows) && msg.state.arrows.length > ARROWS_STATE_MAX) msg.state.arrows = msg.state.arrows.slice(0, ARROWS_STATE_MAX);
              replay.states.push({ tick, v: msg.state });
              break;
            case 'players': replay.players.push({ tick, v: shownSeats(playersOf<PlayerInfo>(msg.players)) }); break;
            case 'room': replay.rooms.push({ tick, v: msg.room }); break;
            case 'stats': replay.stats.push({ tick, v: new Map(msg.s.map((row) => [row[0], row])) }); break;
            case 'chat': replay.chat.push({ ...msg, tick, key: ++chatKey }); break;
            case 'end': if (!replay.end) replay.end = { tick, result: msg.result && { ...msg.result, players: msg.result.players } }; break;
            default:
              /* the recorder's ability cap (recorder.ts AB_STOP): abilities end here */
              if ((msg as { t: string }).t === 'abcut' && replay.abCut === undefined && Number.isFinite(tick)) replay.abCut = tick;
          }
        } else throw new Error(`record ${kind}`);
      }
    } catch (e) {
      if (e instanceof TooBig) throw new ReplayError(TOO_BIG);
      /* a cut-off file still plays up to where it stops */
      if (!replay || replay.frames.length < 2) throw new ReplayError('This replay file is damaged.');
      console.warn('replay ends early', e);
    }
    if (!replay || replay.frames.length < 2) throw new ReplayError('This replay is empty.');
    replay.start = replay.frames[0].tick;
    replay.last = replay.frames[replay.frames.length - 1].tick;
    /* events can arrive a tick or two out of order with the frames; keep them sorted for the seek bar */
    replay.events.sort((a, b) => a.tick - b.tick);
    replay.buildFeatKeys();
    return replay;
  }

  private buildFeatKeys() {
    const t0 = this.featKeys[0].tick, n = Math.max(1, this.featKeys[0].v.length);
    const step = TICK_RATE * Math.max(1, Math.ceil(((Math.max(0, this.last - t0) / TICK_RATE + 1) * n) / FEAT_KEY_CELLS));
    let cur = this.featKeys[0].v.map((f) => ({ ...f }));
    let next = t0 + step;
    for (const e of this.events) {
      if (e.tick > this.last) break;
      while (e.tick > next) {
        this.featKeys.push({ tick: next, v: cur.map((f) => ({ ...f })) });
        next += step;
      }
      if (e.ev?.k === 'feat' && featIn(e.ev.i, cur.length)) cur[e.ev.i] = { s: e.ev.s, u: e.ev.u ?? 0 };
    }
    this.featKeys.push({ tick: next, v: cur });
  }

  featsAt(t: number) {
    const k = Math.max(0, idx(this.featKeys, t));
    const key = this.featKeys[k];
    const out = key.v.map((f) => ({ ...f }));
    let i = idx(this.events, key.tick) + 1;
    for (; i < this.events.length && this.events[i].tick <= t; i++) {
      const ev = this.events[i].ev;
      if (ev?.k === 'feat' && featIn(ev.i, out.length)) out[ev.i] = { s: ev.s, u: ev.u ?? 0 };
    }
    return out;
  }

  /* index of the first event after t */
  eventAfter(t: number) {
    return idx(this.events, t) + 1;
  }

  stateAt(t: number) {
    return this.states[Math.max(0, idx(this.states, t))].v;
  }
  playersAt(t: number) {
    return this.players[Math.max(0, idx(this.players, t))].v;
  }
  roomAt(t: number) {
    return this.rooms[Math.max(0, idx(this.rooms, t))].v;
  }
  statsAt(t: number) {
    const i = idx(this.stats, t);
    return i < 0 ? new Map<number, number[]>() : this.stats[i].v;
  }
  chatUntil(t: number) {
    return this.chat.slice(0, idx(this.chat, t) + 1);
  }

  ballsAt(t: number): BallView[] {
    const f = this.frames;
    const k = Math.max(0, Math.min(f.length - 2, idx(f, t)));
    const a = f[k], b = f[k + 1];
    const u = Math.max(0, Math.min(1, (t - a.tick) / Math.max(1, b.tick - a.tick)));
    return lerpBalls(a.balls, b.balls, u);
  }

  /* The dashes from just after tick `from` to `to`, handed to the renderer's dash look (dashFx.ts: read from each ball's
     dash rest, BallSnap.dcd, which only format 2 keeps). Played forward only: a jump (seek, loop) starts none. */
  dashesBetween(from: number, to: number) {
    if (!(to > from) || to - from > TICK_RATE) return;
    const f = this.frames;
    for (let i = Math.max(1, idx(f, from) + 1); i < f.length && f[i].tick <= to; i++) dashSnap(f[i - 1], f[i], 0);
  }

  /* the keys each ball held at t (the frame at or before it; the recorder keeps every ball's keys byte per frame):
     the arrows and Space, KEY_* bits (shared/constants.ts) */
  keysAt(t: number): Map<number, number> {
    const f = this.frames[Math.max(0, idx(this.frames, t))];
    const out = new Map<number, number>();
    if (f) for (const [id, b] of f.balls) out.set(id, (b.keys ?? 0) & KEY_BITS);
    return out;
  }
}
/* the pressed keys in a ball's keys byte (the top bits are the shield and wire flags) */
const KEY_BITS = 0x1f;

/* ---------- the store ---------- */

const DB = 'tagballs-replays';
let dbp: Promise<IDBDatabase> | null = null;
function db() {
  return (dbp ??= new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('files')) d.createObjectStore('files');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => {
      dbp = null;
      rej(r.error);
    };
  }));
}

function req<T>(r: IDBRequest<T>) {
  return new Promise<T>((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function done(t: IDBTransaction) {
  return new Promise<void>((res, rej) => {
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

/* the list and the viewer hear about changes, in this tab and others */
const subs = new Set<() => void>();
const chan = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(DB) : null;
if (chan) chan.onmessage = () => subs.forEach((f) => f());
function changed() {
  subs.forEach((f) => f());
  chan?.postMessage(1);
}
export function onReplaysChanged(fn: () => void) {
  subs.add(fn);
  return () => void subs.delete(fn);
}

export async function listReplays(): Promise<ReplayMeta[]> {
  const d = await db();
  const all = await req(d.transaction('meta').objectStore('meta').getAll() as IDBRequest<ReplayMeta[]>);
  return all.sort((a, b) => b.date - a.date);
}

export async function getReplayMeta(id: string): Promise<ReplayMeta | undefined> {
  const d = await db();
  return req(d.transaction('meta').objectStore('meta').get(id) as IDBRequest<ReplayMeta | undefined>);
}

export async function getReplayFile(id: string): Promise<ArrayBuffer | undefined> {
  const d = await db();
  return req(d.transaction('files').objectStore('files').get(id) as IDBRequest<ArrayBuffer | undefined>);
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export async function saveReplay(file: Uint8Array, header: ReplayHeader, map: MapDef, keep: number, opts: { title?: string; starred?: boolean } = {}) {
  const d = await db();
  const id = newId();
  const meta: ReplayMeta = { ...header, id, title: opts.title ?? '', starred: !!opts.starred, size: file.byteLength, map };
  const t = d.transaction(['meta', 'files'], 'readwrite');
  t.objectStore('files').put(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), id);
  t.objectStore('meta').put(meta);
  await done(t);
  await pruneReplays(keep);
  changed();
  return meta;
}

export async function updateReplay(id: string, patch: Partial<Pick<ReplayMeta, 'title' | 'starred'>>) {
  const d = await db();
  const t = d.transaction('meta', 'readwrite');
  const s = t.objectStore('meta');
  const m = await req(s.get(id) as IDBRequest<ReplayMeta | undefined>);
  if (m) s.put({ ...m, ...patch });
  await done(t);
  changed();
}

export async function deleteReplays(ids: string[]) {
  if (!ids.length) return;
  const d = await db();
  const t = d.transaction(['meta', 'files'], 'readwrite');
  for (const id of ids) {
    t.objectStore('meta').delete(id);
    t.objectStore('files').delete(id);
  }
  await done(t);
  changed();
}

export async function deleteAllReplays() {
  const d = await db();
  const t = d.transaction(['meta', 'files'], 'readwrite');
  t.objectStore('meta').clear();
  t.objectStore('files').clear();
  await done(t);
  changed();
}

/* keep the newest `keep` unstarred replays; starred ones stay */
/* keep 0 = keep them all */
async function pruneReplays(keep: number) {
  if (keep <= 0) return;
  const all = await listReplays();
  const old = all.filter((m) => !m.starred).slice(Math.max(0, keep));
  await deleteReplays(old.map((m) => m.id));
}

/* a .tbreplay file from somewhere else */
export async function importReplay(file: ArrayBuffer, keep: number, name = '') {
  const replay = await Replay.open(file);
  const title = name.replace(/\.tbreplay$/i, '').slice(0, 60);
  /* imports count as starred so auto-delete doesn't take them straight back out */
  const meta = await saveReplay(new Uint8Array(file), replay.header, replay.init.map, keep, { title, starred: true });
  return meta.id;
}

export async function downloadReplay(m: ReplayMeta) {
  const own = await getReplayFile(m.id);
  if (!own) return;
  /* (a file to move elsewhere: without its ability state only when that alone makes it too big for an import to open,
     game/replayStrip.ts DOWNLOAD_LIMITS; no byte cap, as importReplay has none) */
  const strip = await import('./replayStrip');
  const file = (await strip.outgoingReplay(new Uint8Array(own), strip.DOWNLOAD_LIMITS)).file;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([file as BlobPart], { type: 'application/octet-stream' }));
  const day = new Date(m.date).toISOString().slice(0, 10);
  const base = (m.title || `${m.mapName} ${day}`).replace(/[^\w .-]+/g, '').trim().replace(/\s+/g, '-') || 'replay';
  a.download = `${base}${REPLAY_EXT}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`);
