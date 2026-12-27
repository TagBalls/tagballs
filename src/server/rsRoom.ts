/* The Rust room in the browser (W2 of one engine; switch shared/rustSimLive.ts, off): a plain Practice game on the
   Rust room (server-rs, the room the Dedicated servers run) compiled to WebAssembly (room-wasm/, room_rs.wasm:
   rsRoomSource.ts), behind room-wasm/src/lib.rs's boundary.
   - RsRoom: one room on one instance of the module. Its people connect as a socket would (server-rs session.rs: the
     same inputs, wire hello, ping, init and per-page messages and snapshots a Dedicated room's sockets get), so the
     page's GameClient, prediction included, can't tell it from the TypeScript room. Its bots think in the Rust brain in
     the same instance, always: a game the brain's gate refuses is played worse by it (the degrade, server-rs
     brain_rs/degrade.rs, `brainDegrade` at open), never by TypeScript bots (TS-OFF stage 5's patch 93).
   - RsHost: what GameHost does for a local room, on an RsRoom: the 60 Hz loop, a player's connection (who they are,
     their init, every tick's frames), the page's checks after every tick.
   - rsRoomFor: the per-game pick. The module is fetched when the room is made (never on page load). The Rust room
     plays when it is in within RS_WAIT_MS and plays the game's map and settings (the site's gate: rustCustom.ts
     rustCustomNeeds, its features against the module's own, net.rs FEATS); else the TypeScript room, made as before.
   The room's base (Room::from_map's: the game's settings and constants) is made in the module (rsBaseFor); reading it
   from a TypeScript room made for the game (rsBaseOf, rsRoomFor) is in rsBaseTs.ts, so this file reaches no engine. */
import type { MapDef } from '../shared/map';
import type { UserLite } from './hostTypes';
import { TICK_RATE } from '../shared/constants';
import { rustDegrade, degradeLine, FLOOR_GAP_COPY } from './rustCustom';
import { roomRsFailed, roomRsModule, roomRsReady, roomRsRetry, roomRsStage, roomRsWantSpace, rulesWantSpace } from './rsRoomSource';
import { pathRsRoomModule } from './pathRsSource';
import { instanceNow } from './wasmInstance';

interface RoomRsExports {
  memory: WebAssembly.Memory;
  room_buf(n: number): number;
  room_out(): number;
  room_out_len(): number;
  room_feats(): number;
  room_open(seed: number, bots: number): number;
  room_close(): void;
  room_now(ms: number): void;
  room_day(ms: number): void;
  room_connect(): number;
  room_in(conn: number, op: number): number;
  room_take(conn: number): number;
  room_disconnect(conn: number): void;
  room_step(): number;
  room_tick(): number;
  room_brain_out(): number;
  room_brain_heard(): void;
  room_brain_ready(up: number): void;
  room_brain_where(): number;
  room_brain_now(): void;
  room_hook(): number;
  room_act(): number;
  room_peek(): number;
  room_balls(): number;
  room_msgs(viewer: number): number;
  room_snap(viewer: number): number;
  room_add_bot(team: number): number;
  room_host(conn: number): number;
  room_pid(conn: number): number;
  room_hold(conn: number): void;
  room_map_asks(): number;
  room_map(n: number): void;
  room_save(now: number, whole: number): number;
  room_map_id(): number;
  room_load(now: number): number;
  /* (a module from before the base was made in it has none: rsBaseFor) */
  room_base?(): number;
}

export interface RsWho {
  user?: UserLite | null;
  name?: string;
  gid?: string;
  spectate?: boolean;
  pw?: string;
  ip?: string;
  seat?: Record<string, unknown> | null;
  group?: string;
  host?: boolean;
}

/* A scenario's rules for the room (server-rs scenario.rs), the editor's Play here: people's start point [x, y, layer]
   (else the room's spawn, else `fallback`), the team you play on, the bots by the toggle */
export interface RsScenario {
  spawn: [number, number, number?] | null;
  fallback: [number, number] | null;
  team: number;
  fill: 'none' | 'other' | 'both';
  /* the Fitting room (in place of the above): your team, the practice balls' spots and names, the bump that pops one
     and their grace after coming back (ticks), what you try on */
  fit?: { team: number; spots: [number, number][]; names: string[]; bump: number; grace: number; look: object };
  /* the Sandbox (in place of the above): your team, the panel's bots (their level is the room's), "can't pop" */
  sb?: { team: number; bots: { on: boolean; red: number; blue: number; mode: string }; invincible: boolean };
  /* the tutorial (the room's own spawns and bots otherwise): whether its bot thinks now */
  tut?: { on: boolean };
}
/* a scenario's call between steps (room-wasm room_act) */
export type RsAct =
  | { a: 'team'; team: number }
  | { a: 'balance' }
  | { a: 'edit'; map: MapDef }
  | { a: 'go' }
  /* (dev and tests only: the game over now, as a TypeScript room's endGame(): game/localCore.ts's window.__localRoom) */
  | { a: 'end' }
  /* (the Fitting room's, server-rs scenario.rs fit_act) */
  | { a: 'look'; look: object }
  | { a: 'fitTeam'; team: number }
  | { a: 'pop' | 'respawn' | 'celebrate' | 'honk' | 'reset' }
  | { a: 'emote'; e: string }
  /* (the Sandbox's, server-rs scenario.rs lsb_act) */
  | { a: 'sbBots'; bots: { on?: boolean; red?: number; blue?: number; level?: string; mode?: string } }
  | { a: 'sbTeam'; team: number }
  | { a: 'give'; kind: string }
  | { a: 'teleport'; x: number; y: number }
  | { a: 'rules'; rules: object }
  | { a: 'placeAt'; x: number; y: number; l: number }
  | { a: 'placeSoon'; at: [number, number, number?] | null }
  | { a: 'safe'; on: boolean }
  /* (the tutorial's, server-rs scenario.rs tut_act) */
  | { a: 'tutSetup'; drop: boolean }
  | { a: 'tutPlace'; id: number; x: number; y: number }
  | { a: 'tutSoon'; id: number }
  | { a: 'featNow'; i: number }
  | { a: 'tutBot'; on: boolean }
  | { a: 'tutSettings'; settings: { capLimit: number; mercy: number; timeLimitMin: number; botLevel: string } }
  | { a: 'tutStart' }
  /* (you placed at a speed: a page's test, a scenario's teleport) */
  | { a: 'place'; x: number; y: number; vx?: number; vy?: number };
/* what a scenario reads of the room (room-wasm room_peek) */
export interface RsPeek {
  tick: number;
  phase: number;
  flagLock: number;
  score: [number, number];
  botLevel: string;
  physics: number;
  /* the map's name now (a hosted game's check-in) */
  map?: string;
  /* (route, defense: a bot thinking in the instance's brain, the cell its route heads for and its role) */
  players: { id: number; name: string; bot: boolean; team: number; alive: boolean; x: number | null; y: number | null; l: number; carrying: number; keys: number; pu: number; puOn: string[]; spare: boolean; route?: number; defense?: boolean }[];
}
/* a ball as room_balls gives it (RsRoom.balls): peek's numbers; `placed`: x and y are its place (peek's x not null);
   `route` -1 and `defense` false unless a bot thinking in the instance's brain */
export interface RsBall {
  id: number;
  team: number;
  bot: boolean;
  alive: boolean;
  placed: boolean;
  x: number;
  y: number;
  l: number;
  carrying: number;
  keys: number;
  pu: number;
  route: number;
  defense: boolean;
  spare: boolean;
}
/* the Rust room's phases (server-rs room.rs PHASE_*) as the TypeScript room names them */
export const RS_PHASES = ['countdown', 'playing', 'overtime', 'ended', 'warmup'] as const;

const enc = new TextEncoder();
const dec = new TextDecoder();
/* What the module imports besides a panic's message: the C's wasi libc's stdio, entropy and exit (as brainRsLocal.ts
   answers the brain's module); anything else stops the instance, as a panic does */
const EBADF = 8, ENOSYS = 52;
const importsOf = (mod: WebAssembly.Module, panic: (p: number, n: number) => void) => {
  const out: Record<string, Record<string, unknown>> = {};
  for (const i of WebAssembly.Module.imports(mod)) {
    if (i.kind !== 'function') continue;
    const m = (out[i.module] ??= {});
    m[i.name] =
      i.module === 'env' && (i.name === 'room_panic' || i.name === 'brain_panic')
        ? panic
        : i.module === 'wasi_snapshot_preview1' && i.name.startsWith('fd_')
          ? () => EBADF
          : i.module === 'wasi_snapshot_preview1' && i.name === 'random_get'
            ? () => ENOSYS
            : () => {
                throw new Error(`room_rs: ${i.module}.${i.name} is not here`);
              };
  }
  return out;
};

/* a frame for a page: text, binary, or null (the room let it go: closed) */
type RsFrame = string | Uint8Array | null;

/* A local game as game/localCore.ts makes its room (GameHost.makeRoom, then the page's settings over the room's): what
   the module makes its base from (server-rs base.rs `game`) */
export interface RsGameSpec {
  map: MapDef;
  isPrivate: boolean;
  settings?: Record<string, unknown>;
  /* the room's name (Practice), its id (GameHost's: r1), code (a private game's: local) and region (local) */
  name: string;
  id: string;
  code: string | null;
  region?: string;
  seed?: number;
  t0?: number;
  /* a scenario's setup as data: the settings room.ts's constructor is given (the bot playtest's
     `new Room`), and a private game's rulesNow after the page's settings (game/localCore.ts setup) */
  asked?: Record<string, unknown>;
  rules?: Record<string, unknown>;
  /* the bot level policy on (a hosted game's room, as GameHost makes it: shared/botPolicyLive.ts), as rsBaseOf reads it */
  botPolicy?: boolean;
  /* a public game's end vote, as the TypeScript room's on the 'any' line draws it (game/localVote.ts) */
  vote?: RsLocalVote;
}
/* A public local game's end vote as data (game/localVote.ts; server-rs base.rs game `vote`): the home mode, its built-in
   rotations by saved-list key, the alternate card's rotation, the For fun lists (null: no For fun pick) and the
   built-in maps they name. This file never imports shared/maps: the page hands them in. */
export interface RsLocalVote {
  home: 'ctf' | 'egg' | 'boost';
  rotations: [string, string[]][];
  alt: string[];
  fun: { minis: [string, number | null][]; modes: [string, string][] } | null;
  maps: Record<string, MapDef>;
}
/* A local game's room as game/localCore.ts makes it (its spec): the page's settings with the scenario's over them, a
   private game's code 'local'. Here so the verifier (server/soloVerify.ts) makes Play alone's room the same way. */
export function localGameSpec(o: { map: MapDef; isPrivate: boolean; settings?: Record<string, unknown>; name: string }, rules?: Record<string, unknown>, vote?: RsLocalVote): RsGameSpec {
  return { map: o.map, isPrivate: o.isPrivate, settings: { ...o.settings }, ...(rules ? { rules } : {}), name: o.name, id: 'r1', code: o.isPrivate ? 'local' : null, region: 'local', ...(o.isPrivate || !vote ? {} : { vote }) };
}
let baseOf: { mod: WebAssembly.Module; x: RoomRsExports } | null = null;
/* The base made in the module from the map and the page's settings (server-rs base.rs `game`, room-wasm room_base):
   what rsBaseOf reads from a TypeScript room, with no TypeScript room made (server-rs/tools/base-check.sh proves the
   two equal). Null when the module can't make it (a module without room_base, a bad spec, a trap). */
export function rsBaseFor(mod: WebAssembly.Module, spec: RsGameSpec): Record<string, unknown> | null {
  if (baseOf?.mod !== mod) baseOf = { mod, x: instanceNow(mod, importsOf(mod, () => {}) as WebAssembly.Imports).exports as unknown as RoomRsExports };
  const x = baseOf.x;
  if (typeof x.room_base !== 'function') return null;
  try {
    const d = enc.encode(JSON.stringify(spec));
    /* (room_buf first: it may grow the memory, which detaches the old buffer) */
    const p = x.room_buf(d.byteLength);
    new Uint8Array(x.memory.buffer, p, d.byteLength).set(d);
    const n = x.room_base();
    return n ? (JSON.parse(dec.decode(new Uint8Array(x.memory.buffer, x.room_out(), n))) as Record<string, unknown>) : null;
  } catch (e) {
    /* (a trap stops the instance: a fresh one next time) */
    baseOf = null;
    console.warn('The Rust room could not make its base', e);
    return null;
  }
}

/* The site's gate for a game on this module: why the Rust room can't play it (null: it can). The same rows a custom
   game is sent to a Dedicated server by (rustCustom.ts rustCustomNeeds), each feature it needs named by the module
   (net.rs FEATS, room_feats). */
/* (a feat the module lacks with a strip in RUST_DEGRADE, rustCustom.ts, doesn't refuse: rsRoomDegrade gives the setup to
   open with, and what it plays without) */
export function rsRoomWhy(map: MapDef, settings: Record<string, unknown>, feats: readonly string[]): string | null {
  const n = rsRoomDegrade(map, settings, feats).needs;
  /* (the floor's gap is not this gate's to say: the module's own room refuses it in its constructor, room.rs room_gate,
     so no caller can open it and none can skip it; rsRoomForGame reads the refusal, RS_MAP_ENGINE) */
  if ('why' in n) return n.why === FLOOR_GAP_COPY ? null : n.why;
  const miss = n.feats.find((f) => !feats.includes(f));
  return miss ? `the module doesn't play ${miss}` : null;
}
/* the degrade before a refusal (MODES-PACK §0): the map and settings with what this module lacks taken off, and the lobby's
   lines for it ("Playing without hold to turn (needs a server update)") */
function rsRoomDegrade(map: MapDef, settings: Record<string, unknown>, feats: readonly string[]) {
  const d = rustDegrade({ map: map as never, settings: settings as never }, feats);
  return { map: d.setup.map as unknown as MapDef, settings: d.setup.settings as Record<string, unknown>, lines: d.without.map(degradeLine), needs: d.needs };
}

let featsOf: { mod: WebAssembly.Module; feats: string[] } | null = null;
/* the module's features (net.rs FEATS), read once per module */
export function rsFeats(mod: WebAssembly.Module): string[] {
  if (featsOf?.mod === mod) return featsOf.feats;
  const x = instanceNow(mod, importsOf(mod, () => {}) as WebAssembly.Imports).exports as unknown as RoomRsExports;
  const n = x.room_feats();
  const feats = JSON.parse(dec.decode(new Uint8Array(x.memory.buffer, x.room_out(), n))) as string[];
  featsOf = { mod, feats };
  return feats;
}

/* The module's room refused the map (room.rs room_gate: "map engine", this engine can't play it): thrown by RsRoom's
   constructor; rsRoomForGame gives null with RS_MAP_ENGINE as the why, and the page does not start the game */
export const RS_MAP_ENGINE = FLOOR_GAP_COPY;
export class RsMapEngine extends Error {
  constructor() {
    super(RS_MAP_ENGINE);
  }
}
/* whether a base made by the module (rsBaseFor) is the room's refusal: no room is opened on it */
export const rsBaseRefused = (base: Record<string, unknown> | null) => base?.refused === 'map engine';

/* One room on one instance of the module. A trap (a panic in Rust) leaves it stopped for good: every call throws. */
export class RsRoom {
  private x: RoomRsExports;
  panic = '';
  dead = false;
  brainMs = 0;
  /* messages the module put on the page's brain channel: none, since the module's brain plays every game (the degrade);
     if a build ever does, nothing thinks for them and the bots press no keys (tests, scripts/rs-local-brain-census.ts) */
  brainPageMsgs = 0;
  /* (tests only: the control's room, opened without the degrade, as a module before it) */
  static noDegrade = false;
  /* the base it opened from (a scenario reads the game's settings from it while no TypeScript room is made) */
  readonly base: Record<string, unknown>;

  /* `headless`: nobody will connect, and the page reads only said() and the events (the bot playtest): the room skips
     the players list, the scoreboard and the snapshot copy each tick (room-wasm room_open) */
  /* `maps` (hosted games): the page answers the room's custom map asks (mapAsks, mapAnswer), else "none" */
  constructor(private readonly mod: WebAssembly.Module, spec: { map: MapDef; base: Record<string, unknown>; name?: string; title?: string; region?: string; headless?: boolean; maps?: boolean }, o: { seed: number; bots?: boolean }) {
    this.base = spec.base;
    this.x = instanceNow(mod, importsOf(mod, (p, n) => void (this.panic = dec.decode(new Uint8Array(this.x.memory.buffer, p, n)))) as WebAssembly.Imports).exports as unknown as RoomRsExports;
    /* (its module answers tb.pathTo too: pathTo.ts) */
    pathRsRoomModule(mod);
    this.run(() => {
      /* (brainNow: the bots' brain answers inside its send, as a local TypeScript room's) */
      /* (brainDegrade: a game the module's brain refuses is played worse by it; no other brain is left to take it) */
      this.put(enc.encode(JSON.stringify({ teams: [], brainNow: true, rated: true, brainDegrade: !RsRoom.noDegrade, ...spec })));
      const r = this.x.room_open(o.seed >>> 0, o.bots === false ? 0 : 1);
      /* (-2: the room's own gate refused the map; the instance stays usable, no room in it) */
      if (r === -2) throw new RsMapEngine();
      if (r !== 0) throw new Error('room_rs: room_open refused the room');
    });
  }
  private run<T>(f: () => T): T {
    if (this.dead) throw new Error(`room_rs stopped: ${this.panic}`);
    try {
      return f();
    } catch (e) {
      this.dead = true;
      if (!this.panic) this.panic = String((e as Error)?.message ?? e);
      throw e;
    }
  }
  private put(d: Uint8Array) {
    const p = this.x.room_buf(d.byteLength);
    new Uint8Array(this.x.memory.buffer, p, d.byteLength).set(d);
  }
  private got(n: number) {
    return new Uint8Array(this.x.memory.buffer, this.x.room_out(), n).slice();
  }
  /* the page's clock for messages and joins */
  now(ms: number) {
    this.run(() => this.x.room_now(ms));
  }
  /* a person joining as a socket would ({user, name, team, spectate, key, gid}, and a hosted game's ip, pw, seat,
     group): {id} or {refused} (`need`: the password) */
  connect(j: { user?: UserLite | null; name?: string; team?: number; spectate?: boolean; key?: string; gid?: string; ip?: string; pw?: string; seat?: Record<string, unknown> | null; group?: string; owner?: boolean }): { id: number } | { refused: string; need?: 'password' } {
    return this.run(() => {
      this.put(enc.encode(JSON.stringify(j)));
      const id = this.x.room_connect();
      if (id > 0) return { id };
      if (id === -2) return { refused: dec.decode(this.got(this.x.room_out_len())), need: 'password' as const };
      return { refused: id === 0 ? dec.decode(this.got(this.x.room_out_len())) : 'bad message' };
    });
  }
  host(conn: number) {
    this.run(() => this.x.room_host(conn));
  }
  /* the ball a connection drives (0 none) */
  pid(conn: number): number {
    return this.run(() => this.x.room_pid(conn));
  }
  /* (hosted games) the page went without a goodbye: the seat held for it to come back (or let go: no key) */
  hold(conn: number) {
    this.run(() => this.x.room_hold(conn));
  }
  /* (hosted games, `maps` in the spec) the custom maps the room asked for since: [n, id] each */
  mapAsks(): [number, string][] {
    return this.run(() => JSON.parse(dec.decode(this.got(this.x.room_map_asks()))) as [number, string][]);
  }
  /* the answer to map ask n (null: none) */
  mapAnswer(n: number, def: MapDef | null) {
    this.run(() => {
      this.put(enc.encode(JSON.stringify(def)));
      this.x.room_map(n);
    });
  }
  /* (hosted games) the room's checkpoint for the next host: roomCheckpoint.ts's shape with v 2 and eng 'rs'; the map by
     its id when `builtIn` says it is a built-in one, else whole (checkpointOf's rule; the caller knows the built-in
     maps, so this file never imports them: vite.config.ts keeps shared/maps out of the game pages' first load) */
  save(now: number, builtIn: (id: string) => boolean): string {
    return this.run(() => {
      const id = dec.decode(this.got(this.x.room_map_id()));
      return dec.decode(this.got(this.x.room_save(now, builtIn(id) ? 0 : 1)));
    });
  }
  /* (hosted games) this room from a Rust room's checkpoint, each person coming back told `note`: whether it took it */
  load(cp: unknown, note: string | null, now: number): boolean {
    return this.run(() => {
      this.put(enc.encode(JSON.stringify({ cp, note })));
      return this.x.room_load(now) === 1;
    });
  }
  /* a frame from the page */
  input(conn: number, data: string | ArrayBuffer | Uint8Array) {
    this.run(() => {
      const text = typeof data === 'string';
      this.put(text ? enc.encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data));
      this.x.room_in(conn, text ? 1 : 2);
    });
  }
  /* the frames for that page since the last take */
  take(conn: number): RsFrame[] {
    const raw = this.run(() => this.got(this.x.room_take(conn)));
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const list: RsFrame[] = [];
    for (let k = 0; k < raw.length; ) {
      const op = raw[k], n = dv.getUint32(k + 1, true);
      const b = raw.subarray(k + 5, k + 5 + n);
      list.push(op === 1 ? dec.decode(b) : op === 2 ? b : null);
      k += 5 + n;
    }
    return list;
  }
  disconnect(conn: number) {
    this.run(() => this.x.room_disconnect(conn));
  }
  /* the scenario's rules (null: none), as data the room reads (room_hook) */
  hook(s: RsScenario | null) {
    this.run(() => {
      this.put(enc.encode(JSON.stringify(s)));
      if (this.x.room_hook() !== 1) throw new Error('room_rs: room_hook refused its JSON');
    });
  }
  /* a scenario's call between steps: whether the room did it */
  act(a: RsAct): boolean {
    return this.run(() => {
      this.put(enc.encode(JSON.stringify(a)));
      const n = this.x.room_act();
      return n > 0 && (JSON.parse(dec.decode(this.got(n))) as { ok: boolean }).ok;
    });
  }
  /* the site's gate for another map on this room (a live edit): why it can't play it, null when it can */
  why(map: MapDef, settings: Record<string, unknown>): string | null {
    return rsRoomWhy(map, settings, rsFeats(this.mod));
  }
  /* a bot on a team (its name the room's pick): its id, 0 none */
  addBot(team: number): number {
    return this.run(() => {
      this.x.room_buf(0);
      return this.x.room_add_bot(team);
    });
  }
  /* the last step's snapshot body for everyone (wire 1, as a TypeScript room's replay tap sees it) */
  body(): Uint8Array {
    return this.run(() => this.got(this.x.room_snap(0)));
  }
  /* the last step's text messages to everyone (a spectator's view), parsed */
  said(): { t: string; [k: string]: unknown }[] {
    const raw = this.run(() => dec.decode(this.got(this.x.room_msgs(0))));
    return raw ? raw.split('\n').map((l) => JSON.parse(l) as { t: string }) : [];
  }
  /* the room as a scenario reads it */
  peek(): RsPeek {
    return this.run(() => JSON.parse(dec.decode(this.got(this.x.room_peek()))) as RsPeek);
  }
  /* the balls and the flag lock as peek has them, read from bytes (room_balls: no JSON either way), into `into` (its
     records reused, so a page that reads them every other tick makes nothing new); the bot playtest's read */
  balls(into: RsBall[] = []): { tick: number; phase: number; flagLock: number; balls: RsBall[] } {
    return this.run(() => {
      const n = this.x.room_balls();
      const dv = new DataView(this.x.memory.buffer, this.x.room_out(), n);
      const tick = dv.getUint32(0, true), phase = dv.getUint8(4), flagLock = dv.getUint32(5, true), count = dv.getUint8(9);
      into.length = count;
      for (let k = 0, o = 10; k < count; k++, o += 36) {
        const f = dv.getUint8(o + 2);
        const b = (into[k] ??= { id: 0, team: 0, bot: false, alive: false, placed: false, x: 0, y: 0, l: 0, carrying: -1, keys: 0, pu: 0, route: -1, defense: false, spare: false });
        b.id = dv.getUint8(o);
        b.team = dv.getUint8(o + 1);
        b.bot = (f & 1) !== 0;
        b.placed = (f & 2) !== 0;
        b.defense = (f & 4) !== 0;
        b.spare = (f & 8) !== 0;
        b.alive = (f & 32) !== 0;
        b.carrying = dv.getInt32(o + 3, true);
        b.keys = dv.getUint32(o + 7, true);
        b.pu = dv.getUint32(o + 11, true);
        b.route = dv.getInt32(o + 15, true);
        b.l = dv.getUint8(o + 19);
        b.x = dv.getFloat64(o + 20, true);
        b.y = dv.getFloat64(o + 28, true);
      }
      return { tick, phase, flagLock, balls: into };
    });
  }
  /* a match's bot on a team, its name and level (ext: a sandboxed bot's ball, its keys lgAsk's): its id, 0 none */
  /* a match's phase (RS_PHASES' index) and score after a step */
  /* the match's end now (out of time in overtime, a forfeit) */
  /* a ball's state between steps (a Bot API side's think), as text; null when the ball isn't on the field */
  /* a ball's throw the way it aims (a Bot API side's answer) */
  /* what the room said while the match was set up goes nowhere (the TypeScript room's league replay started after it) */
  /* after each step: the tick play began, the division's orbs kept empty (LeagueMatch.step's emptyOrbs) */
  /* the two bots' scores as the game stops (leagueModes.ts modeScore) */
  /* one tick at the page's clock `ms` */
  step(ms: number): number {
    this.run(() => {
      this.x.room_now(ms);
      this.x.room_day(ms);
    });
    /* (the state to the bots' brain before the step: the Rust brain in the instance answers at once) */
    const b0 = performance.now();
    this.run(() => this.x.room_brain_now());
    if (this.x.room_brain_where() === 0) this.brainDrop();
    this.brainMs += performance.now() - b0;
    const tick = this.run(() => this.x.room_step());
    if (this.x.room_brain_where() === 0) this.brainDrop();
    return tick;
  }
  get tick() {
    return this.run(() => this.x.room_tick());
  }
    /* (room_brain_where 0: a module that handed its bots to the page's channel, which only a module without the degrade
     does. No TypeScript bots are left to answer: the messages are dropped, counted and said once, and the bots press
     no keys) */
  private brainDrop() {
    const raw = this.run(() => this.got(this.x.room_brain_out()));
    if (!raw.length) return;
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    let n = 0;
    for (let k = 0; k < raw.length; k += 5 + dv.getUint32(k + 1, true)) n++;
    if (!this.brainPageMsgs) console.warn('room_rs: the bots were handed to the page, which has no brain for them; they stand still');
    this.brainPageMsgs += n;
  }
  close() {
    if (!this.dead) this.x.room_close();
    this.dead = true;
  }
}

export const TICK_MS = 1000 / TICK_RATE;

/* a player's end of a local game, as game/localCore.ts SelfLink */
interface RsLink {
  deliver(data: string | Uint8Array): void;
  drop(): void;
}
/* the page side's handlers for that player (host.ts ConnHandlers) */
export interface RsHandlers {
  onMessage(d: string | ArrayBuffer | Uint8Array): void;
  onClose(): void;
}

/* What GameHost does for a local room, on an RsRoom: the 60 Hz loop (GameHost's: up to 5 ticks to catch up, a long
   stall forgotten, slowed by timeScale), each player's connection (who they are, their init at once, each tick's frames after the step),
   the page's checks after every tick, every JSON message to a player for the page's listeners. */
export class RsHost {
  /* (tests) no loop: the test steps each tick itself (stepOnce) */
  static manual = false;
  private links = new Map<number, RsLink>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private nextTick = 0;
  closed = false;
  /* the room's steps and their time (ms, the step and its brain: what a TypeScript room's step does), for the books */
  stats = { steps: 0, ms: 0 };
  /* slow motion (the Sandbox's: GameHost.timeScale): ticks per real tick, 1 at normal speed */
  timeScale = 1;
  /* (Play alone on a course, game/courseCore.ts) held: the loop takes no step, so the tick, every tick-based timer and
     the run's time stand still and nothing sent meanwhile is played until it goes on */
  private held = false;
  get paused() {
    return this.held;
  }
  set paused(on: boolean) {
    if (on === this.held) return;
    this.held = on;
    /* (back on: the next step from now, not a catch-up burst for the time it stood) */
    if (!on) this.nextTick = performance.now();
  }
  /* `hold` (hosted games): a page that goes without a goodbye keeps its seat a while (room_hold), else its ball leaves;
     `map` (hosted games): the custom maps the room asks for, by id (hostCore.ts mapDefFor) */
  constructor(
    readonly rs: RsRoom,
    private o: { user: () => Promise<UserLite>; onStep?: () => void; onText?: (s: string) => void; clock?: () => number; hold?: boolean; map?: (id: string) => Promise<MapDef | null> },
  ) {}
  private clock() {
    return this.o.clock ? this.o.clock() : Date.now();
  }
  /* a player seated as if over the network; messages before the room seats them wait. `who` (a hosted game): who they
     are, as the page knows them; else the page's user (a local game) */
  connectSelf(link: RsLink, who?: RsWho): RsHandlers & { conn(): number } {
    let id = 0, closed = false;
    const early: (string | ArrayBuffer | Uint8Array)[] = [];
    void (who ? Promise.resolve(null) : this.o.user()).then((u) => {
      if (closed || this.closed) return;
      const got = this.guard(() => {
        this.rs.now(this.clock());
        if (who) {
          const { host, user, ...rest } = who;
          const j = { ...rest, ...(host ? { owner: true } : {}) };
          return this.rs.connect(user && user.id > 0 ? { user, ...j } : j);
        }
        /* (a guest: no account, the name "You" as the TypeScript room's local game shows it) */
        return this.rs.connect(u && u.id > 0 ? { user: u } : { name: u?.name ?? 'You' });
      });
      if (!got) return;
      if ('refused' in got) {
        link.deliver(JSON.stringify({ t: 'error', msg: got.refused, ...(got.need ? { need: got.need } : {}) }));
        link.drop();
        return;
      }
      id = got.id;
      this.links.set(id, link);
      this.flush(id, link);
      for (const m of early.splice(0)) this.onMessage(id, m);
      if (who?.host) this.scenario((rs) => rs.host(id));
      this.start();
    });
    return {
      conn: () => (closed ? 0 : id),
      onMessage: (d) => {
        if (closed) return;
        if (id) this.onMessage(id, d);
        else early.push(d);
      },
      onClose: () => {
        if (closed) return;
        closed = true;
        if (id && this.links.delete(id)) this.guard(() => (this.o.hold ? this.rs.hold(id) : this.rs.disconnect(id)));
      },
    };
  }
  private onMessage(id: number, d: string | ArrayBuffer | Uint8Array) {
    this.guard(() => {
      this.rs.now(this.clock());
      this.rs.input(id, d);
    });
    const link = this.links.get(id);
    if (link) this.flush(id, link);
    /* (a host's pick of a custom map: asked at once, as a TypeScript room's resolveMap asks on the message) */
    if (this.o.map && typeof d === 'string') this.maps(this.o.map);
  }
  private flush(id: number, link: RsLink) {
    const list = this.guard(() => this.rs.take(id));
    if (!list) return;
    for (const f of list) {
      if (f === null) {
        this.links.delete(id);
        link.drop();
        return;
      }
      if (typeof f === 'string') this.o.onText?.(f);
      link.deliver(f);
    }
  }
  /* a call into the module; a trap ends the game for everyone in it, with one line why */
  private guard<T>(f: () => T): T | null {
    if (this.closed) return null;
    try {
      return f();
    } catch (e) {
      console.warn('The Rust room stopped:', this.rs.panic || e);
      for (const link of this.links.values()) {
        link.deliver(JSON.stringify({ t: 'error', msg: 'This game closed on an error.' }));
        link.drop();
      }
      this.links.clear();
      this.close();
      return null;
    }
  }
  /* a scenario's change on the room between ticks (hook, act), then every player's frames, as a TypeScript room's
     calls between ticks send at once; null when the room stopped */
  scenario<T>(f: (rs: RsRoom) => T): T | null {
    const v = this.guard(() => {
      this.rs.now(this.clock());
      return f(this.rs);
    });
    for (const [id, link] of [...this.links]) this.flush(id, link);
    return v;
  }
  /* one tick: the room's step, every player's frames, the page's checks */
  stepOnce() {
    const t0 = performance.now();
    if (this.guard(() => this.rs.step(this.clock())) === null) return;
    this.stats.ms += performance.now() - t0;
    this.stats.steps++;
    for (const [id, link] of [...this.links]) this.flush(id, link);
    if (this.o.map) this.maps(this.o.map);
    this.o.onStep?.();
  }
  /* the room's custom map asks since, each answered when its map comes (hosted games: home base's maps by id) */
  private maps(get: (id: string) => Promise<MapDef | null>) {
    const asks = this.guard(() => this.rs.mapAsks());
    for (const [n, id] of asks ?? []) {
      void get(id).catch(() => null).then((def) => {
        if (!this.closed) this.scenario((rs) => rs.mapAnswer(n, def));
      });
    }
  }
  private start() {
    if (this.timer || this.closed || RsHost.manual) return;
    this.nextTick = performance.now();
    const loop = () => {
      const now = performance.now();
      let n = 0;
      if (this.held) this.nextTick = now + TICK_MS;
      while (now >= this.nextTick && n < 5 && !this.closed) {
        this.stepOnce();
        this.nextTick += TICK_MS / this.timeScale;
        n++;
      }
      if (now - this.nextTick > 250) this.nextTick = now;
      if (this.closed) return;
      this.timer = setTimeout(loop, Math.max(0, this.nextTick - performance.now() - 0.5));
    };
    this.timer = setTimeout(loop, 0);
  }
  close() {
    if (this.closed) return;
    const links = [...this.links.values()];
    this.detach();
    for (const link of links) link.drop();
  }
  /* stopped with its players' pages kept open (another room takes them: game/localCore.ts toTs) */
  detach() {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.links.clear();
    this.rs.close();
  }
}

/* how long a local room waits for the module before the TypeScript room plays the game */
const RS_WAIT_MS = 2000;

/* the module, when it is in within `waitMs` (RS_WAIT_MS), else null; `retry`: a failed fetch tried once more, with
   the same wait */
export async function rsModuleWithin(waitMs?: number, retry = false): Promise<WebAssembly.Module | null> {
  const mod = roomRsModule();
  if (mod) return mod;
  const ready = roomRsReady();
  /* the wait is a limit on the download alone: a timer that runs out while the module is compiling or
     its instances are being made starts again, since a slow machine is slow there, not stuck; only a fetch with no answer
     in `waitMs` gives up. A load that threw ends the wait at once through `ready`.) */
  let got: WebAssembly.Module | null | undefined;
  while (got === undefined) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((done) => (timer = setTimeout(() => done(undefined), waitMs ?? RS_WAIT_MS)));
    const r = await Promise.race([ready, late]);
    if (timer !== undefined) clearTimeout(timer);
    if (r !== undefined) got = r;
    else if (roomRsStage() !== 'compile') got = null;
  }
  if (!got && retry && roomRsFailed() && roomRsRetry()) return rsModuleWithin(waitMs);
  return got;
}

/* rsRoomFor with no TypeScript room (shared/rustBaseLive.ts): the game as localCore makes its room, its base made in the
   module (rsBaseFor). An RsRoom, or null with one console line why (the TypeScript room is then made and plays).
   `game`: the spec, or a function read after the code that called this has run (a scenario's setup goes in it).
   `why`: told the reason when it gives null (`late`: the module isn't in: not loaded within waitMs, or failed); `gap`:
   a game the site's gate flags is played on the Rust room anyway and `gap` is told why; never a map the room itself
   refuses (RS_MAP_ENGINE: `why` is told that, and the caller does not start the game). */
export async function rsRoomForGame(game: RsGameSpec | (() => RsGameSpec), o: { seed?: number; t0?: number; waitMs?: number; retry?: boolean; gate?: Record<string, unknown>; maps?: boolean; why?: (why: string, late: boolean) => void; gap?: (why: string) => void } = {}): Promise<RsRoom | null> {
  await null;
  const spec = typeof game === 'function' ? game() : game;
  /* (handover-01: a room with jump3d on plays on the Jump 3D build) */
  roomRsWantSpace(rulesWantSpace(spec.rules ?? (spec.settings as { rules?: unknown } | undefined)?.rules));
  const no = (why: string, late = false) => {
    console.info(`Local game not on the Rust room: ${why}`);
    o.why?.(why, late);
    return null;
  };
  const mod = await rsModuleWithin(o.waitMs, o.retry);
  if (!mod) return no('the Rust room has not loaded', true);
  /* (tests, a room in the page: a stand-in refusal, scripts/rs-local-cant-e2e.mjs) */
  const stub = (globalThis as { __TB_RS_REFUSE?: unknown }).__TB_RS_REFUSE;
  if (typeof stub === 'string') return no(stub);
  const seed = (o.seed ?? 0) >>> 0 || ((crypto.getRandomValues(new Uint32Array(1))[0] >>> 0) || 1);
  const { botPolicy, ...made } = spec;
  const base = rsBaseFor(mod, { ...made, seed, t0: o.t0 ?? Date.now() });
  if (!base) return no('the room could not be set up');
  /* (the room's own gate refused the map: never opened, never played anyway, whatever the caller passed; RS_MAP_ENGINE) */
  if (rsBaseRefused(base)) return no(RS_MAP_ENGINE);
  if (botPolicy) base.botPolicy = true;
  /* (the degrade: a feature this module lacks with a strip, played without it: rsRoomDegrade) */
  const dg = rsRoomDegrade(spec.map, base.settings as Record<string, unknown>, rsFeats(mod));
  const map = dg.lines.length ? dg.map : spec.map;
  if (dg.lines.length) {
    base.settings = dg.settings as never;
    for (const l of dg.lines) console.info(`Local game: ${l}`);
  }
  const why = rsRoomWhy(map, { ...(base.settings as Record<string, unknown>), ...o.gate }, rsFeats(mod));
  /* (`gap`: what the gate flags is played anyway, the caller told what (tsoff5b-05); without it, as before: null) */
  if (why && !o.gap) return no(why);
  if (why) {
    console.info(`Local game on the Rust room without full support: ${why}`);
    o.gap!(why);
  }
  try {
    return new RsRoom(mod, { map, base, name: spec.id, title: spec.name, ...(o.maps ? { maps: true } : {}) }, { seed });
  } catch (e) {
    if (e instanceof RsMapEngine) return no(RS_MAP_ENGINE);
    console.warn('The Rust room refused the game', e);
    return no('the room refused to start');
  }
}
