import { ROOM_STALE_MS } from './reportPace';
import { PLACE_FRESH_MS } from './placeFresh';

/* how long past its last report a room may stay listed while its process answers and its reports don't arrive */
export const ROOM_HOLD_MS = 180_000;
/* a process's answer counts as current this long (rustRooms.ts RUST_PLACE_FRESH_MS, placeFresh.ts) */
const PROC_FRESH_MS = PLACE_FRESH_MS;
/* the longest room id (a public room's name is under 40, a custom game's code 6) */
export const ROOM_ID_MAX = 80;
const ROOM_ID_RE = new RegExp(`^[A-Za-z0-9_-]{1,${ROOM_ID_MAX}}$`);
export const isRoomId = (x: unknown): x is string => typeof x === 'string' && ROOM_ID_RE.test(x);
/* rooms past WORLD_MAX_ROOMS that placements already under the ceiling (worker.ts fits) may still write: several
   placed in the same moment each passed it */
const PLACE_SLACK = 256;

/* One process's run as its /healthz answers showed it. since: when the first answer of this run arrived; last: when
   the latest answer of this run was asked; prevAsk: when the last answer of the run before was asked (null: none seen) */
export interface Gen {
  boot: string;
  since: number;
  last: number;
  prevAsk: number | null;
}
/* an answer: asked at `at`, arrived at `got` */
interface GenAnswer {
  ok: boolean;
  boot?: string | null;
  at: number;
  got?: number;
}
/* the run after this answer. A failed read says nothing (the run stays); an answer without a boot is a build that
   names none: identity unknown from here, nothing is proven by it */
export function genNext(g: Gen | undefined, a: GenAnswer): Gen | undefined {
  if (!a.ok) return g;
  if (typeof a.boot !== 'string' || !a.boot) return undefined;
  const got = Math.max(a.at, a.got ?? a.at);
  if (!g) return { boot: a.boot, since: got, last: a.at, prevAsk: null };
  /* (an answer asked before the latest one changes nothing: reads of one address never overlap, hostPick.ts) */
  if (a.at < g.last) return g;
  if (g.boot === a.boot) return g.last === a.at ? g : { ...g, last: a.at };
  return { boot: a.boot, since: got, last: a.at, prevAsk: g.last };
}

type Who = 'placed' | 'handed' | 'own' | 'old' | 'unproven';
/* the entry's part read here: at, its last report (or its placement, or its handover); heard: its process reported it;
   handed: a roll moved it to the pair's other port and that process has not reported it; boot: the run its report named */
interface LifeEntry {
  at: number;
  heard?: boolean;
  handed?: number;
  boot?: string;
}
/* Whose run the entry is, against its process's run:
   - own: its report named this boot, or arrived between two answers of this run (a run that stopped never comes back
     with the same boot, so the process reporting then was this one);
   - old: its report named another boot and arrived before this run was last asked (so that run ended first), or it
     arrived no later than the last ask the run before answered (this run started after that answer);
   - unproven: anything else that was reported. */
export function whoIs(e: LifeEntry, g: Gen | undefined): Who {
  if (e.handed !== undefined) return 'handed';
  if (!e.heard) return 'placed';
  if (!g) return 'unproven';
  if (e.boot !== undefined) return e.boot === g.boot ? 'own' : e.at <= g.last ? 'old' : 'unproven';
  if (g.prevAsk !== null && e.at <= g.prevAsk) return 'old';
  return e.at >= g.since && e.at <= g.last ? 'own' : 'unproven';
}

type ProcNow = 'ok' | 'draining' | 'failed' | 'none' | 'aged';
export function procNow(h: { ok: boolean; draining: boolean; at: number } | undefined, mark: boolean, now: number): ProcNow {
  if (mark) return 'draining';
  if (!h) return 'none';
  if (!h.ok) return 'failed';
  if (h.draining) return 'draining';
  return now - h.at > PROC_FRESH_MS ? 'aged' : 'ok';
}

type Age = 'fresh' | 'late-quiet' | 'late-loud' | 'over';
/* the entry's age: fresh within ROOM_STALE_MS of its last report; late up to ROOM_HOLD_MS, quiet while World took no
   report at all from its process for ROOM_STALE_MS (procHeard: the path or World is behind, not this room closed: a
   process that reports sends every room at least every beat), loud while it still reports others; over past that */
export function ageOf(e: { at: number }, procHeard: number | undefined, now: number): Age {
  const d = now - e.at;
  if (d <= ROOM_STALE_MS) return 'fresh';
  if (d > ROOM_HOLD_MS) return 'over';
  return procHeard !== undefined && now - procHeard > ROOM_STALE_MS ? 'late-quiet' : 'late-loud';
}

type Keep = 'list' | 'hold' | 'drop';
interface Verdict {
  /* Quick Play may put a join in it (the caller's own rules, shares and seats, still apply) */
  offer: boolean;
  /* list: in the directory; hold: kept past the stale line; drop: taken out */
  keep: Keep;
}
export function verdict(who: Who, proc: ProcNow, age: Age): Verdict {
  if (who === 'old' || age === 'over' || age === 'late-loud') return { offer: false, keep: 'drop' };
  if (age === 'fresh') return { offer: proc === 'ok' || proc === 'none' || proc === 'aged', keep: 'list' };
  return who === 'own' && proc === 'ok' ? { offer: true, keep: 'hold' } : { offer: false, keep: 'drop' };
}

export function admitWhy(o: { id: unknown; how: 'place' | 'report' | 'handover'; isNew: boolean; size: number; worldMax: number; owner: string | null; owned: number; procLimit: number }): string | null {
  if (typeof o.id !== 'string' || !o.id || o.id.length > ROOM_ID_MAX) return 'its id is not a short string';
  if (o.isNew && o.size >= o.worldMax + (o.how === 'place' ? PLACE_SLACK : 0)) return `World holds ${o.size} rooms, WORLD_MAX_ROOMS is ${o.worldMax}`;
  if (o.how !== 'place' && o.owner !== null && o.owned >= o.procLimit) return `${o.owner} already holds ${o.owned} rooms here, the most it can (${o.procLimit})`;
  return null;
}
