import { CROSS_REGION_LIVE } from '../shared/findGameLive';

export const REGIONS = ['wnam', 'enam', 'weur', 'apac', 'oc', 'sam'] as const;
export type Region = (typeof REGIONS)[number];
export const isRegion = (r: string | null | undefined): r is Region => !!r && (REGIONS as readonly string[]).includes(r);
/* a custom game's code starts with its region's letter, so a join goes to the right place */
/* (every code made so far starts with one of w, e, u, a, o: 's' was never a code's first letter) */
export const REGION_LETTER: Record<Region, string> = { wnam: 'w', enam: 'e', weur: 'u', apac: 'a', oc: 'o', sam: 's' };

/* roughly where each region's rooms run (lat, lon): San Jose, Ashburn, Frankfurt, Hong Kong, Sydney, São Paulo. Pings
   between them (regionPing, estPing) are estimates by distance, not measurements; South America's too. */
const AT: Record<Region, [number, number]> = { wnam: [37.4, -121.9], enam: [39.0, -77.5], weur: [50.1, 8.7], apac: [22.3, 114.2], oc: [-33.9, 151.2], sam: [-23.5, -46.6] };

/* Cloudflare data centers in western North America (IATA codes); the rest of North America is US East */
const WEST_COLOS = new Set([
  'SJC', 'SFO', 'OAK', 'LAX', 'BUR', 'SAN', 'SMF', 'FAT', 'SEA', 'PDX', 'GEG', 'BOI', 'SLC', 'LAS', 'PHX', 'TUS', 'ABQ', 'DEN', 'COS', 'HNL', 'ANC', 'YVR', 'YYC', 'YEG',
]);

/* a far room is joined on auto only when its estimated round trip is at most this (ms): the middle of the US to
   either coast passes, coast to coast (about 60 ms, more with home wifi) doesn't */
const FAR_OK_MS = 40;

export const CROSS_MAX_MS = 250;
export const CROSS_NEAR_MS = 90;
/* nobody anywhere and no room box at home: the nearest box region within this (a new room, not people to join) */
const BOX_MAX_MS = 180;
/* a room on our own box (Dedicated) before one on Cloud, among rooms with people at similar ping (shared/roomRuns.ts) */
const boxFirst = (r: { runsOn?: string }) => (r.runsOn === 'dedicated' ? 1 : 0);

export interface Geo {
  continent?: string;
  country?: string;
  colo?: string;
  latitude?: string | number;
  longitude?: string | number;
}

export interface Where {
  region: Region;
  /* the player picked this Server (Settings, Network): only this region */
  picked: boolean;
  lat?: number;
  lon?: number;
  /* the two-letter country Cloudflare saw (request.cf.country), and the region nearest the player even when they
     picked another: whereStats.ts counts by them */
  cc?: string;
  near?: Region;
}

/* a two-letter country code, upper case; anything else is no country */
const cleanCc = (s: unknown): string | undefined => (typeof s === 'string' && /^[A-Za-z]{2}$/.test(s) ? s.toUpperCase() : undefined);

function km(a: [number, number], b: [number, number]) {
  const r = Math.PI / 180;
  const dLat = (b[0] - a[0]) * r, dLon = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function coords(cf: Geo | undefined): [number, number] | null {
  const lat = Number(cf?.latitude), lon = Number(cf?.longitude);
  if (cf?.latitude === undefined || cf?.longitude === undefined || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return [lat, lon];
}

function nearestRegion(cf: Geo | undefined): Region {
  if (cf?.continent === 'AF') return 'weur';
  if (cf?.continent === 'SA') return 'sam';
  const at = coords(cf);
  if (at) {
    let best: Region = 'wnam', d = Infinity;
    for (const r of REGIONS) {
      const x = km(at, AT[r]);
      if (x < d) [best, d] = [r, x];
    }
    return best;
  }
  const colo = String(cf?.colo ?? '').toUpperCase();
  switch (cf?.continent) {
    case 'NA': return colo && !WEST_COLOS.has(colo) ? 'enam' : 'wnam';
    case 'EU': return 'weur';
    case 'AS': return 'apac';
    case 'OC': return 'oc';
    default: return 'wnam';
  }
}

/* Where a request plays: the Server it asked for (a picked region), else the nearest one. */
export function whereFrom(cf: Geo | undefined, chosen: string | null | undefined): Where {
  const at = coords(cf);
  const geo = at ? { lat: Math.round(at[0] * 10) / 10, lon: Math.round(at[1] * 10) / 10 } : {};
  const near = nearestRegion(cf);
  const cc = cleanCc(cf?.country);
  const more = { near, ...(cc ? { cc } : {}) };
  return isRegion(chosen) ? { region: chosen, picked: true, ...geo, ...more } : { region: near, picked: false, ...geo, ...more };
}

/* About how long a round trip from this player to a room in `r` takes (ms): fiber, routing and a little for the
   last hop. Without a location, from the middle of their own region. */
export function estPing(w: Where, r: Region): number {
  const from: [number, number] = w.lat !== undefined && w.lon !== undefined ? [w.lat, w.lon] : AT[w.region];
  return Math.round(8 + km(from, AT[r]) / 80);
}

/* About how long a round trip between two regions' rooms takes (ms), by the same rule: for gathering across regions */
export function regionPing(a: Region, b: Region): number {
  return Math.round(8 + km(AT[a], AT[b]) / 80);
}

/* Whether a player may be put in a room in `r`: their own region, or on auto one near enough. */
export function accepts(w: Where, r: string): boolean {
  if (r === w.region) return true;
  return !w.picked && isRegion(r) && estPing(w, r) <= FAR_OK_MS;
}

/* Quick Play's pick among open rooms: the fullest one with people in the player's region; on auto, failing that, the
   nearest room with people that's near enough; then an empty one at home. null: start a new room at home.
   `alike` (0 to 1): how much a room's players are like this one (signed in or guests). Among rooms at home with
   people, a mostly alike room comes first; it never starts a new room or skips a room with people for it. */
let PICK_KEPT = true;
export function pickRoom<T extends { region: string; humans: number; runsOn?: string }>(open: T[], w: Where, alike?: (r: T) => number): T | null {
  const fits = (r: T) => (alike && r.humans > 0 && alike(r) >= 0.5 ? 1 : 0);
  const home = open.filter((r) => r.region === w.region).sort((a, b) => fits(b) - fits(a) || Number(b.humans > 0) - Number(a.humans > 0) || boxFirst(b) - boxFirst(a) || b.humans - a.humans);
  if (home[0] && home[0].humans > 0) return home[0];
  if (!w.picked) {
    const pingOf = new Map<Region, number>();
    const ep = PICK_KEPT
      ? (r: Region) => {
          let v = pingOf.get(r);
          if (v === undefined) pingOf.set(r, (v = estPing(w, r)));
          return v;
        }
      : (r: Region) => estPing(w, r);
    const ok = PICK_KEPT ? (r: string) => isRegion(r) && ep(r) <= FAR_OK_MS : (r: string) => accepts(w, r);
    const far = open
      .filter((r) => r.region !== w.region && r.humans > 0 && ok(r.region))
      .sort((a, b) => ep(a.region as Region) - ep(b.region as Region) || b.humans - a.humans);
    if (far[0]) return far[0];
    /* across regions: the nearest room with people within CROSS_MAX_MS beats an empty room at home */
    if (CROSS_REGION_LIVE) {
      const cross = open
        .filter((r) => r.region !== w.region && r.humans > 0 && isRegion(r.region) && ep(r.region) <= CROSS_MAX_MS)
        .sort((a, b) => ep(a.region as Region) - ep(b.region as Region) || b.humans - a.humans);
      if (cross[0]) return cross[0];
    }
  }
  return home[0] ?? null;
}

export function parseRegionSet(v: string | null | undefined): Region[] | null {
  if (!v) return null;
  const out = [...new Set(v.split(',').filter(isRegion))];
  return out.length ? out : null;
}
/* Quick Play's pick, one rule for World and the Node server. A set (or a picked Server, a set of one): the fullest room
   with people in its regions, best region first (by measured ping, else estimated), else an empty one there, else a new
   room in its best region; never outside it. Automatic: by measured ping (pickByPing), else by estimate (pickRoom).
   A room whose region isn't one of ours (the Node dev server's 'local') counts as the player's own on Automatic, and
   is outside any set. */
export function choosePublic<T extends { region: string; humans: number }>(open: T[], o: { where: Where; pings?: Pings | null; set?: Region[] | null; alike?: (r: T) => number; boxes?: Region[]; homeOnly?: boolean }): { room: T | null; region: Region } {
  const w = o.where;
  const set = o.set ?? (w.picked || o.homeOnly ? [w.region] : null);
  /* (a room in no region of ours, the dev server's 'local': yours on Automatic, outside any set) */
  const boxed = new Set<string>(o.boxes ?? []);
  if (PICK_KEPT && open.every((src) => isRegion(src.region))) {
    type U = T & { region: Region; runsOn?: string };
    const rooms = open as U[];
    const view = boxed.size ? rooms.filter((v) => !(v.humans === 0 && v.runsOn === 'cloud' && boxed.has(v.region))) : rooms;
    return pickIn(view, (v) => v, o.alike);
  }
  const view = open
    .filter((src) => isRegion(src.region) || !set)
    .map((src) => ({ src, region: isRegion(src.region) ? src.region : w.region, humans: src.humans, runsOn: (src as { runsOn?: string }).runsOn }))
    .filter((v) => !(v.humans === 0 && v.runsOn === 'cloud' && boxed.has(v.region)));
  type V = (typeof view)[number];
  return pickIn(view, (v: V) => v.src, o.alike ? (v: V) => o.alike!(v.src) : undefined);
  /* (the pick over the view: a room's src is the room the answer names) */
  function pickIn<V extends { region: Region; humans: number; runsOn?: string }>(view: V[], srcOf: (v: V) => T, alike: ((v: V) => number) | undefined): { room: T | null; region: Region } {
    if (set) {
      const rank = (r: Region) => o.pings?.[r] ?? estPing(w, r);
      const order = [...set].sort((a, b) => rank(a) - rank(b));
      for (const region of order) {
        const here = view.filter((v) => v.region === region && v.humans > 0).sort((a, b) => (alike ? Number(alike(b) >= 0.5) - Number(alike(a) >= 0.5) : 0) || b.humans - a.humans);
        if (here[0]) return { room: srcOf(here[0]), region };
      }
      for (const region of order) {
        const empty = view.find((v) => v.region === region);
        if (empty) return { room: srcOf(empty), region };
      }
      return { room: null, region: order[0] };
    }
    const auto = o.pings ? (() => { const r = pickByPing(view, o.pings!, alike); return { room: r.room, region: r.region }; })() : (() => { const r = pickRoom(view, w, alike); return { room: r, region: w.region }; })();
    /* nobody to play with, no box at home: the nearest box region within reach (an empty room there, else a new one) */
    if ((!auto.room || auto.room.humans === 0) && o.boxes?.length && !o.boxes.includes(w.region)) {
      const rank = (r: Region) => o.pings?.[r] ?? estPing(w, r);
      const box = o.boxes.filter((r) => rank(r) <= BOX_MAX_MS).sort((a, b) => rank(a) - rank(b))[0];
      if (box) {
        const empty = view.find((v) => v.region === box);
        return { room: empty ? srcOf(empty) : null, region: box };
      }
    }
    return { room: auto.room ? srcOf(auto.room) : null, region: auto.region };
  }
}

/* ---------- passing it on ---------- */

export function setWhere(h: Headers, w: Where) {
  h.set('x-region', w.region);
  h.set('x-region-pick', w.picked ? '1' : '0');
  if (w.lat !== undefined && w.lon !== undefined) h.set('x-geo', `${w.lat},${w.lon}`);
  else h.delete('x-geo');
  if (w.cc) h.set('x-cc', w.cc);
  else h.delete('x-cc');
  if (w.near) h.set('x-near', w.near);
  else h.delete('x-near');
}

function parse(region: string | null, pick: string | null, geo: string | null, cc?: string | null, near?: string | null): Where {
  const w: Where = { region: isRegion(region) ? region : 'wnam', picked: pick === '1' };
  const c = cleanCc(cc);
  if (c) w.cc = c;
  if (isRegion(near)) w.near = near;
  const m = /^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(geo ?? '');
  if (m && Math.abs(Number(m[1])) <= 90 && Math.abs(Number(m[2])) <= 180) [w.lat, w.lon] = [Number(m[1]), Number(m[2])];
  return w;
}

export const whereOf = (h: Headers): Where => parse(h.get('x-region'), h.get('x-region-pick'), h.get('x-geo'), h.get('x-cc'), h.get('x-near'));
export const whereOfParams = (q: URLSearchParams): Where => parse(q.get('region'), q.get('pick'), q.get('geo'), q.get('cc'), q.get('near'));
export function whereParams(q: URLSearchParams, w: Where) {
  q.set('region', w.region);
  q.set('pick', w.picked ? '1' : '0');
  if (w.lat !== undefined && w.lon !== undefined) q.set('geo', `${w.lat},${w.lon}`);
  if (w.cc) q.set('cc', w.cc);
  if (w.near) q.set('near', w.near);
}

export type Pings = Partial<Record<Region, number>>;
export function parsePings(s: string | null | undefined): Pings | null {
  if (!s) return null;
  const out: Pings = {};
  for (const part of s.split('-').slice(0, REGIONS.length)) {
    const [r, ms] = part.split('.');
    const n = Number(ms);
    if (isRegion(r) && Number.isFinite(n) && n > 0 && n < 5000) out[r] = Math.round(n);
  }
  return Object.keys(out).length ? out : null;
}
/* how much worse than the best a region may be and still count as near (ms) */
const PING_NEAR_MS = 40;
/* The pick by ping: regions in ping order, those within PING_NEAR_MS of the best. The first of them with an open room
   with people gets you (the fullest there, alike rooms first); across regions (CROSS_REGION_LIVE), then a room with
   people in the nearest region measured within CROSS_MAX_MS; a Dedicated room before a Cloud one among regions of
   similar ping (PING_NEAR_MS); then an open room in the nearest region that has
   one (a region with none open is full for this join: the next best is tried); else a new room in the best region. */
function pickByPing<T extends { region: string; humans: number; runsOn?: string }>(open: T[], pings: Pings, alike?: (r: T) => number): { room: T | null; region: Region } {
  const order = (Object.entries(pings) as [Region, number][]).sort((a, b) => a[1] - b[1]);
  const best = order[0][1];
  const near = order.filter(([, ms]) => ms <= best + PING_NEAR_MS).map(([r]) => r);
  const fits = (r: T) => (alike && alike(r) >= 0.5 ? 1 : 0);
  /* (people in the near regions: a Dedicated room first, then the nearer region, alike rooms, the fullest) */
  const rank = (r: T) => near.indexOf(r.region as Region);
  const here = open.filter((r) => near.includes(r.region as Region) && r.humans > 0).sort((a, b) => boxFirst(b) - boxFirst(a) || rank(a) - rank(b) || fits(b) - fits(a) || b.humans - a.humans);
  if (here[0]) return { room: here[0], region: here[0].region as Region };
  if (CROSS_REGION_LIVE) {
    for (const [region, ms] of order) {
      if (ms > CROSS_MAX_MS || near.includes(region)) continue;
      const there = open.filter((r) => r.region === region && r.humans > 0).sort((a, b) => boxFirst(b) - boxFirst(a) || b.humans - a.humans);
      if (there[0]) return { room: there[0], region };
    }
  }
  /* (no people near: an open room in the nearest region that has one, a region with none being full for this join) */
  for (const region of near) {
    const room = open.find((r) => r.region === region);
    if (room) return { room, region };
  }
  return { room: null, region: near[0] };
}
