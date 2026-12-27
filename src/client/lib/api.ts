import type { MapDef } from '../../shared/map';
import type { MapVisibility } from '../../shared/mapVisibility';
import type { Rules } from '../../shared/rules';
import { getSettings } from './settings';
import { markStartNow, pendingSetup, runsPick, type SetupList } from './setup';
import { loadBuiltinMaps } from './builtinMaps';
import { cachedAnswer, freshFor, keepAnswer, wrote } from './pageCache';
import { serverText } from './serverText';
import { noteServerDate } from './serverClock';

/* The same GET asked again while the first is still on its way (several parts of a page loading at once: the friends
   list, your teams, the store) shares that answer instead of asking twice. Nothing is kept after it arrives. */
const inflight = new Map<string, Promise<unknown>>();
/* Page data (lists, map pages, boards, profiles, the store...) loaded in the last 30 to 60 s comes from memory
   (lib/pageCache.ts); `fresh` skips that. A write that works drops what it could have changed. */
export function api<T = any>(path: string, opts: { method?: string; body?: unknown; fresh?: boolean; headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<T> {
  if ((opts.method ?? 'GET') !== 'GET' || opts.body) {
    return apiCall<T>(path, opts).then((r) => {
      wrote(path);
      return r;
    });
  }
  const key = `${getSettings().region}|${path}`;
  const kept = opts.fresh ? undefined : cachedAnswer(key, path);
  if (kept && !kept.stale) return Promise.resolve(kept.data as T);
  /* (a fresh read never joins one already on its way: that one may have left before a write it must see) */
  let p = opts.fresh ? undefined : (inflight.get(key) as Promise<T> | undefined);
  if (!p) {
    p = apiCall<T>(path, opts)
      .then((r) => {
        keepAnswer(key, path, r);
        return r;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  /* past fresh: what we had, now; the new answer is kept for next time */
  if (kept) {
    p.catch(() => {});
    return Promise.resolve(kept.data as T);
  }
  return p;
}

/* Ahead of a click (a link's page data, lib/lazyPage.ts routeData): only a path the cache keeps, and only when nothing
   for it is kept or on its way, so resting the pointer on links never asks twice. */
export function prefetchApi(path: string) {
  const key = `${getSettings().region}|${path}`;
  if (!freshFor(path) || inflight.has(key) || cachedAnswer(key, path)) return;
  void api(path).catch(() => {});
}

/* the Server setting (Settings, Network) goes with every call, so the waiting room, groups, scrims and new games use it
   too (the Worker reads it; auto sends nothing); also the ranked poll's worker (lib/queuePoll.ts) */
export function regionHeaders(): Record<string, string> {
  const region = getSettings().region;
  return region && region !== 'auto' ? { 'x-tb-region': region } : {};
}

/* (signal: the caller may abort it, lib/waitLine.ts Next game's 4 s limit) */
async function apiCall<T>(path: string, opts: { method?: string; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal }): Promise<T> {
  const headers: Record<string, string> = { ...opts.headers, ...regionHeaders() };
  if (opts.body) headers['content-type'] = 'application/json';
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  noteServerDate(res.headers.get('date'));
  const data = await res.json().catch(() => ({}));
  /* (the HTTP status rides on the error, so a caller can tell "slow down" or a server hiccup from a real answer) */
  /* (World's error by code, in the page's language, when it sent one: lib/serverText.ts) */
  /* (and the answer itself, for a refusal that says more: the store's new price, store.ts buyItem) */
  if (!res.ok) throw Object.assign(new Error(data.error != null ? serverText({ msg: data.error, c: data.code, p: data.params }) : `Request failed (${res.status}).`), { status: res.status, data });
  return data as T;
}

export interface Me {
  id: number;
  /* reserved, unique: the profile link /u/<name> */
  name: string;
  /* optional, not unique: shown in games instead of `name` */
  displayName: string | null;
  flair: string | null;
  xp: number;
  level: number;
  levelXp: number;
  nextLevelXp: number;
  created: number;
  flairs: { flair: string; earned: number }[];
  settings: Record<string, unknown>;
  cosmetics: { skin: string; horn: string; celeb: string; trail: string; pop?: string; spawn?: string; color?: string; banner?: string; frame?: string; plate?: string; emotes?: string[]; mark?: string; markTint?: string };
  google: boolean;
  /* store credits, and TagBalls Plus (plusUntil in ms, 0 = never) */
  credits?: number;
  gems?: number;
  plus?: boolean;
  plusUntil?: number;
  unlockAll?: boolean;
  /* times prestiged at 360° (server/prestige.ts), and thumbs-up received (server/thumbs.ts) */
  prestige?: number;
  thumbs?: number;
  hasPassword: boolean;
  /* Google can come off: the account still signs in without it here (server/api.ts signsInWithoutGoogle) */
  canUnlinkGoogle?: boolean;
  /* may set the Quick Play rotation and switch any room's map */
  admin?: boolean;
  staff?: import('../../shared/staff').StaffMe;
  /* muted by an admin until then (ms); 0 = not muted */
  mutedUntil?: number;
  /* the reserved name can change again from then (ms; 0 = now) */
  nameChangeAt?: number;
  /* rested bonus waiting from then if no game is played before (ms; 0 = not rested; server/records.ts RESTED) */
  restedFrom?: number;
  classicgame?: ClassicgameLinkInfo | null;
  /* server/privacy.ts: the age question answered (or not asked), an account under 13 (quick chat only, no voice,
     private profile, friends by code, no purchases), and when a requested deletion happens (ms; 0 = none) */
  ageAsked?: boolean;
  kid?: boolean;
  deleteAt?: number;
  /* the profile flag they picked (server/profileFlag.ts), and, while none is, the country they play from as a suggestion */
  flag?: string | null;
  flagHint?: string;
  /* the age answer: null (not asked), 'skipped', or a range id (shared/age.ts) */
  ageBand?: string | null;
  welcome?: { credits: number; gems: number; gemsReady: boolean };
}

export interface ClassicgameLinkInfo { id: string; name: string; verifiedName?: string; verified?: number }
export const classicgameDate = (ms?: number) => (ms ? new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '');
/* the profile page people see (the server reads the JSON at /profiles/<id>) */
export const classicgameProfileUrl = (id: string) => `https://classicgame.example/profile/${id}`;

/* What a player is called in games and on boards: the display name if set, otherwise the reserved name. */
/* the community server */
export const DISCORD_URL = 'https://discord.gg/Dhgz5UpYzz';

export const shownName = (u: { name: string; displayName?: string | null }) => u.displayName || u.name;

/* Votes and plays, on every map list entry and map GET. myVote is 0 when signed out. */
export interface MapRating {
  up: number;
  down: number;
  score: number;
  /* 1, -1, 2 for meh; 0 for none */
  myVote: -1 | 0 | 1 | 2;
  /* how many said meh */
  meh?: number;
  plays: number;
  featured: boolean;
  /* how many players favorited it, and whether you did (false signed out) */
  favs?: number;
  myFav?: boolean;
  /* only from /maps/<id>/vote: the signed-in player published it, so can't rate it */
  own?: boolean;
  /* only from /maps/<id>/vote, on a trial or hot map (server/maptests.ts): whether your rating counts toward the
     rotation, and why not (guest, play: didn't play a whole game of it, new: account under a week, own) */
  trial?: { status: 'testing' | 'hot'; counts: boolean; why?: 'guest' | 'play' | 'new' | 'own' };
  coins?: number;
}
/* match, updated, name and size: only in a paged search (?limit=…, server/mapSearch.ts) */
export type MapSort = 'hot' | 'trending' | 'hotnew' | 'playsweek' | 'top' | 'likes' | 'ratio' | 'plays' | 'new' | 'rotation' | 'picks' | 'favs' | 'match' | 'updated' | 'name' | 'size';

/* `visibility`: only on your own unlisted and private maps (everyone else gets public ones only, shared/mapVisibility.ts) */
export type MapEntry = MapDef & Partial<MapRating> & { builtin: boolean; created?: number; updated?: number; quality?: number; visibility?: MapVisibility };

/* 1 up, -1 down, 0 clears; answers with the map's new counts */
export const voteMap = (id: string, vote: -1 | 0 | 1 | 2) => api<MapRating>(`/maps/${encodeURIComponent(id)}/vote`, { method: 'POST', body: { vote } });

/* favorite (on) or not; answers with the map's new count */
export const favMap = (id: string, on: boolean) => api<{ myFav: boolean; favs: number }>(`/maps/${encodeURIComponent(id)}/fav`, { method: 'POST', body: { on } });

/* a map list as lists of lists show it: count and the first few map ids for a preview */
export interface ListSummary {
  id: string;
  name: string;
  public: boolean;
  created: number;
  updated: number;
  count: number;
  first: string[];
  /* with ?map=<id>: whether that map is in it */
  has?: boolean;
  /* the first map, for a picture (profiles, ?covers=1) */
  cover?: MapDef | null;
  /* /lists/starred: someone else's list you starred, and whose */
  starred?: boolean;
  owner?: { name: string; displayName: string | null };
}
/* a public list as the Maps page's Lists tab shows it (GET /api/lists/browse) */
export interface BrowseList {
  id: string;
  name: string;
  description: string;
  tags: string[];
  count: number;
  /* the first 4 maps, for the cover (null: too big to send) */
  covers: (MapDef | null)[];
  stars: number;
  myStar: boolean;
  plays: number;
  remixes: number;
  created: number;
  updated: number;
  mine: boolean;
  owner: { name: string; displayName: string | null };
}
export type ListSort = 'trending' | 'stars' | 'new' | 'plays' | 'updated';
/* star someone else's public list (on), or not; answers with its new count */
export const starList = (id: string, on: boolean) => api<{ myStar: boolean; stars: number }>(`/lists/${encodeURIComponent(id)}/star`, { method: 'POST', body: { on } });
export interface MapList {
  id: string;
  name: string;
  public: boolean;
  created: number;
  updated: number;
  mine: boolean;
  ids: string[];
  owner: { name: string; displayName: string | null } | null;
  maps?: MapEntry[];
  description?: string;
  tags?: string[];
  stars?: number;
  myStar?: boolean;
  plays?: number;
  remixes?: number;
  /* the list this one was remixed from, while it's public */
  remixedFrom?: { id: string; name: string; owner: { name: string; displayName: string | null } } | null;
}

/* A private game you host. Your last setup (lib/setup.ts) is applied when you reach its lobby: the map too unless
   you picked one (`mapId` or an editor `map`); `list` plays through that list, `pool` through those maps (from the first). */
/* `version`: one saved version of a published map (the map page's picker, server/mapPins.ts) */
/* `region`: this game's server (a link's, pages/BotGame.tsx), over your Server setting, never saved */
export async function createPrivateGame(opts: { mapId?: string; map?: MapDef; list?: SetupList; pool?: string[]; version?: number; rules?: Rules; region?: string; experiment?: string; startNow?: boolean }) {
  const region = opts.region ?? getSettings().region;
  /* a built-in map that turns bots off in its own game (the gravity courses, shared/maps/courses.ts, and the solo goal
     samples): your last setup's bots don't come with it, so a course from Maps starts as Play for a record does,
     alone, and plays where such a room plays */
  /* (the map alone, lib/builtinMap.ts; all of shared/maps if that can't load) */
  const id = opts.mapId;
  const own = !opts.map && id ? (await import('./builtinMap').then((m) => m.loadBuiltinMap(id), () => loadBuiltinMaps().then((m) => m.BUILTIN_BY_ID[id] ?? null)).catch(() => null))?.game : undefined;
  const pending = pendingSetup({ ...opts, drop: own?.bots === false ? ['bots'] : [] });
  /* (the host's Server pick, lib/setup.ts: Cloud, or the default, Dedicated when a server has room) */
  const runs = runsPick() === 'cloud' ? { runs: 'cloud' } : {};
  const body = opts.map ? { map: opts.map, ...runs } : { mapId: opts.mapId ?? pending.mapId ?? 'harbor', ...(opts.version !== undefined ? { version: opts.version } : {}), ...(opts.experiment ? { experiment: opts.experiment } : {}), ...runs };
  const r = await api<{ code: string }>(`/rooms${region && region !== 'auto' ? `?region=${region}` : ''}`, { method: 'POST', body });
  /* a map from the editor with its own settings (MapDef.game) plays those, not your last setup */
  if (!opts.map?.game) pending.save(r.code);
  if (opts.startNow) markStartNow(r.code);
  return r.code;
}
