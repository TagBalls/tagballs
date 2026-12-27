/* The room of a game that runs in this tab (the tutorial, the sandbox, the editor's Play here, the Fitting room, the dev
 server's test game), with no DOM: the Rust room in WebAssembly (server/rsRoom.ts, room_rs.wasm), its base made in the
 module from the game and the scenario's setup as data (setup()), stepped by RsHost's 60 Hz loop. It runs in a Web
 Worker (game/tabHost.ts, run by game/inTab.worker.ts; the page side is game/inTab.ts) so the page's main thread only
 reads input, predicts and draws, or in the page when workers aren't there. Players connect through a SelfLink (worker
 messages or an in-page socket) and get the same strings and binary frames a WebSocket carries, so the client,
 prediction included, can't tell the difference. Nothing is recorded.
 There is no other room (TS-OFF stage 5, patch 92): a game the site's gate flags plays on the Rust room anyway, the
 players told what may not play right (gapPlayMsg); a game the module can't set up or the room traps on opening plays in
 its plain form (the map with the page's settings, no scenario rules), the players told; only a trap on that too (a
 crash) or a module that never loads stops the game, with the reason in its loading state. */
import { parseMap, type MapDef, type ParsedMap } from '../../shared/map';
import type { RoomSettings, ServerMsg } from '../../shared/protocol';
import type { Rules } from '../../shared/rules';
import type { ConnHandlers, UserLite } from '../../server/hostTypes';
import { roomRsFailKind } from '../../server/rsRoomSource';
import { RS_MAP_ENGINE, RS_PHASES, RsHost, TICK_MS, localGameSpec, rsModuleWithin, rsRoomForGame, type RsGameSpec, type RsRoom } from '../../server/rsRoom';
import { localVote } from './localVote';
import { cantLoadMsg, cantPlayMsg, gapPlayMsg, rustLocalWaitMs } from '../../shared/rustLocalOnly';
import { DEV_RS_NONE, devRoomRs } from './devRoomRs';
import { devRsTest } from './devRsTest';

export interface LocalCoreOpts {
  map: MapDef;
  /* private: warmup until someone starts it, like a private game; public: countdown, bots fill, games repeat */
  isPrivate: boolean;
  settings?: Partial<RoomSettings>;
  /* the room's name (default Tutorial or Practice) */
  name?: string;
  /* the settings the site's gate asks about over the room's own (the Sandbox: its bots and rules, which come after the
     room is made) */
  rsGate?: Record<string, unknown>;
  /* (tests) the Rust room's Math.random seed (else a fresh one) */
  rsSeed?: number;
  /* (Play alone on a course: a run the server can replay, shared/soloLog.ts) the room's clock is `rsT0` + its tick x
     1000/60, not the wall clock, so the same keys play the same game anywhere */
  rsT0?: number;
}

/* what the room needs from the page */
interface LocalEnv {
  /* who you are in this game (your account's name, look and what you own, or a guest) */
  user(): Promise<UserLite>;
}

/* A scenario's setup as data: what it does to its room before anyone is seated. `settings` over the
   page's, `rules` the room's rules, `freePlay` on with no clock (no cap, no mercy: the rest is the scenario's reset act).
   They go into the base the module makes (server-rs base.rs game); the scenario's hook and acts do the rest. */
interface LocalSetup {
  settings?: Partial<RoomSettings>;
  rules?: Rules;
  freePlay?: boolean;
}

/* a player's end, as the room sees it */
interface SelfLink {
  deliver(data: string | Uint8Array): void;
  drop(): void;
}

export class LocalCore {
  private stepFns = new Set<() => void>();
  private msgFns = new Set<(msg: ServerMsg) => void>();
  closed = false;
  /* the Rust room playing this game, once picked; `picking`: the pick under way (players wait) */
  rs: RsHost | null = null;
  private picking: Promise<void> | null = null;
  /* the scenario's word once the Rust room plays, before anyone is seated */
  private roomFns = new Set<(rs: RsHost) => void>();
  /* the players seated (or waiting for the pick) */
  private seats = new Set<{ link: SelfLink; h: ConnHandlers }>();
  /* (development builds: window.__localRoom is this room's once someone is seated in it, devRoom below) */
  private devShown = false;
  /* the scenario's setup (setup()), in order */
  private setups: LocalSetup[] = [];
  /* the map as the room parses it */
  private parsed: ParsedMap | null = null;
  /* what a player is told when nothing plays this game */
  cant: string | null = null;
  /* the game plays in its plain form (the room could not take it as asked) */
  plain = false;
  /* (a scenario, game/courseCore.ts) each message a player sends, before the room has it: false drops it */
  private selfFns = new Set<(d: string | ArrayBuffer | Uint8Array) => boolean>();

  constructor(
    private readonly opts: LocalCoreOpts,
    private readonly env: LocalEnv,
  ) {
    this.picking = this.pick().then((rs) => this.picked(rs));
  }

  /* The Rust room for this game: as asked (what the site's gate flags played anyway, the players told), else its plain
     form (told), else null with `cant` set. The module late: waited for in the loading state (RUST_LOCAL_WAIT_MS each
     try, its fetch tried once more). */
  private async pick(): Promise<RsRoom | null> {
    const o = this.opts;
    let whyNot: { why: string; late: boolean } | null = null;
    const why = (w: string, late: boolean) => void (whyNot = { why: w, late });
    const wait = { waitMs: rustLocalWaitMs(), retry: true };
    const gap = (w: string) => this.gapNote(w, gapPlayMsg(w), true);
    /* (tests: a stand-in refusal of the game as asked only, so it plays in its plain form; __TB_RS_REFUSE in
       rsRoomForGame refuses both) */
    const stub = (globalThis as { __TB_RS_REFUSE_ASKED?: unknown }).__TB_RS_REFUSE_ASKED;
    const asked = typeof stub === 'string' ? (await rsModuleWithin(wait.waitMs, true), why(stub, false), null) : await rsRoomForGame(() => this.spec(), { seed: o.rsSeed, t0: o.rsT0, gate: o.rsGate, why, gap, ...wait });
    if (asked || this.closed) return asked;
    const w1 = whyNot as { why: string; late: boolean } | null;
    if (!w1 || w1.late) {
      this.cant = cantLoadMsg(roomRsFailKind());
      return null;
    }
    /* (the room refused the map, RS_MAP_ENGINE: its plain form is the same map, so not tried; the one line, no game) */
    if (w1.why === RS_MAP_ENGINE) {
      this.cant = RS_MAP_ENGINE;
      return null;
    }
    /* (the plain form: the map and the page's settings, no scenario rules or setup) */
    whyNot = null;
    const plain = await rsRoomForGame(() => this.spec(true), { seed: o.rsSeed, t0: o.rsT0, why, gap, ...wait });
    if (plain) {
      console.info(`Local game in its plain form: ${w1.why}`);
      this.plain = true;
      this.gapNote(w1.why, gapPlayMsg(w1.why), true);
      return plain;
    }
    const w2 = (whyNot as { why: string; late: boolean } | null) ?? w1;
    this.cant = w2.late ? cantLoadMsg(roomRsFailKind()) : w2.why === RS_MAP_ENGINE ? RS_MAP_ENGINE : cantPlayMsg(w1.why);
    return null;
  }

  private roomName() {
    return this.opts.name ?? (this.opts.isPrivate ? 'Tutorial' : 'Practice');
  }

  /* The scenario's setup (LocalSetup), kept for the base the module makes. Call it before anyone is seated (a scenario's
     constructor). */
  setup(s: LocalSetup) {
    this.setups.push(s);
  }

  /* the game as the module makes its base (server-rs base.rs game): the page's settings, then the scenario's setup
     (`plain`: the page's settings only) */
  private spec(plain = false): RsGameSpec {
    const o = this.opts;
    const settings: Record<string, unknown> = { ...o.settings };
    let rules: Rules | undefined;
    if (!plain)
      for (const s of this.setups) {
        Object.assign(settings, s.settings);
        if (s.rules) rules = s.rules;
        /* (free play's settings: the rest of it is the scenario's reset act) */
        if (s.freePlay && o.isPrivate) Object.assign(settings, { capLimit: 0, mercy: 0 });
      }
    /* (a public game's end vote, as the TypeScript room on the 'any' line drew it: game/localVote.ts) */
    return localGameSpec({ map: o.map, isPrivate: o.isPrivate, settings, name: this.roomName() }, rules as Record<string, unknown> | undefined, o.isPrivate ? undefined : localVote(o.map));
  }

  /* the map this game plays, its definition and as the room parses it */
  get mapDef(): MapDef {
    return this.opts.map;
  }
  get map(): ParsedMap {
    return (this.parsed ??= parseMap(this.opts.map));
  }
  /* the room's settings as the game was made with them: the Rust room's base, else the page's with the scenario's setup
     (a scenario's gate asks about them) */
  get settings(): Record<string, unknown> {
    const b = this.rs?.rs.base.settings as Record<string, unknown> | undefined;
    return b ?? (this.spec().settings as Record<string, unknown>);
  }

  /* the pick landed: the Rust room plays (its host made), or nothing does (each player told why) */
  private picked(rs: RsRoom | null) {
    this.picking = null;
    if (this.closed) return rs?.close();
    if (!rs) {
      for (const seat of this.seats) this.tellCant(seat.link);
      this.seats.clear();
      return;
    }
    const t0 = this.opts.rsT0;
    this.rs = new RsHost(rs, {
      user: () => this.env.user(),
      ...(t0 !== undefined ? { clock: () => t0 + rs.tick * TICK_MS } : {}),
      onStep: () => {
        for (const fn of this.stepFns) fn();
      },
      onText: (s) => {
        if (!this.msgFns.size) return;
        const msg = JSON.parse(s) as ServerMsg;
        for (const fn of this.msgFns) fn(msg);
      },
    });
    if (this.seats.size) this.showDev();
    for (const fn of this.roomFns) fn(this.rs);
  }

  /* Once the Rust room plays this game: `fn(rs)` with its host (at once when it already plays), before any player is
     seated in it. Never called when nothing plays. */
  onRoom(fn: (rs: RsHost) => void) {
    if (this.picking) this.roomFns.add(fn);
    else if (this.rs) fn(this.rs);
  }

  /* a player told why nothing plays this game, as a room's error before its map (game/joinWait.tsx shows it) */
  private tellCant(link: SelfLink) {
    link.deliver(JSON.stringify({ t: 'error', msg: this.cant }));
    link.drop();
  }

  /* Each seated player told `msg` (a room error the page shows over the game for a few seconds); the game goes on as it
     was (a live edit the room refused, rules the gate flags). `soon`: before anyone is seated: half a second in, so it
     comes after each player's init, not as a failure to start. */
  say(msg: string, soon = false) {
    if (this.closed) return;
    console.info(msg);
    const m = JSON.stringify({ t: 'error', msg });
    const tell = () => {
      for (const seat of this.seats) seat.link.deliver(m);
    };
    if (!soon) tell();
    else {
      let n = 0;
      const off = this.onStep(() => {
        if (++n < 30) return;
        off();
        tell();
      });
    }
  }

  /* What the site's gate flags is played on the Rust room anyway (tsoff5b-05): each player is told `msg` once per reason
     (the game's, then a live edit's or rules' if another) */
  private gapWhy: string | null = null;
  gapNote(why: string, msg: string, soon = false) {
    if (why === this.gapWhy) return;
    this.gapWhy = why;
    this.say(msg, soon);
  }

  /* (development builds' window.__localRoom: the room someone plays, set at its first seat, not when its module came:
     a room nobody joined took the handle when its module came last, and a test's end act ended that room while the
     page played on; one-layout-e2e on the box: the handle's room at tick 0 and ended, the page's at tick 1502 and
     playing) */
  private showDev() {
    if (this.devShown || !this.rs) return;
    this.devShown = true;
    devRoom(this.rs, (k) => this.devKeep(k));
  }

  /* (development builds' window.__localRoom: what it keeps of the room, from the game's data) */
  private devKeep(k: string): unknown {
    if (k === 'mapDef') return this.mapDef;
    if (k === 'settings') return this.settings;
    if (k === 'isPrivate') return this.opts.isPrivate;
    if (k === 'id') return 'r1';
    if (k === 'name') return this.roomName();
    return undefined;
  }

  /* 'rust' once the Rust room plays, 'picking' while the module comes, 'none' when nothing can (`cant` says why) */
  get runsOn(): 'rust' | 'picking' | 'none' {
    return this.rs ? 'rust' : this.picking ? 'picking' : 'none';
  }

  /* A player seated in this game, as if it had connected over the network. Returns the player end's handlers
     (messages sent before the room seats them wait). */
  connectSelf(link: SelfLink): ConnHandlers {
    if (this.cant || (!this.rs && !this.picking)) {
      this.tellCant(link);
      return { onMessage: () => {}, onClose: () => {} };
    }
    const seat = { link, h: this.rs ? this.rs.connectSelf(link) : this.connectLater(link, this.picking!) };
    this.seats.add(seat);
    this.showDev();
    let closed = false;
    return {
      onMessage: (d) => {
        if (closed) return;
        for (const fn of this.selfFns) if (!fn(d)) return;
        seat.h.onMessage(d);
      },
      onClose: () => {
        if (closed) return;
        closed = true;
        this.seats.delete(seat);
        seat.h.onClose();
      },
    };
  }

  /* a player who came while the room is picked: their messages wait, then go to the room */
  private connectLater(link: SelfLink, pick: Promise<void>): ConnHandlers {
    let h: ConnHandlers | null = null, closed = false;
    const early: (string | ArrayBuffer | Uint8Array)[] = [];
    void pick.then(() => {
      /* (nothing plays it: told already, with the other seats) */
      if (closed || this.closed || !this.rs) return;
      h = this.rs.connectSelf(link);
      for (const m of early.splice(0)) h.onMessage(m);
    });
    return {
      onMessage: (d) => {
        if (closed) return;
        if (h) h.onMessage(d);
        else early.push(d);
      },
      onClose: () => {
        if (closed) return;
        closed = true;
        h?.onClose();
      },
    };
  }

  /* Each message a seated player sends, before the room has it; `fn` false drops it. */
  onSelfMsg(fn: (d: string | ArrayBuffer | Uint8Array) => boolean) {
    this.selfFns.add(fn);
    return () => void this.selfFns.delete(fn);
  }

  /* Called after every tick. */
  onStep(fn: () => void) {
    this.stepFns.add(fn);
    return () => void this.stepFns.delete(fn);
  }

  /* Every JSON message the room sends to a player here (events, state, end), parsed. */
  onMessage(fn: (msg: ServerMsg) => void) {
    this.msgFns.add(fn);
    return () => void this.msgFns.delete(fn);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.stepFns.clear();
    this.msgFns.clear();
    for (const seat of [...this.seats]) seat.link.drop();
    this.seats.clear();
    this.rs?.close();
  }
}

/* Development builds, in the page (a test sets window.__tbRoomInPage, game/inTab.ts): window.__localRoom, a handle on the
   newest local game's Rust room for browser test scripts. It has what the Rust room's boundary gives: endGame() (its act
   'end', the room's own end), phase, tick, mapDef, settings, isPrivate, id, name, and game/devRoomRs.ts's (players,
   score, flagLock; place, setTeam, give, pop, respawn); with window.__TB_RS_TEST the test build's acts
   (game/devRsTest.ts). Anything else throws, naming it. */
const DEV_ROOM_KEEP = new Set(['mapDef', 'settings', 'isPrivate', 'id', 'name']);
function devRoom(rs: RsHost, keep: (k: string) => unknown) {
  if (!(import.meta as { env?: { DEV?: boolean } }).env?.DEV || typeof window === 'undefined') return;
  const w = window as unknown as { __localRoom?: unknown };
  w.__localRoom = new Proxy(
    {},
    {
      get(_t, k) {
        if (k === 'endGame') return () => rs.rs.act({ a: 'end' });
        if (k === 'phase') return RS_PHASES[rs.rs.peek().phase];
        if (k === 'tick') return rs.rs.peek().tick;
        if (typeof k === 'string' && DEV_ROOM_KEEP.has(k)) return keep(k);
        const v = typeof k === 'string' ? devRoomRs(rs, k) : DEV_RS_NONE;
        if (v !== DEV_RS_NONE) return v;
        /* (a promise check, a console's look) */
        if (typeof k === 'symbol' || k === 'then' || k === 'toJSON') return undefined;
        throw new Error(`window.__localRoom.${String(k)}: the Rust room has no such thing (game/devRoomRs.ts lists what it has; window.__TB_RS_TEST adds the test build's acts)`);
      },
      set(_t, k) {
        throw new Error(`window.__localRoom.${String(k)} = ...: the Rust room's state is changed through its acts (game/devRoomRs.ts, window.__TB_RS_TEST)`);
      },
    },
  );
  /* (a test's window.__TB_RS_TEST: the test build's acts over it, game/devRsTest.ts) */
  devRsTest(w, rs);
}
