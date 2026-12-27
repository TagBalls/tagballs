import type { HostHealth } from './hostPick';
import { rustHealthWhy } from './rustTest';
import { tlsTakes } from '../shared/directTls';
import { isRegion, type Region } from './regions';
import { RUST_MAP } from './rustCustom';
import { hangFullWhy } from './roomPlace';
import type { PlaceGate } from '../shared/capacity';
import { BUILTIN_BY_ID, rotationFor, type Queue } from '../shared/maps';

/* the lines tb-rooms plays (TB_QUEUE): Capture the flag's (both flag kinds on its 24 maps, server-rs m6b) */
/* (and Duel's, TB_QUEUE=duel: its own process pair beside the ctf pair, e.g. ports 8892/8893; a proc entry names its
   "line", the share names it, and the process must say in /healthz which line it plays: rustProcWhy) */
/* (and Ranked Eggball's, TB_QUEUE=egg6: 6 v 6 on stadium and barnyard, its bots on the brain, its own pair, 8894/8895;
   its rooms are Eggball rooms: rustLineMode) */
/* (and Knockout's, TB_QUEUE=knock: 4 a side on Halo, Erosion and Atolls, unranked, its bots on the brain, its own pair,
   8904/8905; its rooms are Knockout rooms) */
/* (and Boostball's, TB_QUEUE=boost: 3 a side on Skyvault, unranked, a home-mode line whose vote's alternate card is a
   flag map, its bots on the brain, its own pair, 8902/8903; its rooms are mini-game rooms, as a Node room lists one) */
/* (and casual Eggball's, TB_QUEUE=egg: 6 a side on the six Eggball maps, unranked, a home-mode line whose vote's
   alternate card is a flag map, its bots on the brain, its own pair, 8900/8901; its rooms are Eggball rooms) */
/* (and the Mini-games line, TB_QUEUE=mini: unranked, the plain vote over the line's games (each seating its own size),
   a room opening on the game a join asked for (?map=, worker.ts rustMiniAsk), its bots on the brain, its own pair,
   8908/8909; its rooms are mini-game rooms) */
/* (and the OFM line, TB_QUEUE=ofm: 1 v 1 on OFM's maps, won by hold time, ranked as OFM, a leaver's forfeit, a lone
   player's bot while bots fill seats, its own pair, 8906/8907; its rooms are flag rooms) */
/* (and the Gravity line, TB_QUEUE=gravity: Quick Play's side-view gravity games, 4 a side on Freefall, unranked, its
   bots on the brain, its own pair, 8910/8911; its rooms are flag rooms on a gravity map. A place offers it only once
   its process for it has answered: rustBackup.ts BACKUP_LINE_HEARD) */
export const RUST_LINES: readonly string[] = ['ctf', 'duel', 'egg6', 'knock', 'boost', 'egg', 'mini', 'ofm', 'gravity'];
/* a Mini-games join's asked game (worker.ts askedMap) a Rust room of the line opens on: a built-in mini-game map of a
   game tb-rooms plays (mini.rs GAMES, rustCustom.ts RUST_MAP.miniGames), which the line's base carries in its catalog
   (trace-record.ts ROTATION=mini); another goes to Node */
export const rustMiniAsk = (id: string) => BUILTIN_BY_ID[id]?.mode === 'mini' && RUST_MAP.miniGames.includes(BUILTIN_BY_ID[id].mini ?? '');
/* a map asked for that a new Rust room of this line opens on (its name ends _<map>, net.rs): a Mini-games join's asked
   game (rustMiniAsk), or for a group's public game a map of the line's own rotation, which the line's base carries in
   its catalog (trace-record.ts ROTATION); another stays off Rust (shared/tsRoomOffLive.ts BACKUP_MAP_ASK) */
export const rustMapAsk = (line: string, id: string) => (line === 'mini' ? rustMiniAsk(id) : !!BUILTIN_BY_ID[id] && (rotationFor(line as Queue) as readonly string[]).includes(id));
/* the mode a new Rust room of this line is listed with until its first report says (the Games list, a join's room) */
export const rustLineMode = (line: string): 'ctf' | 'egg' | 'knock' | 'mini' => (line === 'egg6' || line === 'egg' ? 'egg' : line === 'knock' ? 'knock' : line === 'boost' || line === 'mini' ? 'mini' : 'ctf');
/* every kind the setting may name, and the ones whose stage has come */
const RUST_KINDS = ['public', 'group', 'merge', 'ranked', 'custom', 'cup', 'scrim', 'hang', 'sandbox', 'group-lobby', 'playtest', 'endless', 'challenge'] as const;
export type RustKind = (typeof RUST_KINDS)[number];
export const RUST_KINDS_READY: readonly RustKind[] = ['public', 'merge', 'ranked', 'group', 'custom', 'cup', 'scrim', 'hang', 'sandbox', 'group-lobby', 'playtest', 'endless', 'challenge'];
/* (the /healthz feat of a build that plays a group playtest's room: playtest.rs) */
export const RUST_FEAT_PLAYTEST = 'playtest';
/* (the /healthz feat of a build whose group games take World's live calls and play the map queue: grouplive.rs) */
export const RUST_FEAT_GROUP_LIVE = 'group-live';
const RUST_COUNT_FEATS: readonly string[] = ['records', 'ranked'];
/* the host paths a counted Rust room may call beyond the test room's (rustTest.ts RUST_HOST_PATHS), each naming its
   room (?room=): World checks the room is a Rust room it placed whose process counts (worker.ts rustCountWhy). Also a
   moderator's action in the game and a player's report to staff (staff-action, mod-call: server-rs m10), which write
   the staff log, mutes, bans and calls the same way. And a passed skip vote's report (test-skip: maptests.ts counts a
   trial map's skips, builtinRemoved.ts a built-in's skip rate; server-rs rotations.rs). */
export const RUST_COUNT_PATHS: ReadonlySet<string> = new Set(['record', 'golden', 'thumb', 'clap', 'fun-use', 'taunt-pay', 'taunt-refund', 'wait-seat', 'staff-action', 'mod-call', 'test-skip', 'scrim-noshow', 'run', 'clear', 'endless', 'challenge', 'ranked-sub', 'replay']);
const STAGED_READS: ReadonlySet<string> = new Set(['group-seat', 'scrim-seat']);
export const rustStagedRead = (path: string): boolean => STAGED_READS.has(path) || /^config\/[a-z0-9]{3,12}$/.test(path) || /^map\/[A-Za-z0-9_-]{1,80}$/.test(path);
/* World's gate on a counted write (worker.ts rustCountWhy): the process's last answer that came back is trusted this
   long (a slow or missed /healthz doesn't refuse writes; a process silent this long does) */
export const RUST_TRUST_MS = 10 * 60_000;
/* a process taken out of RUST_ROOMS still counts this long for the rooms it holds (games already running finish and
   count: a game is about 8 minutes, a room plays several in a row); setting its share to 0 is the way to stop new rooms */
export const RUST_GRACE_MS = 30 * 60_000;
/* a Rust room closed for its process's deploy: a redial by its name within this places it on Rust again (worker.ts
   rustBack; a page dials back within its seat hold, 15 s, or 60 s hidden) */
export const RUST_BACK_MS = 2 * 60_000;
/* for its first minute World waits up to RUST_REPORT_WAIT_MS for the first report of a room it doesn't know yet (its
   rooms list starts empty; rooms report at least every 20 s, reportPace.ts ROOM_BEAT_MS) instead of refusing that room's
   write */
export const RUST_START_WAIT_MS = 60_000;
export const RUST_REPORT_WAIT_MS = 22_000;
export const RUST_FIRST_READ_MS = 5_000;
/* how long one player's answer holds */
const RUST_STICKY_MS = 10 * 60_000;

export interface RustProc {
  url: string;
  port: number;
  id: string;
  line: string;
  /* finishing its games (a rolling deploy's old port, or a process being emptied): no new room and no Quick Play join
     goes there; its rooms play on and their games count as before */
  drain?: boolean;
  ops?: string;
  backup?: true;
}
export interface RustRoomsConf {
  regions: Partial<Record<Region, { procs: RustProc[]; share: Record<string, number>; auto?: { port: number; pairs: { ports: number[]; line: string }[] } }>>;
  kinds: RustKind[];
  waiting: string[];
  challengeFrom?: number;
}

const HOST_URL = /^wss?:\/\/[a-z0-9.-]+(:\d+)?$/;
const RUST_AUTO_PORTS: readonly number[] = [8890, 8891];
const RUST_AUTO_TLS_PORT = 8443;
const RUST_CADDY_PORT = 443;
const rustAutoPort = (auto: { port: number }, box: Pick<RustAutoBox, 'rustFront'>): number => (box.rustFront ? RUST_CADDY_PORT : auto.port);
const nodePort = (p: number) => p === 8790 || p === 8791 || (p >= 9790 && p <= 9805);

export function rustRoomsConf(raw: string | undefined): RustRoomsConf | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { regions?: unknown; kinds?: unknown; challengeFrom?: unknown };
    if (!o || typeof o !== 'object' || !o.regions || typeof o.regions !== 'object') return null;
    const regions: RustRoomsConf['regions'] = {};
    for (const [region, v] of Object.entries(o.regions as Record<string, unknown>)) {
      if (!isRegion(region) || !v || typeof v !== 'object') continue;
      const r = v as { procs?: unknown; share?: unknown };
      const procs: RustProc[] = [];
      /* each entry's ports: "ports": [a, b] (a deploy pair), or "port": p, read as the pair p and p^1 (server-rs's
         rolling deploy starts the new build on the free port of the pair); a port another entry names itself is that
         entry's (its drain mark), and an implied partner never takes a drain mark */
      const implied: RustProc[] = [];
      for (const p of Array.isArray(r.procs) ? r.procs.slice(0, 32) : []) {
        const q = (p ?? {}) as Record<string, unknown>;
        const url = typeof q.url === 'string' ? q.url.replace(/\/+$/, '') : '';
        const okPort = (n: number) => Number.isInteger(n) && n >= 1024 && n <= 65535 && !nodePort(n);
        const named = Array.isArray(q.ports) ? q.ports.slice(0, 2).map(Number) : [Number(q.port)];
        if (!HOST_URL.test(url) || !named.every(okPort)) continue;
        const first = (/^wss?:\/\/([^/:.]+)/.exec(url)?.[1] ?? '').replace(/[^a-z0-9-]/g, '').slice(0, 16);
        const id = typeof q.id === 'string' && /^[a-z0-9-]{1,16}$/.test(q.id) ? q.id : first;
        const line = typeof q.line === 'string' ? q.line : 'ctf';
        if (!id || !RUST_LINES.includes(line)) continue;
        for (const port of named) if (!procs.some((x) => x.id === id && x.port === port)) procs.push({ url, port, id, line, ...(q.drain === true ? { drain: true } : {}) });
        if (named.length === 1 && okPort(named[0] ^ 1)) implied.push({ url, port: named[0] ^ 1, id, line });
      }
      for (const x of implied) if (procs.length < 64 && !procs.some((y) => y.id === x.id && y.port === x.port)) procs.push(x);
      const share: Record<string, number> = {};
      for (const [line, s] of Object.entries(r.share && typeof r.share === 'object' ? (r.share as Record<string, unknown>) : {})) {
        const n = typeof s === 'number' && Number.isFinite(s) ? Math.round(Math.max(0, Math.min(100, s)) * 100) / 100 : 0;
        if (RUST_LINES.includes(line) && n > 0) share[line] = n;
      }
      /* ("auto": true, or {"port": n} for a front on another port, and "pairs": [{"ports": [a, b], "line": l}, ...] for
         the process pairs each server runs: default the ctf pair 8890/8891) */
      const ao = r as { auto?: unknown };
      const aobj = ao.auto && typeof ao.auto === 'object' ? (ao.auto as { port?: unknown; pairs?: unknown }) : null;
      const ap = ao.auto === true ? RUST_AUTO_TLS_PORT : aobj ? (aobj.port === undefined ? RUST_AUTO_TLS_PORT : Number(aobj.port)) : NaN;
      const okAuto = (n: number) => Number.isInteger(n) && n >= 1024 && n <= 65535 && !nodePort(n);
      const pairs: { ports: number[]; line: string }[] = [];
      for (const x of aobj && Array.isArray(aobj.pairs) ? aobj.pairs.slice(0, 16) : []) {
        if (pairs.length >= RUST_LINES.length) break;
        const q = (x ?? {}) as { ports?: unknown; line?: unknown };
        const ports = Array.isArray(q.ports) ? q.ports.slice(0, 2).map(Number) : [];
        const line = typeof q.line === 'string' ? q.line : 'ctf';
        if (ports.length && ports.every(okAuto) && RUST_LINES.includes(line) && !pairs.some((y) => y.ports.some((z) => ports.includes(z)))) pairs.push({ ports, line });
      }
      const auto = Number.isInteger(ap) && ap >= 1 && ap <= 65535 && !nodePort(ap) ? { port: ap, pairs: pairs.length ? pairs : [{ ports: [...RUST_AUTO_PORTS], line: 'ctf' }] } : null;
      if (procs.length || auto) regions[region] = { procs, share, ...(auto ? { auto } : {}) };
    }
    nameOps(regions);
    const asked = Array.isArray(o.kinds) ? o.kinds.filter((k): k is string => typeof k === 'string').slice(0, 16) : ['public'];
    return {
      regions,
      kinds: RUST_KINDS_READY.filter((k) => asked.includes(k)),
      waiting: asked.filter((k) => !(RUST_KINDS_READY as readonly string[]).includes(k)),
      ...(Number.isInteger(o.challengeFrom) && (o.challengeFrom as number) > 0 ? { challengeFrom: o.challengeFrom as number } : {}),
    };
  } catch {
    return null;
  }
}

function nameOps(regions: RustRoomsConf['regions']) {
  const all = Object.values(regions).flatMap((v) => v!.procs);
  const n = new Map<string, number>();
  for (const p of all) n.set(p.id, (n.get(p.id) ?? 0) + 1);
  for (const p of all) if (n.get(p.id)! > 1) p.ops = `${p.id.slice(0, 10)}-r${p.port}`;
}

const JOIN_MEMO_LIVE = true;
let memo = JOIN_MEMO_LIVE;
/* (the switch as it stands; a test sets it to run old and new in one process) */
export const joinMemo = (on?: boolean): boolean => (on === undefined ? memo : (memo = on));
let setRaw: string | undefined | null = null;
let setOk = false;
/* whether RUST_ROOMS reads as a setting (rustRoomsConf not null), kept for the last value asked */
export function rustRoomsSet(raw: string | undefined): boolean {
  if (!memo) return !!rustRoomsConf(raw);
  if (raw !== setRaw) {
    setOk = !!rustRoomsConf(raw);
    setRaw = raw;
  }
  return setOk;
}

interface RustAutoBox {
  id: string;
  region: string;
  name: string;
  draining: boolean;
  rustFront?: boolean;
}
export function rustWithAuto(c: RustRoomsConf, boxes: readonly RustAutoBox[]): RustRoomsConf {
  if (!Object.values(c.regions).some((v) => v?.auto)) return c;
  const regions: RustRoomsConf['regions'] = {};
  const named = new Set(Object.values(c.regions).flatMap((x) => x!.procs.map((p) => p.id)));
  for (const [region, v] of Object.entries(c.regions) as [Region, NonNullable<RustRoomsConf['regions'][Region]>][]) {
    const procs = v.procs.map((p) => {
      const q: RustProc = { ...p };
      delete q.ops;
      return q;
    });
    if (v.auto) {
      for (const b of boxes) {
        const url = `wss://${b.name}:${rustAutoPort(v.auto, b)}`;
        if (b.region !== region || named.has(b.id) || !/^[a-z0-9-]{1,16}$/.test(b.id) || !HOST_URL.test(url)) continue;
        if (procs.length >= 128) break;
        for (const pair of v.auto.pairs) for (const port of pair.ports) procs.push({ url, port, id: b.id, line: pair.line, ...(b.draining ? { drain: true } : {}) });
      }
    }
    regions[region] = { ...v, procs };
  }
  nameOps(regions);
  return { ...c, regions };
}

/* the percent of new rooms of this line in this region that may go to Rust (0: none) */
export function rustShare(c: RustRoomsConf | null, region: string, line: string): number {
  if (!c || !isRegion(region)) return 0;
  return c.regions[region]?.share[line] ?? 0;
}
/* the processes of that region playing that line */
export const rustProcs = (c: RustRoomsConf | null, region: string, line: string): RustProc[] => (c && isRegion(region) ? (c.regions[region]?.procs ?? []).filter((p) => p.line === line && !p.drain && !p.backup) : []);
const allOf = new WeakMap<RustRoomsConf, readonly (RustProc & { region: Region })[]>();
const byHostPort = new WeakMap<RustRoomsConf, Map<string, RustProc & { region: Region }>>();
const byBase = new WeakMap<RustRoomsConf, Map<string, RustProc & { region: Region }>>();
const byIdPort = new WeakMap<RustRoomsConf, Map<string, Map<number, RustProc & { region: Region }>>>();
export const rustAllProcs = (c: RustRoomsConf | null): readonly (RustProc & { region: Region })[] => {
  if (!c) return [];
  let all = allOf.get(c);
  if (!all) allOf.set(c, (all = Object.entries(c.regions).flatMap(([region, v]) => v!.procs.map((p) => ({ ...p, region: region as Region })))));
  return all;
};
/* the process's address: joins go to <base>/ws, World asks <base>/healthz */
/* (made once per process object: a conf's processes are never changed in place, and World asks it several times a
   room on every join; a caller's own object literal is made again only if it is new) */
const baseOf = new WeakMap<RustProc, string>();
export const rustProcBase = (p: RustProc): string => {
  if (!memo) return `${p.url}/p/${p.port}`;
  let b = baseOf.get(p);
  if (b === undefined) baseOf.set(p, (b = `${p.url}/p/${p.port}`));
  return b;
};
/* its id and port, `${id}:${port}`: World's key for a process's runs and the rooms it held (worker.ts procGen, rustSeen) */
const keyOf = new WeakMap<RustProc, string>();
export const rustProcKey = (p: RustProc): string => {
  if (!memo) return `${p.id}:${p.port}`;
  let k = keyOf.get(p);
  if (k === undefined) keyOf.set(p, (k = `${p.id}:${p.port}`));
  return k;
};
export const rustProcOpsId = (p: RustProc) => p.ops ?? `${p.id}-rust`.slice(0, 16);
/* the process a room reports from: its HOST_ID and port */
/* (the first process with that id and port, as a find over rustAllProcs, from an index) */
export const rustProcOf = (c: RustRoomsConf | null, host: unknown, port: unknown): (RustProc & { region: Region }) | null => {
  if (!c || typeof host !== 'string' || typeof port !== 'number') return null;
  if (memo) {
    let ids = byIdPort.get(c);
    if (!ids) {
      byIdPort.set(c, (ids = new Map()));
      for (const p of rustAllProcs(c)) {
        if (typeof p.id !== 'string' || typeof p.port !== 'number') continue;
        let ports = ids.get(p.id);
        if (!ports) ids.set(p.id, (ports = new Map()));
        if (!ports.has(p.port)) ports.set(p.port, p);
      }
    }
    return ids.get(host)?.get(port) ?? null;
  }
  let m = byHostPort.get(c);
  if (!m) {
    byHostPort.set(c, (m = new Map()));
    for (const p of rustAllProcs(c)) if (typeof p.id === 'string' && typeof p.port === 'number' && !m.has(`${p.id}\n${p.port}`)) m.set(`${p.id}\n${p.port}`, p);
  }
  return m.get(`${host}\n${port}`) ?? null;
};
/* the first process whose address is `base` (rustProcBase), from an index */
export const rustProcByBase = (c: RustRoomsConf | null, base: string): (RustProc & { region: Region }) | null => {
  if (!c) return null;
  let m = byBase.get(c);
  if (!m) {
    byBase.set(c, (m = new Map()));
    for (const p of rustAllProcs(c)) if (!m.has(rustProcBase(p))) m.set(rustProcBase(p), p);
  }
  return m.get(base) ?? null;
};

/* 32-bit FNV-1a */
function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
/* does this join's new room go to Rust: the same player, region and line in one RUST_STICKY_MS window answers the same */
export function rustTakes(share: number, who: string, region: string, line: string, now: number): boolean {
  if (!(share > 0)) return false;
  if (share >= 100) return true;
  return fnv(`${who}|${region}|${line}|${Math.floor(now / RUST_STICKY_MS)}`) % 10_000 < Math.round(share * 100);
}

/* the features a process says it has that counting needs and it lacks, by name (m7, m8) */
export function rustMissing(h: Pick<HostHealth, 'feats'>): string[] {
  return RUST_COUNT_FEATS.filter((f) => !(h.feats ?? []).includes(f));
}
const MISSING_WHY: Record<string, string> = { records: 'it does not record games yet (server-rs m7)', ranked: 'it does not rate games yet (server-rs m8)' };
export const rustMissingWhy = (m: string[]) => m.map((f) => MISSING_WHY[f] ?? `it lacks ${f}`).join('; ');

/* World's check of one process for a new room (the test room's rule, rustTest.ts rustHealthWhy, plus counting and its
   own sends since its last answer). null: it may take it, else why */
/* (o.keep: rooms left free for public games, a custom game's roomPlace.ts CUSTOM_KEEP; o.feats: what the process must
   name in /healthz `feats` beyond counting, a custom game's: rustCustom.ts rustCustomNeeds) */
/* (hang: a home or Hangout room, only while more than half the limit is free, roomPlace.ts hangFullWhy) */
export function rustProcWhy(h: HostHealth, p: RustProc, proto: number, sent: number, o: { keep?: number; feats?: readonly string[]; hang?: boolean } = {}): string | null {
  const bad = rustHealthWhy(h, { port: p.port }, proto, true);
  if (bad) return bad.log;
  if (!p.backup && h.tls && !tlsTakes(h, h.at)) return 'its own TLS port does not take players now';
  /* (the line it plays, from its /healthz "line": a Duel process must say so; a ctf process that says nothing is one
     built before the field, playing ctf) */
  if (h.line ? h.line !== p.line : p.line !== 'ctf') return h.line ? `it plays ${h.line}, not ${p.line}` : `it does not say it plays ${p.line}`;
  if (h.max !== null && h.rooms + sent >= h.max) return 'full';
  if (o.keep && h.max !== null && h.rooms + sent >= h.max - o.keep) return `its last ${o.keep} rooms are kept for public games`;
  if (o.hang) {
    const why = hangFullWhy(h.rooms + sent, h.max);
    if (why) return why;
  }
  const missing = rustMissing(h);
  if (missing.length) return rustMissingWhy(missing);
  const lacks = (o.feats ?? []).filter((f) => !(h.feats ?? []).includes(f));
  /* (custom-clears: the editor's Test game, whose clear counts toward publishing, rustCustom.ts rustTestGameClears) */
  if (lacks.length) return lacks.includes('custom') ? 'it does not play custom games yet (server-rs custom.rs)' : `its build does not play ${lacks.join(', ')} yet${lacks.includes('custom-clears') ? ' (an editor test game: its clear counts toward publishing only on a server that reports clears)' : ''}`;
  return null;
}

/* Rust processes' capacity, apart from the Node processes' (hostPick.ts HostPicker.sent): rooms sent to each since its
   last answer, so a burst spreads and never overfills it */
export class RustSent {
  private sent = new Map<string, { at: number; n: number }>();
  of(h: HostHealth): number {
    const s = this.sent.get(h.url);
    return s && s.at === h.at ? s.n : 0;
  }
  add(h: HostHealth) {
    this.sent.set(h.url, { at: h.at, n: this.of(h) + 1 });
  }
}

/* the process for a new room among those answered: the fewest rooms that passes the gate, or why none */
/* (o.gate: CAPACITY_WEIGHTED on, shared/capacity.ts: each candidate that passes today's gate is also asked its server's
   weighted gate; refused there, it is out with why; of the rest the least loaded server wins (its share after the room;
   a server the rule falls back on, an older build, goes by rooms over its limit), then the fewest rooms. Without
   o.gate this is exactly the rule above) */
export function rustChoose(cands: { p: RustProc; h: HostHealth }[], proto: number, sent: RustSent, o: { keep?: number; feats?: readonly string[]; hang?: boolean; gate?: (p: RustProc, h: HostHealth) => PlaceGate | null } = {}): { p: RustProc; h: HostHealth } | { why: string } {
  if (o.gate) return rustChooseWeighted(cands, proto, sent, o, o.gate);
  const whys: string[] = [];
  let best: { p: RustProc; h: HostHealth } | null = null;
  for (const c of cands) {
    const why = rustProcWhy(c.h, c.p, proto, sent.of(c.h), o);
    if (why) whys.push(`${rustProcOpsId(c.p)}: ${why}`);
    else if (!best || c.h.rooms + sent.of(c.h) < best.h.rooms + sent.of(best.h)) best = c;
  }
  if (!best) return { why: whys.join('; ') || 'no Rust process' };
  sent.add(best.h);
  return best;
}
function rustChooseWeighted(cands: { p: RustProc; h: HostHealth }[], proto: number, sent: RustSent, o: { keep?: number; feats?: readonly string[]; hang?: boolean }, gate: (p: RustProc, h: HostHealth) => PlaceGate | null): { p: RustProc; h: HostHealth } | { why: string } {
  const whys: string[] = [];
  let best: { c: { p: RustProc; h: HostHealth }; share: number; rooms: number } | null = null;
  for (const c of cands) {
    const why = rustProcWhy(c.h, c.p, proto, sent.of(c.h), o);
    if (why) {
      whys.push(`${rustProcOpsId(c.p)}: ${why}`);
      continue;
    }
    const g = gate(c.p, c.h);
    if (g && 'ok' in g && !g.ok) {
      whys.push(`${rustProcOpsId(c.p)}: ${g.why}`);
      continue;
    }
    const rooms = c.h.rooms + sent.of(c.h);
    const share = g && 'ok' in g ? g.share : c.h.max ? (rooms + 1) / c.h.max : 1;
    if (!best || share < best.share || (share === best.share && rooms < best.rooms)) best = { c, share, rooms };
  }
  if (!best) return { why: whys.join('; ') || 'no Rust process' };
  sent.add(best.c.h);
  return best.c;
}
