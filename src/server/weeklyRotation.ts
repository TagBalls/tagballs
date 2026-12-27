import type { Db, UserRow } from './db';
import { BAYES, poolRatings } from './mapRank';
import { logStaff } from './staff';
import { WEEKLY, nextWeeks, weekOf, weekPick, weekStart, type WeekMap, type WeekView } from '../shared/weeklyRotation';
import { WEEKLY_ON } from '../shared/weeklyRotationLive';

const KEY = 'weekly-rotation';
const PINS_KEY = 'weekly-pins';

interface Frozen { week: number; pool: string[]; favs: string[]; maps: string[] }
type Pins = { in: string[]; out: string[] };

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
function read<T>(db: Db, key: string, fallback: T): T {
  try {
    return (JSON.parse(db.setting(key) ?? 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function favoritesOf(db: Db, pool: readonly string[], now = Date.now()): string[] {
  const r = poolRatings(db, pool);
  const score = (id: string) => {
    const x = r.get(id);
    if (!x || (!x.plays && !x.rated && !x.featured)) return -1;
    /* the like share once a few people rated it, weighed by how much it's played */
    return (x.featured ? 100 : 0) + (x.rated >= BAYES.min ? x.bayes : BAYES.prior) * Math.log2(2 + x.plays) + 0.05 * (x.favs ?? 0);
  };
  return pool
    .map((id) => [id, score(id)] as const)
    .filter(([, s]) => s >= 0)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, WEEKLY.favorites)
    .map(([id]) => id);
}

/* a week's saved set, made (and saved) now if it isn't yet or the pool moved on by more than half */
function frozen(db: Db, pool: readonly string[], week: number, now: number): Frozen {
  const all = read<{ weeks?: Frozen[] }>(db, KEY, {});
  const weeks = (Array.isArray(all.weeks) ? all.weeks : []).filter((f) => f && Number.isInteger(f.week)).map((f) => ({ week: f.week, pool: strs(f.pool), favs: strs(f.favs), maps: strs(f.maps) }));
  const have = weeks.find((f) => f.week === week);
  const inPool = new Set(pool);
  if (have && have.pool.filter((id) => inPool.has(id)).length * 2 >= pool.length) return have;
  const favs = favoritesOf(db, pool, now);
  const made: Frozen = { week, pool: [...pool], favs, maps: weekPick(pool, favs, week) };
  /* keep last week, this week and the next */
  const cur = weekOf(now);
  db.setSetting(KEY, JSON.stringify({ weeks: [...weeks.filter((f) => f.week !== week && f.week >= cur - 1), made].sort((a, b) => a.week - b.week).slice(-4) }));
  return made;
}

function allPins(db: Db): Record<string, Pins> {
  const raw = read<Record<string, unknown>>(db, PINS_KEY, {});
  const out: Record<string, Pins> = {};
  for (const [k, v] of Object.entries(raw && typeof raw === 'object' ? raw : {})) out[k] = { in: strs((v as Pins)?.in), out: strs((v as Pins)?.out) };
  return out;
}
const pinsFor = (db: Db, week: number): Pins => allPins(db)[week] ?? { in: [], out: [] };
/* every map pinned in for this week or the next (their versions stay locked like the pool's: api.pinSync) */
export function pinnedIn(db: Db, now = Date.now()) {
  const w = weekOf(now), p = allPins(db);
  return [...new Set([...(p[w]?.in ?? []), ...(p[w + 1]?.in ?? [])])];
}

function setPin(db: Db, week: number, id: string, pin: 'in' | 'out' | 'clear', now = Date.now()) {
  const p = allPins(db);
  const cur = weekOf(now);
  const w = p[week] ?? { in: [], out: [] };
  w.in = w.in.filter((x) => x !== id);
  w.out = w.out.filter((x) => x !== id);
  if (pin === 'in') w.in.push(id);
  if (pin === 'out') w.out.push(id);
  p[week] = w;
  /* old weeks go */
  for (const k of Object.keys(p)) if (Number(k) < cur || (!p[k].in.length && !p[k].out.length)) delete p[k];
  db.setSetting(PINS_KEY, JSON.stringify(p));
}

interface WeekSet { week: number; maps: string[]; favs: Set<string>; added: Set<string>; pinned: Set<string>; out: Set<string> }

/* The capture the flag maps a week plays, from the pool (the queue's saved or default rotation, hidden maps already
   left out). `fits`: whether a pinned-in map still may play (public, capture the flag). */
function weekSet(db: Db, pool: readonly string[], week: number, opts: { now?: number; fits?: (id: string) => boolean } = {}): WeekSet {
  const now = opts.now ?? Date.now();
  const f = frozen(db, pool, week, now);
  const inPool = new Set(pool);
  const pins = pinsFor(db, week);
  const added = pool.filter((id) => !f.pool.includes(id));
  const out = new Set(pins.out);
  const pinned = pins.in.filter((id) => !out.has(id) && (inPool.has(id) || (opts.fits?.(id) ?? false)));
  const maps = [...new Set([...f.maps.filter((id) => inPool.has(id)), ...added, ...pinned])].filter((id) => !out.has(id));
  return { week, maps, favs: new Set(f.favs), added: new Set(added), pinned: new Set(pinned), out };
}

/* this week's set, after making sure next week's is saved too (so the preview is what plays) */
export function thisWeek(db: Db, pool: readonly string[], opts: { now?: number; fits?: (id: string) => boolean } = {}): WeekSet {
  const now = opts.now ?? Date.now();
  const w = weekOf(now);
  const set = weekSet(db, pool, w, { ...opts, now });
  frozen(db, pool, w + 1, now);
  return set;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

interface WeekCtx {
  db: Db;
  user: UserRow | null;
  canMaps: (u: UserRow) => boolean;
  /* the capture the flag pool (saved or default rotation, less hidden maps) */
  pool: () => string[];
  /* a map's name, maker and mode, or null when it can't be shown */
  info: (id: string) => { name: string; author?: string; editors?: string[]; mode: string } | null;
  /* may play in the capture the flag queue (pins) */
  fits: (id: string) => boolean;
  /* after a pin: map version locks follow (api.pinSync) */
  changed: () => void;
}

export async function weekRoute(ctx: WeekCtx, req: Request, path: string, now = Date.now()): Promise<Response | null> {
  if (path !== '/api/rotation/week') return null;
  const { db, user } = ctx;
  const w = weekOf(now);
  if (req.method === 'POST') {
    if (!WEEKLY_ON) return json(404, { error: 'Not found.' });
    if (!user || !ctx.canMaps(user)) return json(403, { error: 'Map editors only.' });
    let b: Record<string, unknown> = {};
    try {
      b = (await req.json()) as Record<string, unknown>;
    } catch {
      /* checked below */
    }
    const id = typeof b.id === 'string' ? b.id : '';
    const pin = b.pin;
    if (!id || (pin !== 'in' && pin !== 'out' && pin !== 'clear') || (b.week !== 'now' && b.week !== 'next')) return json(400, { error: 'Send { week, id, pin }.' });
    const pool = ctx.pool();
    if (pin === 'in' && !pool.includes(id) && !ctx.fits(id)) return json(400, { error: 'Not a capture the flag map for Quick Play.' });
    const week = b.week === 'next' ? w + 1 : w;
    setPin(db, week, id, pin, now);
    const name = ctx.info(id)?.name ?? id;
    logStaff(db.sql, user, 'rotation', { kind: 'site', name: 'Weekly rotation' }, `${pin === 'clear' ? 'Unpinned' : pin === 'in' ? 'Put in' : 'Took out'} ${name}, week of ${new Date(weekStart(week)).toISOString().slice(0, 10)}`);
    ctx.changed();
  } else if (req.method !== 'GET') return null;
  return json(200, weekView(ctx, now));
}

function weekView(ctx: WeekCtx, now = Date.now()): WeekView {
  const { db, user } = ctx;
  const w = weekOf(now);
  const pool = ctx.pool();
  const row = (id: string, s: WeekSet): WeekMap | null => {
    const i = ctx.info(id);
    if (!i) return null;
    return { id, name: i.name, author: i.author, ...(i.editors ? { editors: i.editors } : {}), mode: i.mode, ...(s.favs.has(id) ? { fav: true } : {}), ...(s.pinned.has(id) ? { pinned: true } : {}), ...(s.added.has(id) && !s.pinned.has(id) ? { added: true } : {}) };
  };
  const byName = (a: WeekMap, b: WeekMap) => a.name.localeCompare(b.name);
  const base = { week: w, starts: weekStart(w), ends: weekStart(w + 1) };
  if (!WEEKLY_ON) {
    const all: WeekSet = { week: w, maps: pool, favs: new Set(), added: new Set(), pinned: new Set(), out: new Set() };
    const now_ = pool.map((id) => row(id, all)).filter((x): x is WeekMap => !!x).sort(byName);
    return { on: false, ...base, now: now_, next: now_, later: [] };
  }
  const cur = thisWeek(db, pool, { now, fits: ctx.fits });
  const nxt = weekSet(db, pool, w + 1, { now, fits: ctx.fits });
  const shown = new Set([...cur.maps, ...nxt.maps]);
  const rest = pool.filter((id) => !shown.has(id));
  /* (later weeks aren't saved yet: worked out from this week's favorites, the same pick) */
  const back = nextWeeks(pool, [...cur.favs], w + 2, rest);
  const later = rest
    .map((id) => {
      const r = row(id, cur);
      const b = back.get(id);
      return r ? { ...r, back: b === null || b === undefined ? null : weekStart(b) } : null;
    })
    .filter((x): x is WeekMap & { back: number | null } => !!x)
    .sort((a, b) => (a.back ?? Infinity) - (b.back ?? Infinity) || byName(a, b));
  return {
    on: true,
    ...base,
    now: cur.maps.map((id) => row(id, cur)).filter((x): x is WeekMap => !!x).sort(byName),
    next: nxt.maps.map((id) => row(id, nxt)).filter((x): x is WeekMap => !!x).sort(byName),
    later,
    ...(user && ctx.canMaps(user) ? { pins: { now: pinsFor(db, w), next: pinsFor(db, w + 1) } } : {}),
  };
}
