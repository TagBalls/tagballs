/* Development builds only (TS-OFF 4b): the page's local game on the Rust room's TEST build, for browser test scripts that
   drive the room (scripts/*-e2e.mjs, scripts/*-shots.mjs), in place of the TypeScript room's insides they drove
   through window.__TB_TS_ROOM.
   - The switch: `window.__TB_RS_TEST = true` before the page loads (scripts/lib/rsTestPage.mjs sets it): the page's Rust
     room module is the test build, src/server/room_rs_test.wasm (`node scripts/room-wasm.mjs ensure-test`), the same
     room plus room_test (room-wasm/src/test_room.rs), fetched from the dev server. A string is another build's address
     on the dev server (a control's plant build: scripts/room-wasm.mjs plant). `window.__TB_RS_PLANT = n`: that build's
     planted change n on in each room (room_test plant, after the room opens: rule sites read while it plays).
   - The handle: window.__localRoom (game/localCore.ts devRoom) also answers the test acts with scripts/lib/testRoom.ts's
     names: test(a) (any room_test act), act(a) (room_act), give, place, pop, respawn, home, feat, setTeam, setPhase,
     startCountdown, set, setScore, setBall, changeMap, grab, brainFresh, resetGame, unstack, drive, addBot(team, name?,
     level?), leave(p), onMessage(p, msg) (room_msg: that ball's message, a bot's too), onTick(fn) (after each step),
     and the reads ball(p), bot(p), feats(), flags(), pus(), players, humans(), bots(), score, flagLock, phaseEnds, gameStartTick,
     checkpoint() (room_save), map (the page's parse of the game's map), events and said (the last step's, as everyone
     was told). Anything else is devRoom's own. A test's peek (game/inTab.ts: the Sandbox's window.__sandbox.peek) gets
     this handle as its `room` while the Rust room plays.
   The production build has none of it: every line is behind import.meta.env.DEV (scripts/rs-test-page-check.mjs builds
   the site and checks no file names the test build or the switch). */
import type { RsHost, RsRoom } from '../../server/rsRoom';
import type { MapDef, ParsedMap } from '../../shared/map';

type G = { __TB_RS_TEST?: unknown; __TB_RS_PLANT?: unknown };

/* the test build's address when a test asked for it (else null: the shipped module at `shipped`, the page's own way):
   beside the shipped module, as the dev server serves it */
export function devRoomRsUrl(shipped: string): string | null {
  /* (Vite writes false for import.meta.env.DEV in a production build, so the rest is left out; Node has no
     import.meta.env) */
  if (!import.meta.env?.DEV || typeof window === 'undefined') return null;
  const v = (globalThis as G).__TB_RS_TEST;
  if (v === true) return shipped.replace(/room_rs\.wasm(\?.*)?$/, 'room_rs_test.wasm');
  return typeof v === 'string' && v.startsWith('/') ? v : null;
}

const PHASES = ['countdown', 'playing', 'overtime', 'ended', 'warmup'] as const;
type X = Record<string, (...n: number[]) => number> & { memory: WebAssembly.Memory };
/* a test act on the room (room_test), its answer */
function rsTest(r: RsRoom, a: Record<string, unknown>): { ok: boolean; [k: string]: unknown } | null {
  const x = (r as unknown as { x: X }).x;
  const d = new TextEncoder().encode(JSON.stringify(a));
  new Uint8Array(x.memory.buffer, x.room_buf(d.length), d.length).set(d);
  const n = x.room_test();
  /* (refused: null, thrown by the caller outside the room's guard, which stops the room on any throw) */
  if (!n) return null;
  return JSON.parse(new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.room_out(), n)));
}

type Msg = { t: string; [k: string]: unknown };
/* each host's last step as everyone was told it, and the page's after-step functions */
const seen = new WeakMap<RsHost, { said: Msg[]; events: Msg[]; fns: Set<() => void> }>();
function tap(rs: RsHost) {
  let s = seen.get(rs);
  if (s) return s;
  const t = (s = { said: [] as Msg[], events: [] as Msg[], fns: new Set<() => void>() });
  seen.set(rs, t);
  const step = rs.stepOnce.bind(rs);
  rs.stepOnce = () => {
    step();
    if (rs.closed) return;
    t.said = rs.rs.said() as Msg[];
    t.events = t.said.filter((m) => m.t === 'ev').flatMap((m) => m.ev as Msg[]);
    for (const fn of t.fns) fn();
  };
  return t;
}

/* the handle made for each Rust room here (a test's peek, game/inTab.ts: the room it hands the test's function) */
const handles = new WeakMap<RsHost, unknown>();
export function devRsHandle(rs: RsHost | null): unknown {
  if (!import.meta.env?.DEV || !rs) return undefined;
  return handles.get(rs);
}

/* window.__localRoom with the test acts over devRoom's handle (game/localCore.ts), while the Rust room plays */
export function devRsTest(w: { __localRoom?: unknown }, rs: RsHost | null) {
  if (!import.meta.env?.DEV || typeof window === 'undefined' || !rs || !(globalThis as G).__TB_RS_TEST) return;
  const inner = w.__localRoom as Record<string | symbol, unknown>;
  const t = tap(rs);
  const plant = Number((globalThis as G).__TB_RS_PLANT ?? 0) >>> 0;
  const test = (a: Record<string, unknown>) => {
    if (typeof (rs.rs as unknown as { x: X }).x.room_test !== 'function') throw new Error('window.__localRoom.test: this module has no test acts (window.__TB_RS_TEST = true before the page loads, and node scripts/room-wasm.mjs ensure-test)');
    const r = rs.scenario((room) => ({ got: rsTest(room, a) }));
    if (!r) throw new Error('window.__localRoom.test: the Rust room stopped');
    if (!r.got) throw new Error(`window.__localRoom.test refused ${JSON.stringify(a).slice(0, 200)}`);
    return r.got;
  };
  if (plant) test({ a: 'plant', n: plant });
  const id = (p: { id: number } | number) => (typeof p === 'number' ? p : p.id);
  const ok = (a: Record<string, unknown>) => test(a).ok;
  const peek = () => rs.rs.peek();
  const save = () => JSON.parse(rs.rs.save(Date.now(), () => true)) as Record<string, unknown>;
  const fns: Record<string, (...a: never[]) => unknown> = {
    test,
    /* a call between steps (room_act: a scenario's act, `end`, `go`, `reset` ...), whether the room did it */
    act: (a: Parameters<RsRoom['act']>[0]) => rs.scenario((room) => room.act(a)) === true,
    give: (p: { id: number } | number, kind: string, ticks?: number) => ok({ a: 'give', id: id(p), kind, ticks }),
    place: (p: { id: number } | number, x: number, y: number, vx = 0, vy = 0, air?: { z: number; vz: number; sf?: number } | null, turn?: { angle?: number; angVel?: number; floor?: number }) =>
      ok({ a: 'place', id: id(p), x, y, vx, vy, air: air ?? undefined, angle: turn?.angle, angVel: turn?.angVel, floor: turn?.floor }),
    pop: (p: { id: number } | number, by?: { id: number } | number, cause?: string) => ok({ a: 'pop', id: id(p), by: by === undefined ? undefined : id(by), cause }),
    respawn: (p: { id: number } | number) => ok({ a: 'respawn', id: id(p) }),
    home: (flag: number) => ok({ a: 'home', flag }),
    feat: (i: number, s: number, u = 0) => ok({ a: 'feat', i, s, u }),
    setTeam: (p: { id: number } | number, team: number, force = true) => ok({ a: 'team', id: id(p), team, force }),
    setPhase: (phase: string, ends?: number) => ok({ a: 'phase', phase, ends }),
    startCountdown: () => ok({ a: 'countdown' }),
    set: (k: string, v: unknown) => ok({ a: 'set', k, v }),
    setScore: (red: number, blue: number) => ok({ a: 'set', k: 'score', v: [red, blue] }),
    setBall: (p: { id: number } | number, k: string, v: unknown) => ok({ a: 'set', k, id: id(p), v }),
    changeMap: (mapId: string) => ok({ a: 'changeMap', id: mapId }),
    grab: (p: { id: number } | number, flag: number) => ok({ a: 'grab', id: id(p), flag }),
    brainFresh: () => ok({ a: 'brainFresh' }),
    resetGame: () => ok({ a: 'resetGame' }),
    unstack: (p: { id: number } | number) => ok({ a: 'unstack', id: id(p) }),
    drive: (bot: number, keys: number | null, aim?: number) => ok({ a: 'drive', id: bot, keys, aim }),
    addBot: (team: number, name = '', level?: string) => {
      if (name) throw new Error('window.__localRoom.addBot: a bot named by the test is not here (the room names it)');
      const b = rs.scenario((room) => room.addBot(team)) ?? 0;
      if (b && level) test({ a: 'set', k: 'botLevel', id: b, v: level });
      return b;
    },
    ball: (p: { id: number } | number) => test({ a: 'ball', id: id(p) }),
    bot: (p: { id: number } | number) => test({ a: 'bot', id: id(p) }),
    feats: () => test({ a: 'feats' }).feats,
    flags: () => test({ a: 'flags' }).flags,
    pus: () => new Map((test({ a: 'pus' }).balls as [number, boolean, [string, number][]][]).map(([b, alive, pu]) => [b, { alive, pu: Object.fromEntries(pu) }])),
    humans: () => peek().players.filter((p) => !p.bot && !p.spare),
    bots: (team?: number) => peek().players.filter((p) => p.bot && (team === undefined || p.team === team)),
    checkpoint: save,
    /* a ball out of the room now (room_leave): a person or a bot */
    leave: (p: { id: number } | number) => rs.scenario((room) => (room as unknown as { x: X }).x.room_leave(id(p)) === 1),
    /* a ball's message to the room, as its socket or seat would send it (room_msg: a bot's vote too) */
    onMessage: (p: { id: number } | number, msg: Record<string, unknown>) => {
      rs.scenario((room) => {
        const x = (room as unknown as { x: X }).x;
        const d = new TextEncoder().encode(JSON.stringify(msg));
        new Uint8Array(x.memory.buffer, x.room_buf(d.length), d.length).set(d);
        return x.room_msg(id(p));
      });
    },
    onTick: (fn: () => void) => {
      t.fns.add(fn);
      return () => void t.fns.delete(fn);
    },
  };
  /* (the parse loaded here, not imported at the top: a production build then has no trace of this file) */
  let parsed: ParsedMap | null = null;
  /* (a handle with no mapDef, a hosted game's, game/devHostRoom.ts: no map read) */
  const def = (() => {
    try {
      return inner.mapDef as MapDef | undefined;
    } catch {
      return undefined;
    }
  })();
  if (def) void import('../../shared/map').then((m) => (parsed = m.parseMap(def)));
  const reads: Record<string, () => unknown> = {
    /* the map as the page parses it (shared/map.ts: grid, features, flags), from the game's map */
    map: () => {
      if (!parsed) throw new Error('window.__localRoom.map: the map is still loading');
      return parsed;
    },
    players: () => new Map(peek().players.map((p) => [p.id, p] as const)),
    score: () => peek().score,
    flagLock: () => peek().flagLock,
    phase: () => PHASES[peek().phase],
    tick: () => rs.rs.tick,
    phaseEnds: () => save().phaseEnds,
    gameStartTick: () => save().gameStartTick,
    events: () => t.events,
    said: () => t.said,
  };
  const h = new Proxy(
    {},
    {
      get(_t, k) {
        if (typeof k === 'string' && k in fns) return fns[k];
        if (typeof k === 'string' && k in reads) return reads[k]();
        return Reflect.get(inner, k);
      },
      set(_t, k, v) {
        return Reflect.set(inner, k, v);
      },
      has(_t, k) {
        return (typeof k === 'string' && (k in fns || k in reads)) || Reflect.has(inner, k);
      },
    },
  );
  handles.set(rs, h);
  w.__localRoom = h;
}
