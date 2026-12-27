import { R_FRAME, R_MSG, RecReader, skipFrameBalls, writeMsgRec, ByteWriter } from './replayFrame';

/* The end result's keys the room sends everyone (records.rs: the result before each person's own keys are added, and
   `rates` and `game` to all). Everything else is left out, including keys added later, until they are listed here. */
const PUBLIC_END_KEYS: readonly string[] = ['winner', 'score', 'teams', 'score34', 'players', 'nextMapName', 'vote', 'rates', 'thumbs', 'claps', 'game', 'mode', 'party', 'endless'];
const PUBLIC_END = new Set(PUBLIC_END_KEYS);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/* The end result without anything only its receiver was sent (an Endless run's `saved`: your best, your place and each
   account's XP). The same object when there is nothing to take out. */
function publicEnd<T>(r: T): T {
  if (!isObj(r)) return {} as T;
  const endless = r.endless;
  const dropSaved = isObj(endless) && 'saved' in endless;
  if (!dropSaved && Object.keys(r).every((k) => PUBLIC_END.has(k))) return r;
  const out: Obj = {};
  for (const k of Object.keys(r)) if (PUBLIC_END.has(k)) out[k] = r[k];
  if (dropSaved) {
    const { saved: _s, ...rest } = endless as Obj;
    out.endless = rest;
  }
  return out as T;
}

/* What a private room's id reads as in a replay: the room sets a private game's id to its join code (server-rs custom.rs
   custom_info, the worker's directory; the join link is /g/<code>). A replay uses the id only as a key (mode banner,
   seat lines), never to join, and a private id is never `pub-`. */
export const PRIVATE_ROOM_ID = 'private';

/* A room's info without its join code (a private room's; public rooms have none), as its code or as its id, or a
   password (rooms never send one; a file made by hand might). The same object when there is nothing to take out. */
function publicRoom<T>(room: T): T {
  if (!isObj(room)) return room;
  const code = room.code !== undefined && room.code !== null;
  /* (a room with no id is left without one: a clean file goes out byte for byte) */
  const hidId = room.id !== undefined && room.id !== null && room.id !== PRIVATE_ROOM_ID && (room.private === true || (code && room.id === room.code));
  const pw = isObj(room.settings) && 'password' in room.settings;
  if (!code && !pw && !hidId) return room;
  const out: Obj = { ...room };
  if (code) out.code = null;
  if (hidId) out.id = PRIVATE_ROOM_ID;
  if (pw) {
    const { password: _p, ...s } = room.settings as Obj;
    out.settings = s;
  }
  return out as T;
}

/* A message as a replay keeps it: the same object when nothing in it is private, else a copy without it (never
   changed in place: the page's end screen reads the same message). */
export function publicMsg<T>(m: T): T {
  if (!isObj(m)) return m;
  if (m.t === 'end') {
    const result = publicEnd(m.result);
    return result === m.result ? m : ({ ...m, result } as T);
  }
  if (m.t === 'init' || m.t === 'room') {
    const room = publicRoom(m.room);
    return room === m.room ? m : ({ ...m, room } as T);
  }
  return m;
}

const dec = new TextDecoder();

/* A file's record stream (gunzipped) with every message as publicMsg keeps it: frames and clean messages copied byte
   for byte, in order. Messages are judged as the viewer parses them (the same decoder and JSON.parse), so an escaped or
   repeated key reads here as it reads there. A tail that does not read (cut off, not JSON) goes, as the viewer stops
   there. Returns null when nothing changed (the caller keeps its bytes), else the new stream and how many messages
   were rewritten. */
export function publicRecords(raw: Uint8Array, version: number): { raw: Uint8Array; scrubbed: number; cut: boolean } | null {
  const r = new RecReader(raw), flags = new Map<number, number>();
  const parts: Uint8Array[] = [];
  let from = 0, scrubbed = 0, cut = false, whole = 0;
  try {
    while (!r.done) {
      const start = r.o;
      const kind = r.u8();
      if (kind === R_FRAME) {
        r.varint();
        skipFrameBalls(r, version, flags);
      } else if (kind === R_MSG) {
        const tick = r.varint();
        const m = JSON.parse(dec.decode(r.bytes(r.varint())));
        const p = publicMsg(m);
        if (p !== m) {
          parts.push(raw.subarray(from, start));
          const w = new ByteWriter();
          writeMsgRec(w, tick, JSON.stringify(p));
          parts.push(w.take());
          from = r.o;
          scrubbed++;
        }
      } else throw new Error(`record ${kind}`);
      whole = r.o;
    }
  } catch {
    cut = true;
  }
  if (!scrubbed && !cut) return null;
  /* (up to the last record that reads in full) */
  if (from < whole) parts.push(raw.subarray(from, whole));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return { raw: out, scrubbed, cut };
}
