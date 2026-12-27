/* The lists a world keeps beside its bodies (pred-out slice C): the mines, tethers, slings, hooks, oil, tilt switch,
   the blinks and gravity moments of the last step, its tick and its button walls' state, the step count and touches
   poostTagOrder reads, and the Rust predictor's hand-offs (predAfter, predGp, predStepped, predTouchVel). Each is keyed
   by the world object, as physics.ts kept it, so it works the same for any world. Moved here unchanged; it imports no
   sim code (no Box2D, no physics step, no room). physics.ts imports it back (stepWorld reads and fills the same maps:
   `extras` holds the fields below of its own per-world record) and re-exports the same names.
   scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import { UNITS_PER_METER } from '../constants';
import type { ParsedMap } from '../map';
import type { ObjIndex } from '../objects';
import type { TiltNow } from '../tiltSwitch';
import { powerOf, type BallUserData, type GpFx } from './ballState';
import type { BallBodyLike, WorldLike } from './bodyLike';

/* A Mine: whose team it is, where, the tick it arms and the tick it goes off by itself. fired: the tick it went off
   here (a replay of that tick pushes again, as for map bombs; prediction forgets a wrong guess, see setMines). */
/* l: the layer it lies on (multi-layer maps; missing = the ground): only balls on it set it off or are thrown */
export interface MineState { n: number; team: number; x: number; y: number; arm: number; die: number; fired?: number; l?: number }
/* An oiled tile: [x, y, until, by, tr, t] (tr 1: an oily ball's trail; t: the team it spares) */
export type Slick = [number, number, number, number, number, number];
/* a Blink that worked: which ball, from where to where */
export interface Blinked { id: number; x0: number; y0: number; x1: number; y1: number }
export interface SlingDue { id: number; at: number; nx: number; ny: number }

/* The fields of physics.ts's per-world record (its Extras, which extends this) that the functions here read and set */
export interface WorldLists {
  map: ParsedMap;
  tick: number;
  /* (what a blink's landing reads, for the page's copy of blinkSpot, client/game/guess.ts: a map of layers, the free
     objects, the button walls' bodies, shut while active) */
  layered: boolean;
  ob?: ObjIndex | null;
  bwalls: { i: number; body: { isActive(): boolean }; shutFirst: boolean }[];
  /* Oil slicks: cell → the tick it dries and the ball that laid it (physics.ts Extras has the whole story) */
  oil: Map<number, { until: number; by: number; t?: number; tr?: boolean }>;
  laid?: Slick[];
  blinking?: Blinked[];
  blinked?: Blinked[];
  gpDone?: GpFx[];
  mines: MineState[];
  featState: ((i: number) => number | undefined) | null;
}
/* (physics.ts createWorld sets each world's record; its own name for this map is `extras`) */
export const extras = new WeakMap<WorldLike, WorldLists>();

/* Each ball's velocity, spin and place when a touch with another ball began (the step's count, so a stale one is never
   read): the createWorld listener sets it during the step, before the bump is worked out. */
const touchVel = new WeakMap<BallBodyLike, { n: number; x: number; y: number; w: number; px: number; py: number }>();
const stepsOf = new WeakMap<WorldLike, number>();
/* (readers for the page's copy of poostTagOrder, client/game/guess.ts: the world's step count and a ball's touch, as
   physics.ts reads `stepsOf.get` and `touchVel.get`) */
export const stepsOfWorld = (world: WorldLike): number | undefined => stepsOf.get(world);
export const touchOf = (body: BallBodyLike) => touchVel.get(body);
/* Box2D's bounce threshold as physics.ts's world has it (b2/geom.ts Settings: velocityThreshold, and
   lengthUnitsPerMeter, which physics.ts sets to UNITS_PER_METER): poostTagOrder's restitution rule. The numbers, so the
   page's copy needs no engine file; scripts/guess-same-test.ts checks they equal Settings. */
export const B2_BOUNCE = { velocityThreshold: 1, lengthUnitsPerMeter: UNITS_PER_METER } as const;
/* (the Rust predictor, game/rustPredict.ts, steps its own world in place of the page's: each of its steps counted here,
   and each touch it began noted as the begin-contact listener notes one, so poostTagOrder reads them as before) */
export function predStepped(world: WorldLike) {
  stepsOf.set(world, (stepsOf.get(world) ?? 0) + 1);
}
export function predTouchVel(world: WorldLike, body: BallBodyLike, x: number, y: number, w: number, px: number, py: number) {
  touchVel.set(body, { n: stepsOf.get(world) ?? 0, x, y, w, px, py });
}
type TouchNote = { n: number; x: number; y: number; w: number; px: number; py: number };
/* tag-met: each two balls' notes as the touch between them began last,
   kept until they come apart, so a third ball touching either after they met leaves it. The Rust predictor keeps them
   with the room's own code (predict.rs met); rustPredict.ts sets each world's reader */
export const touchMetOf = new WeakMap<WorldLike, (a: BallBodyLike, b: BallBodyLike) => [TouchNote, TouchNote] | undefined>();
/* the two balls' notes as they met (a's first), while they have not come apart */
export const touchMet = (world: WorldLike, a: BallBodyLike, b: BallBodyLike) => touchMetOf.get(world)?.(a, b);
/* (and what stepWorld leaves in the page's world for the code after the step: its tick, the oil laid (slicksLaid, and
   on the floor as layOil and oilyTick lay it), the blinks (blinksDone), and the mines' marks) */
export function predAfter(world: WorldLike, tick: number, laid: Slick[], blinked: Blinked[]) {
  const ex = extras.get(world);
  if (!ex) return;
  ex.tick = tick;
  for (const [x, y, until, by, tr, t] of laid) ex.oil.set(y * ex.map.w + x, tr ? { until, by, tr: true, ...(t ? { t } : {}) } : t ? { until, by, t } : { until, by });
  ex.laid = laid.length ? laid : undefined;
  /* (a blink the page made before the step, an item's (items.ts itemBlink), first: stepWorld hands it on with the
     step's own) */
  const pre = ex.blinking;
  ex.blinking = undefined;
  ex.blinked = pre ? [...pre, ...blinked] : blinked.length ? blinked : undefined;
}
/* (W9v: and a gravity map's powerups' moments in that step, gpDone) */
export function predGp(world: WorldLike, done: GpFx[]) {
  const ex = extras.get(world);
  if (ex) ex.gpDone = done;
}
/* the mines the page's world knows (setMines' list, each with the tick it went off): the Rust predictor's to read and mark */
export const predMines = (world: WorldLike): MineState[] => extras.get(world)?.mines ?? [];

/* the slicks and trail tiles the last step laid, for the server to tell everyone and prediction to draw at once */
export const slicksLaid = (world: WorldLike): readonly Slick[] => extras.get(world)?.laid ?? [];
/* the blinks of the last step's inputs (the server tells everyone; prediction shows your own at once) */
export const blinksDone = (world: WorldLike): readonly Blinked[] => extras.get(world)?.blinked ?? [];
/* the gravity powerups' moments of the last step (air jumps, wall kicks, jets, pounds' landings) */
export const gpDone = (world: WorldLike): readonly GpFx[] => extras.get(world)?.gpDone ?? [];

/* worlds whose game has abilities (shared/abilities.ts setAbilities keeps it), so games without them skip the calls */
export const abilityWorlds = new WeakSet<WorldLike>();
/* a game's own bounce between balls, over the usual (Knockout: AbCfg.bump; setAbilities keeps it, server and
   prediction alike) */
export const worldBallBounce = new WeakMap<WorldLike, number>();
export function setWorldTick(world: WorldLike, tick: number) {
  const ex = extras.get(world);
  if (ex) ex.tick = tick;
}
/* lay oil on a tile until `until` (a game tick); by: the ball that laid it; tr: an oily ball's trail; t: the team it
   spares (0: none) */
export function addOil(world: WorldLike, x: number, y: number, until: number, by: number, tr = false, t = 0) {
  const ex = extras.get(world);
  if (!ex || x < 0 || y < 0 || x >= ex.map.w || y >= ex.map.h) return;
  ex.oil.set(y * ex.map.w + x, { until, by, ...(tr ? { tr } : {}), ...(t ? { t } : {}) });
}
/* the slicks and trail tiles still wet at `tick` (dry ones are dropped) */
export function oilSlicks(world: WorldLike, tick: number): Slick[] {
  const ex = extras.get(world);
  const out: Slick[] = [];
  if (!ex) return out;
  for (const [k, o] of ex.oil) {
    if (o.until <= tick) ex.oil.delete(k);
    else out.push([k % ex.map.w, Math.floor(k / ex.map.w), o.until, o.by, o.tr ? 1 : 0, o.t ?? 0]);
  }
  return out;
}

/* ---------- Tethers (shared/tether.ts) ----------
 Pairs of balls roped together, by ball id [a, b, a, b, ...]: the room's list, and prediction's from the game state
 (physics.ts ropes pulls them). */
const tethers = new WeakMap<WorldLike, readonly number[]>();
export function setTethers(world: WorldLike, pairs: readonly number[] | undefined) {
  if (pairs && pairs.length >= 2) tethers.set(world, pairs);
  else tethers.delete(world);
}
/* (the Rust predictor reads it: game/rustPredict.ts pushWorld, W8) */
export const tethersOf = (world: WorldLike): readonly number[] => tethers.get(world) ?? [];
/* ---------- Grapple and team slings (shared/teamMech.ts, TEAM_MECH) ----------
 (physics.ts has the rest of the story: the hooks' pull and the slings' launch) */
const hooking = new WeakSet<WorldLike>();
const slings = new WeakMap<WorldLike, readonly SlingDue[]>();
/* the slings the world has (the Rust predictor's to read: client/game/rustPredict.ts) */
export const slingsOf = (world: WorldLike): readonly SlingDue[] => slings.get(world) ?? NO_SLINGS;
const NO_SLINGS: readonly SlingDue[] = [];
/* the slings the room has scheduled (prediction: the game state's) */
export function setSlings(world: WorldLike, list: readonly SlingDue[] | undefined) {
  if (list?.length) slings.set(world, list);
  else slings.delete(world);
}
/* Prediction: every ball's Grapple as the game state has it (id, hooks left, the hook out as [x, y, len, end], and on
   a crate [..., crate's contraption index + 1, lx, ly]); balls not listed have none. */
export function setHooks(world: WorldLike, list: readonly { id: number; n: number; h?: readonly number[] }[] | undefined) {
  const by = new Map((list ?? []).map((e) => [e.id, e]));
  let any = false;
  for (let b = world.getBodyList(); b; b = b.getNext()) {
    const ud = b.getUserData() as BallUserData | null;
    if (ud?.kind !== 'ball') continue;
    const p = powerOf(b), e = by.get(ud.id);
    p.grapple = e?.n ?? 0;
    p.hook = e?.h && e.h.length >= 4 ? { x: e.h[0], y: e.h[1], len: e.h[2], end: e.h[3], ...(e.h.length >= 7 && e.h[4] > 0 ? { ct: e.h[4] - 1, lx: e.h[5], ly: e.h[6] } : {}) } : null;
    if (p.hook) any = true;
  }
  if (any) hooking.add(world);
  else hooking.delete(world);
}

/* The mines the world knows. The server passes its list after each change. Prediction passes the game state's list
   with every snapshot (tick: the snapshot's): a mine it set off that the server still lists two ticks after was a wrong
   guess, and is live again. */
export function setMines(world: WorldLike, list: readonly { n: number; team: number; x: number; y: number; arm: number; die: number; l?: number }[] | undefined, tick?: number) {
  const ex = extras.get(world);
  if (!ex) return;
  const old = new Map(ex.mines.map((m) => [m.n, m]));
  ex.mines = (list ?? []).map((m) => {
    const was = old.get(m.n);
    const fired = was?.fired !== undefined && (tick === undefined || was.fired >= tick - 2) ? was.fired : undefined;
    return { n: m.n, team: m.team, x: m.x, y: m.y, arm: m.arm, die: m.die, fired, ...(m.l ? { l: m.l } : {}) };
  });
}

/* Tilt switches and the Tilt item (shared/tiltSwitch.ts): the floor's tilt, the room's (server/tiltRoom.ts) or
   prediction's from GameState.tiltSw */
const tiltSw = new WeakMap<WorldLike, TiltNow>();
export function setTiltSwitch(world: WorldLike, t: TiltNow | null | undefined) {
  if (t) tiltSw.set(world, t);
  else tiltSw.delete(world);
}
export const tiltSwitchOf = (world: WorldLike): TiltNow | null => tiltSw.get(world) ?? null;

/* Button walls follow their feature's state (the room's, or prediction's latest from the server): shut when it isn't 0.
   (pred-e2: moved here unchanged from physics.ts, which re-exports it) */
export function bindFeatures(world: WorldLike, state: (i: number) => number | undefined) {
  const ex = extras.get(world);
  if (ex) ex.featState = state;
}
/* (the state bindFeatures gave: the Rust predictor's button walls, client/game/rustPredictState.ts) */
export const featStateOf = (world: WorldLike) => extras.get(world)?.featState;
