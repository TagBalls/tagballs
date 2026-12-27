const RUST_SIM_LOCAL = true;

/* (tests that drive the TypeScript room's insides through window.__localRoom, game/localCore.ts devRoom: every local
   room in the page on the TypeScript room, plain games and every scenario: window.__TB_TS_ROOM = true before the page
   loads) */
function tsRoomOnly(): boolean {
  return (globalThis as { __TB_TS_ROOM?: boolean }).__TB_TS_ROOM === true;
}

const g = globalThis as { __TB_RUST_SIM?: boolean; process?: { env?: Record<string, string | undefined> }; localStorage?: Storage };

/* the page's choice (its own storage, the test hook, the switch): read when a game starts, and handed to the worker
   that runs the room (a worker has no localStorage) */
export function rustSimWanted(): boolean {
  if (tsRoomOnly()) return false;
  if (typeof g.__TB_RUST_SIM === 'boolean') return g.__TB_RUST_SIM;
  const env = g.process?.env?.TB_RUST_SIM;
  if (env === '1') return true;
  if (env === '0') return false;
  try {
    const v = g.localStorage?.getItem('tb.rustSim');
    if (v === '1') return true;
    if (v === '0') return false;
  } catch { /* storage blocked */ }
  return RUST_SIM_LOCAL;
}

/* A scenario's own switch (W4, one scenario at a time onto the Rust room): `on` here, or per browser
   `localStorage.setItem(key, '0')` (or '1') then reload; tests globalThis[glob] or the environment's `env` 0/1; a
   worker gets the page's choice in the message that starts it (set). `room`: a switch for which room plays (a test's
   window.__TB_TS_ROOM turns it off), not one for the page's predictor. */
function scenarioSwitch(on: boolean, key: string, glob: string, env: string, room = true) {
  const gs = globalThis as unknown as Record<string, unknown> & { process?: { env?: Record<string, string | undefined> }; localStorage?: Storage };
  return {
    wanted(): boolean {
      if (room && tsRoomOnly()) return false;
      if (typeof gs[glob] === 'boolean') return gs[glob] as boolean;
      const e = gs.process?.env?.[env];
      if (e === '1') return true;
      if (e === '0') return false;
      try {
        const v = gs.localStorage?.getItem(key);
        if (v === '1') return true;
        if (v === '0') return false;
      } catch { /* storage blocked */ }
      return on;
    },
    set(v: boolean | undefined) {
      if (typeof v === 'boolean') gs[glob] = v;
    },
  };
}

/* (The editor's bot playtest runs on the Rust room only since TS-OFF stage 5, tsoff5b-91: its switch, RUST_SIM_PLAYTEST,
   is gone with the TypeScript room's path; editor/botPlaytestCore.ts.) */
/* The Rust room's bot playtest reads the balls as bytes (W6, room-wasm room_balls: the same numbers as room_peek's
   JSON, which was a quarter of a 3:00 playtest). On; false here: the JSON again. Tests: __TB_RUST_SIM_PLAYTEST_BALLS,
   TB_RUST_SIM_PLAYTEST_BALLS. */
const RUST_SIM_PLAYTEST_BALLS = true;
export const rustSimPlaytestBalls = scenarioSwitch(RUST_SIM_PLAYTEST_BALLS, 'tb.rustSimPlaytestBalls', '__TB_RUST_SIM_PLAYTEST_BALLS', 'TB_RUST_SIM_PLAYTEST_BALLS');

/* The page's prediction stepped by the Rust room's code (W7, game/rustPredict.ts; the predictor in the room's module,
   server-rs predict.rs): every ball's input, the world's step and the air on the room's own code in place of the
   TypeScript sim's applyInput, stepWorld and stepAir, for capture the flag and neutral flag on a top-down one-floor map
   whose pieces, modes and powerups it plays (client.ts rpGate, predict.rs unfit); every other game follows the server
   (RP_FOLLOW). The room's module is fetched when a game starts with this on (a map that starts before it's in follows
   the server). ON for public games (W8; custom games need RUST_PREDICT_CUSTOM too); off in one step: false here, and
   every game follows the server (pred-out: the TypeScript predictor is gone). One browser: tb.rustPredict '0' or '1'.
   Tests: __TB_RUST_PREDICT, TB_RUST_PREDICT. */
const RUST_PREDICT = true;
export const rustPredict = scenarioSwitch(RUST_PREDICT, 'tb.rustPredict', '__TB_RUST_PREDICT', 'TB_RUST_PREDICT', false);
/* (W8) and custom games (a private room's, its host's rules) too: only with this on as well. ON (room-wasm-9g: the
   host's movement, ball rules, timers, seats and abilities proven the same frame for frame, scripts/rs-pred-kinds.ts,
   game/rustPredictModes.ts), so custom games follow RUST_PREDICT; off in one step here
   (false: every custom game follows the server). One browser: tb.rustPredictCustom '0'. Tests:
   __TB_RUST_PREDICT_CUSTOM, TB_RUST_PREDICT_CUSTOM. */
const RUST_PREDICT_CUSTOM = true;
export const rustPredictCustom = scenarioSwitch(RUST_PREDICT_CUSTOM, 'tb.rustPredictCustom', '__TB_RUST_PREDICT_CUSTOM', 'TB_RUST_PREDICT_CUSTOM', false);
/* (tsoff-6) The batch 6 merge gate's pairs of game kinds (server-rs predict.rs UNPROVEN: kinds no predictor set proved
   together, each refused "unproven: ..." and left to the TypeScript predictor), one switch a pair, in the gate's order:
   on once rs-pred-test proves games with both kinds (room-wasm/README.md "The pairs"). The page sends the lifted pairs
   in the predictor's base (`predPairs`, bit i for row i); a pair off here is refused as before. Off in one step: false.
   One browser: tb.rustPredictPairs, a number (the bits). Tests: __TB_RP_PAIRS (a number), TB_RP_PAIRS. */
const RP_PAIRS = {
  /* a Mars ball, timed doors, button walls or moving traps, with ground and flights, Jump, an arena, pieces or cannons */
  w9_9m: true,
  /* ... with a mode past the flag games, abilities or a custom game's rules */
  w9_9g: true,
  /* ... with gravity or floors */
  w9_9v: true,
  /* ground and flights, Jump, an arena, pieces or cannons, with a mode, abilities or a custom game's rules */
  m_9g: true,
  /* a mode, abilities or a custom game's rules, with gravity or floors */
  g_9v: true,
  /* Eggball, Frisbee, Rally, Hockey, Boost or item pads, with gravity or floors */
  e_9v: true,
} as const;
const RP_PAIR_BITS: Record<keyof typeof RP_PAIRS, number> = { w9_9m: 1, w9_9g: 2, w9_9v: 4, m_9g: 8, g_9v: 16, e_9v: 32 };
/* (tsoff-6) Kinds of game the Rust predictor plays only with their switch on here, each on once rs-pred-test proves it
   (room-wasm/README.md "The kinds"): a mode by its name, a mini-game as 'mini:<id>'. The page's gate
   (game/rustPredictGate.ts) and the predictor's (predict_modes.rs unfit, by the base's `predKinds`) both ask. Off in one
   step: take the name out. One browser: tb.rustPredictKinds, names with commas. Tests: __TB_RP_KINDS (an array),
   TB_RP_KINDS. */
const RP_KINDS: readonly string[] = ['belts', 'boxy', 'balls', 'hang', 'mini:spleef', 'mini:potato', 'mini:redlight', 'mini:survival', 'mini:simon', 'mini:skate', 'props', 'mini:bowling', 'mini:curling', 'mini:herd', 'mini:cannons', 'big', 'mini:heavyweights', 'mini:hoops', 'mini:volley', 'mini:ledgearrows',
  /* (volley-sand, volley-water: Volleyball's own code with the court's rule, volley.rs volley_surface in the ball's world) */
  'mini:sandvolley', 'mini:watervolley',
  /* (tsoff-6d, a kind a line) Boostball: the big ball the page's, its height both ways (game/rustPredictBb.ts) */
  'mini:boostball',
  /* Dungeon: the foes' bodies as the page's mode fits them (game/rustPredict.ts fit) */
  'mini:dungeon',
  /* Boss fight: the same */
  'mini:bossfight',
  /* the host's ball shapes: the predictor's world has the shape from its open (server-rs predict.rs) */
  'shape',
];
export function rpKindsNow(): readonly string[] {
  const gs = globalThis as unknown as { __TB_RP_KINDS?: string[]; process?: { env?: Record<string, string | undefined> }; localStorage?: Storage };
  if (Array.isArray(gs.__TB_RP_KINDS)) return gs.__TB_RP_KINDS;
  const e = gs.process?.env?.TB_RP_KINDS;
  if (e !== undefined) return e.split(',').filter(Boolean);
  try {
    const v = gs.localStorage?.getItem('tb.rustPredictKinds');
    if (v !== null && v !== undefined) return v.split(',').filter(Boolean);
  } catch { /* storage blocked */ }
  return RP_KINDS;
}
/* (tsoff-6) Light netcode on every kind the predictor plays: batch 6's merge opened the predictor under Light only for
   W8's and W9g's kinds (where W9g-4 proved it); with this on, also on W9's, W9m's and W9v's (a Mars ball, doors, traps,
   ground and flights, arenas, cannons, gravity, floors). Off until rs-pred-test's light games on those kinds pass
   (scripts/rs-pred-pairs.ts LIGHT_GAMES). One browser: tb.rustPredictLightAll. Tests: __TB_RP_LIGHT_ALL, TB_RP_LIGHT_ALL. */
const RP_LIGHT_ALL = true;
export const rpLightAll = scenarioSwitch(RP_LIGHT_ALL, 'tb.rustPredictLightAll', '__TB_RP_LIGHT_ALL', 'TB_RP_LIGHT_ALL', false);
/* (pred-late) The Rust predictor opens mid-map: a map that follows the server because the module was not in yet at its
   start, or because the host's rules changed (or Light netcode with props dropped it and Classic is back), opens it at
   the next snapshot once it can: the predictor is made for the map in play, every ball the page has made in it, the oil
   the page knows sent in, and the snapshot's reset and replay do the rest (client.ts rpLate). A panic or a big ball it
   does not play keeps the map following until the next. Off: as RP_FOLLOW alone (the map follows to its end).
   One browser: tb.rustPredictLateOpen. Tests: __TB_RP_LATE_OPEN, TB_RP_LATE_OPEN. */
const RP_LATE_OPEN = true;
export const rpLateOpen = scenarioSwitch(RP_LATE_OPEN, 'tb.rustPredictLateOpen', '__TB_RP_LATE_OPEN', 'TB_RP_LATE_OPEN', false);
/* (pred-hold) The page's first Quick Play join waits for the Rust room's module while it is still loading, at most
   RP_JOIN_HOLD_MS, so the first map predicts from its open instead of following the server for its first second
   (game/joinHold.ts). World places the join meanwhile (the early socket); only the dial to the room waits. Not when
   the module is in or failed, nor for a rejoin, a game by its code or room, spectating, or a game in the tab. After
   the cap the game starts following and the module opens mid-map (RP_LATE_OPEN). One browser: tb.rustPredictJoinHold.
   Tests: __TB_RP_JOIN_HOLD, TB_RP_JOIN_HOLD. */
const RP_JOIN_HOLD = true;
export const RP_JOIN_HOLD_MS = 1500;
export const rpJoinHold = scenarioSwitch(RP_JOIN_HOLD, 'tb.rustPredictJoinHold', '__TB_RP_JOIN_HOLD', 'TB_RP_JOIN_HOLD', false);
/* (pred-b13) A predictor opened mid-map (RP_LATE_OPEN) puts a Mars ball the snapshots show at rest to sleep
   (game/rustPredictSleep.ts, the module's pred_sleep). A snapshot does not carry the impulses Box2D holds a wedged ball
   still with (Lockhart's Mars balls rest pressed into their pockets' walls); a predictor made mid-map has none, so it
   moved such a ball 0.02 to 0.05 tiles every step and every snapshot put it back, for the rest of the map. Asleep it
   stays where the server has it until a ball touches it. A predictor open from the map's start never asks. Off: as
   pred-late. One browser: tb.rustPredictLateSleep. Tests: __TB_RP_LATE_SLEEP, TB_RP_LATE_SLEEP. */
const RP_LATE_SLEEP = true;
export const rpLateSleep = scenarioSwitch(RP_LATE_SLEEP, 'tb.rustPredictLateSleep', '__TB_RP_LATE_SLEEP', 'TB_RP_LATE_SLEEP', false);
/* (pred-b13) On a gravity map a mid-map open (RP_LATE_OPEN) waits until your ball stands: the room never sends your
   JumpState (the air jump left, a jump still rising, the landing and wall timers), and a predictor opened while you
   were mid-jump guessed it blank: one correction of 1.1 to 2.4 tiles, then right from the next landing. Standing still
   on your feet with no jump key held for 12 ticks, every part of it is what a blank one becomes in its first step
   (no timer in it runs longer than 12 ticks), so the open is exact. The map follows the server until then, at most
   RP_LATE_STAND_TICKS more; then it opens anyway, as before. Off: opens at once, as pred-late.
   One browser: tb.rustPredictLateStand. Tests: __TB_RP_LATE_STAND, TB_RP_LATE_STAND. */
const RP_LATE_STAND = true;
export const rpLateStand = scenarioSwitch(RP_LATE_STAND, 'tb.rustPredictLateStand', '__TB_RP_LATE_STAND', 'TB_RP_LATE_STAND', false);
/* ticks standing before the open, and the longest the open waits for it */
export const RP_LATE_STAND_REST = 12;
export const RP_LATE_STAND_TICKS = 120;
/* (tsoff-6c) Light netcode on a map with props (contraptions, the ball pit): tsoff-6b kept those on the TypeScript
   predictor under Light whatever RP_LIGHT_ALL, for one resting rope-bridge plank drawn a float32's last place off
   after Light and back to Classic. Its cause was the set path (below): under Light every snapshot sets every prop
   and no step runs between. With the set path on the three Light games with props are the same every frame and
   their Box2D state the same to the byte (rs-pred-test props-light-*). Needs RP_SET_PATH. Off: as tsoff-6b.
   One browser: tb.rustPredictLightProps. Tests: __TB_RP_LIGHT_PROPS, TB_RP_LIGHT_PROPS. */
const RP_LIGHT_PROPS = true;
export const rpLightProps = scenarioSwitch(RP_LIGHT_PROPS, 'tb.rustPredictLightProps', '__TB_RP_LIGHT_PROPS', 'TB_RP_LIGHT_PROPS', false);
/* (tsoff-6c) The set path: what the page sets on its world twice between two steps reaches the Rust predictor's world
   state by state, as the page's own world got it under the TypeScript predictor, and not only the last one
   (b2/world.ts B3World.setHook, game/rustPredict.ts RsPred.sets). Box2D's broad phase remembers every place a body
   was put (its fat box), so without it the two predictors' worlds differ in what no body shows from the first
   snapshots on, and a touch much later is solved a float32's last places apart (rs-pred-test props-solo-knock at
   60 ms; WORLD=1 compares the whole Box2D state). Off: only the last state before a step, as before.
   One browser: tb.rustPredictSetPath. Tests: __TB_RP_SET_PATH, TB_RP_SET_PATH. */
const RP_SET_PATH = true;
export const rpSetPath = scenarioSwitch(RP_SET_PATH, 'tb.rustPredictSetPath', '__TB_RP_SET_PATH', 'TB_RP_SET_PATH', false);
export function rpPairsNow(): number {
  const gs = globalThis as unknown as { __TB_RP_PAIRS?: number; process?: { env?: Record<string, string | undefined> }; localStorage?: Storage };
  if (typeof gs.__TB_RP_PAIRS === 'number') return gs.__TB_RP_PAIRS;
  const e = gs.process?.env?.TB_RP_PAIRS;
  if (e && /^\d+$/.test(e)) return Number(e);
  try {
    const v = gs.localStorage?.getItem('tb.rustPredictPairs');
    if (v && /^\d+$/.test(v)) return Number(v);
  } catch { /* storage blocked */ }
  let bits = 0;
  for (const k of Object.keys(RP_PAIRS) as (keyof typeof RP_PAIRS)[]) if (RP_PAIRS[k]) bits |= RP_PAIR_BITS[k];
  return bits;
}
