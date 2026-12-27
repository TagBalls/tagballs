/* The data in eggball.ts that the page draws with, the editor checks with and map publish cleans with
, moved here unchanged. It imports no sim code (no Box2D, no physics step, no room);
   eggball.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import { TICK_RATE, UNITS_PER_METER } from '../constants';
import { type ParsedMap } from '../map';

/* The loose egg travels in snapshots under this id (shared/eggId.ts). */
export { EGG_ID } from '../eggId';

const m = (meters: number) => meters * UNITS_PER_METER;
const sameDamping = (d: number) => d / (1 - d / TICK_RATE);

export const EGG = {
  /* 0.115 m: a little over half a ball's size */
  radius: m(0.115),
  density: 2,
  restitution: 0.6,
  friction: 0.5,
  damping: sameDamping(0.75),
  angularDamping: sameDamping(0.5),
  /* a throw: an impulse of 0.5 on the egg's mass (density 2), so 6.02 m/s, from 0.32 m in front of the thrower,
     whatever the thrower was doing */
  throwSpeed: m(0.5 / (2 * Math.PI * 0.115 * 0.115)),
  throwOffset: m(0.32),
  /* caught when a ball's center comes this close to the egg's (ball radius plus egg radius) */
  catchDist: m(0.19 + 0.115),
  /* top speed while holding it */
  holderSpeed: 0.9,
  /* a throw costs you: half your top speed for one second (acceleration stays as it is) */
  throwerSpeed: 0.5,
  throwerSlowTicks: 1 * TICK_RATE,
  /* a thrown egg hitting a wall at least this hard (tiles/s, into the wall) splats there (the browser's drawing) */
  splatSpeed: 2.5,
  interceptTicks: 3 * TICK_RATE,
  interceptSpeed: 0.45,
  bankTicks: Math.round(1.5 * TICK_RATE),
  /* after a goal, and at the start of a game: this long with the egg off the field and nobody steering ("huddle up") */
  goalTicks: 3 * TICK_RATE,
  /* then the huddle: everyone pops and comes back on a random tile around the middle after the respawn time; play
     starts this long after the huddle began */
  kickoffTicks: 5 * TICK_RATE,
  /* huddle tiles: 0 to this many tiles back from the egg's spot into the team's own half, and up to huddleSide either
     side of it */
  huddleBack: 10,
  huddleSide: 5,
  /* the egg scores, or counts as caught in the zone, once the holder's ball overlaps an end zone tile by this much */
  zoneOverlap: m(0.01),
  postRadius: m(0.14),
} as const;

/* Frisbee (MapDef.mode 'disc', shared/modes.ts): Eggball with a disc. Catch it and you can't move; nobody can pop you
   while you hold it; throw it within the stall time (rules.ts discStall, 3 s) or it goes to the nearest opponent. A
   throw that hits a wall, or lands (DISC.flightTicks, or too slow), is a turnover: it lies there for the other team to
   pick up. Catch a teammate's throw in your end zone to score. Same server class and browser code as the egg, with
   these numbers. */
export const DISC = {
  radius: m(0.13),
  density: 2,
  restitution: 0.2,
  friction: 0.3,
  /* it glides: less drag than the egg */
  damping: sameDamping(0.5),
  angularDamping: sameDamping(0.5),
  /* 7 m/s from just in front of the thrower */
  throwSpeed: m(7),
  throwOffset: m(0.34),
  catchDist: m(0.19 + 0.13),
  /* a throw lands this long after it left, or sooner once it's this slow (tiles/s) */
  flightTicks: Math.round(1.8 * TICK_RATE),
  landSpeed: 2,
} as const;

/* What the client needs to know, in GameState.egg. */
export interface EggState {
  /* 'play': in play; 'goal': just scored (or the game is about to start), the egg is off the field and nobody steers
     until `until`; 'kickoff': the huddle, everyone popped and coming back around the middle, nobody steers until
     `until` */
  phase: 'play' | 'goal' | 'kickoff';
  /* who has it (0 = loose or off the field). Through a huddle the holder may be waiting to respawn. */
  holder: number;
  /* the last throw: who, and when (server tick) */
  thrower: number;
  thrownAt: number;
  /* the tick the current goal pause or huddle ends */
  until: number;
  /* the team kicking off */
  kick: number;
  /* Eggball's halves (server egg.rs egg_half_time): 1 the first half, 2 the second, when each side scores in the end
     zone the other did; missing: a game without halves (no clock, Frisbee, Basketball) or an older room */
  half?: 1 | 2;
  /* Eggball's added time (server eggadd.rs), only while it runs: the half, the seconds added (the stops where the egg was
     not live, at most 60), the tick it ends; missing: none running, a game without halves or an older room */
  add?: { h: 1 | 2; n: number; ends: number };
  /* the throw in the air first touched a wall (or a spike) on this server tick; 0 or missing: it hasn't, or it's been
     caught or dropped since */
  bounceAt?: number;
  /* Frisbee: it's a disc (DISC); the holder must throw by this tick (stall); a loose disc only this team may pick up
     (a turnover; 0 or missing: anyone) */
  disc?: 1;
  stall?: number;
  side?: number;
  /* Basketball (mini-game, shared/minis/groupF.ts): a ball on a gravity map that falls slowly (HOOP.gravity), scored by
     dropping it through the hoop (an end zone strip in the air), never by carrying it in */
  hoop?: 1;
}

/* A bank shot is on: the egg is loose from a throw that has touched a wall, and it's less than EGG.bankTicks since the
   throw. How much of that window is left (near 1 just after the throw, near 0 at the end), or null. */
export function eggBankLive(egg: EggState | undefined, tick: number): number | null {
  if (!egg || egg.holder || !egg.thrower || !egg.bounceAt || egg.phase !== 'play') return null;
  /* (a drawn tick can trail the server's a little: before the hit counts as at the hit) */
  const since = Math.max(0, Math.max(tick, egg.bounceAt) - egg.thrownAt);
  if (since >= EGG.bankTicks) return null;
  return 1 - since / EGG.bankTicks;
}

/* Just after a throw: 0 at the throw, 1 once the slow is over (null when it isn't the thrower or it's over). For
   drawing the slow on the thrower. */
export function eggThrowEase(egg: EggState | undefined, id: number, tick: number): number | null {
  if (!egg || egg.thrower !== id || egg.holder === id) return null;
  const since = tick - egg.thrownAt;
  if (since < 0 || since >= EGG.throwerSlowTicks) return null;
  return since / EGG.throwerSlowTicks;
}

export const discGrabbable = (e: Pick<EggState, 'side' | 'holder'>, team: number, flying = false) => flying || !!e.holder || !e.side || team === e.side;

/* A unit vector, or null for nothing usable (zero length, NaN, infinities). */
export function unit(x: number, y: number): [number, number] | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const l = Math.hypot(x, y);
  return l > 1e-6 ? [x / l, y / l] : null;
}

/* the body numbers for an egg or a disc */
export const eggOrDisc = (disc: boolean | undefined) => (disc ? DISC : EGG);

/* Basketball: the egg's share of the map's gravity (a slow, floaty arc), and what a basket is worth */
export const HOOP = {
  gravity: 0.38,
  points: 2,
  /* a throw's speed, tiles/s (slower than the egg's: it has to come down again), and the air's drag on it (much less
     than the egg's, so a shot arcs all the way) */
  throwSpeed: 9,
  damping: sameDamping(0.12),
} as const;

/* Nobody steers: the pause after a goal, and the huddle. Balls still roll on and slow down. */
export const eggFrozen = (egg: EggState | undefined, tick: number) => !!egg && (egg.phase === 'goal' || egg.phase === 'kickoff') && tick < egg.until;

/* How much of normal top speed a ball gets: a little slower holding the egg, half for a second after a throw. */
export function eggSpeedScale(egg: EggState | undefined, id: number, tick: number) {
  if (!egg) return 1;
  /* (Frisbee: no slow after a throw; the holder doesn't move at all: eggPinned) */
  if (egg.disc) return 1;
  if (egg.holder === id) return EGG.holderSpeed;
  return eggThrowEase(egg, id, tick) === null ? 1 : EGG.throwerSpeed;
}

/* Frisbee: the disc's holder can't move (held still every tick, here and in prediction) */
export const eggPinned = (egg: EggState | undefined, id: number) => !!egg?.disc && egg.holder === id && egg.phase === 'play';

/* May the thrower catch their own throw? Once it has been out of their reach (it starts just outside it), or once it
   has touched a wall (a throw from right against a wall starts at the wall's face, so inside their reach). A room from
   before egg-self-pass; a room that says RoomInfo.sp: once it has flown that many ticks (game/eggPredict.ts skip). */
export const selfCatchOk = (clear: boolean, bounced: boolean) => clear || bounced;

interface Hoop { x0: number; x1: number; y: number; team: number }
export function hoopsOf(map: ParsedMap): Hoop[] {
  const cells = map.features.filter((f) => f.type === 'endzone' && !f.layer).map((f) => [f.x, f.y, f.team ?? 0] as [number, number, number]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const out: Hoop[] = [];
  for (const [x, y, team] of cells) {
    const last = out[out.length - 1];
    if (last && last.y === y && last.x1 === x && last.team === team) last.x1 = x + 1;
    else out.push({ x0: x, x1: x + 1, y, team });
  }
  return out;
}

