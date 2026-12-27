/* Private-game setups: the last one you used as host, and up to PRESETS_MAX named ones. They live in Settings
 (privateSetup, setupPresets), so this browser keeps them for guests and the account keeps them once signed in.
 Never the password or the game's name. A new game you make gets the last setup when you reach its lobby. */
import type { RoomSettings } from '../../shared/protocol';
import type { Rules } from '../../shared/rules';
import { api } from './api';
import { getSettings, setSettings } from './settings';

export interface SetupList {
  id: string;
  name: string;
  shuffle?: boolean;
  /* the list's maps when the page making the game already has them (Lists.tsx Play list): the lobby sends them as
     they are instead of fetching the list again. Only in a pending setup, never kept in the last setup. */
  maps?: string[];
}

/* maps ticked in the map browser, played one per game (RoomSettings.pool) */
interface SetupPool {
  maps: string[];
  shuffle?: boolean;
}

export interface Setup {
  mapId?: string;
  list?: SetupList | null;
  pool?: SetupPool | null;
  timeLimitMin?: number;
  capLimit?: number;
  mercy?: number;
  teamSize?: number;
  bots?: boolean;
  botLevel?: RoomSettings['botLevel'];
  flagReset?: number;
  gravityStyle?: RoomSettings['gravityStyle'];
  listed?: boolean;
  /* the advanced settings changed from the default (shared/rules.ts); {} is the normal game */
  rules?: Rules;
  /* where a new game runs (server/roomPlace.ts): 'cloud', or Dedicated (a server with room, else Cloud). A setup
     saved before the choice existed has none and gets Dedicated. Not a room setting: kept with the last setup only */
  runs?: 'dedicated' | 'cloud';
}

export interface SetupPreset {
  name: string;
  setup: Setup;
  at: number;
}

const PRESETS_MAX = 10;
const PENDING_KEY = 'tagballs.pendingSetup';

/* the parts of a room's settings a setup keeps */
export function setupOf(s: Partial<RoomSettings>): Setup {
  const out: Setup = {};
  if (typeof s.mapId === 'string' && !s.mapId.startsWith('test-')) out.mapId = s.mapId;
  if (s.list?.pool && s.pool?.length) {
    out.pool = { maps: [...s.pool], shuffle: !!s.list.shuffle };
    out.list = null;
  } else if (s.list && !s.list.pool) out.list = { id: s.list.id, name: s.list.name, shuffle: !!s.list.shuffle };
  else if (s.list === null || s.list?.pool) out.list = null;
  for (const k of ['timeLimitMin', 'capLimit', 'mercy', 'teamSize', 'flagReset'] as const) if (typeof s[k] === 'number') out[k] = s[k];
  if (typeof s.bots === 'boolean') out.bots = s.bots;
  if (typeof s.listed === 'boolean') out.listed = s.listed;
  if (s.botLevel) out.botLevel = s.botLevel;
  if (s.gravityStyle) out.gravityStyle = s.gravityStyle;
  if (s.rules) {
    /* (a race is the course sheet's own choice, never carried into your next game: shared/gravRace.ts) */
    const { gravRace: _race, ...rules } = s.rules;
    out.rules = rules;
  }
  return out;
}

export const lastSetup = () => getSettings().privateSetup ?? null;
/* the host's Server pick for new games: Dedicated unless they picked Cloud */
export const runsPick = (): 'dedicated' | 'cloud' => (lastSetup()?.runs === 'cloud' ? 'cloud' : 'dedicated');
export function setRunsPick(runs: 'dedicated' | 'cloud') {
  const last = lastSetup() ?? {};
  if ((last.runs ?? 'dedicated') !== runs) setSettings({ privateSetup: { ...last, runs } });
}
const presets = () => getSettings().setupPresets ?? [];

/* the host changed something: the room's settings with the change, as the new last setup */
export function rememberSetup(room: RoomSettings, patch: Partial<RoomSettings>) {
  /* what the room plays through once the change lands (room.ts): ticked maps, a saved list, or one map */
  let list = patch.list !== undefined ? patch.list : room.list ?? null;
  let pool = room.pool;
  if (patch.pool) {
    pool = patch.pool;
    list = { id: '', name: '', pool: true, shuffle: patch.list ? !!patch.list.shuffle : !!room.list?.shuffle };
  } else if (patch.pool === null) {
    if (room.list?.pool) list = null;
  } else if (room.list?.pool) {
    /* a single map ends the ticked maps; a list without maps only changes their order */
    if (patch.mapId !== undefined) list = null;
    else if (patch.list && !patch.list.maps) list = { ...room.list, shuffle: !!patch.list.shuffle };
  }
  /* (the Server pick isn't a room setting: kept as it was) */
  const was = lastSetup()?.runs;
  const next = { ...setupOf({ ...room, ...patch, list, pool }), ...(was ? { runs: was } : {}) };
  if (JSON.stringify(next) !== JSON.stringify(lastSetup())) setSettings({ privateSetup: next });
}

/* saves over a preset with the same name; a new one needs a free slot */
export function savePreset(name: string, setup: Setup): string | null {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 24);
  if (!clean) return 'Name it first.';
  const list = presets().filter((p) => p.name.toLowerCase() !== clean.toLowerCase());
  if (list.length >= PRESETS_MAX) return `${PRESETS_MAX} saved. Delete one first.`;
  setSettings({ setupPresets: [{ name: clean, setup, at: Date.now() }, ...list] });
  return null;
}

export function deletePreset(name: string) {
  setSettings({ setupPresets: presets().filter((p) => p.name !== name) });
}

/* What a new private game starts with: the last setup, minus the map (and list) when you picked a map yourself. */
/* drop: settings of the last setup the picked map decides itself (its own game, MapDef.game: a course's bots off) */
export function pendingSetup(opts: { mapId?: string; map?: unknown; list?: SetupList; pool?: string[]; drop?: (keyof Setup)[]; rules?: Rules }) {
  const last = lastSetup();
  const picked = !!(opts.mapId || opts.map || opts.pool?.length);
  const setup: Setup = { ...(last ?? {}) };
  for (const k of opts.drop ?? []) delete setup[k];
  if (picked) {
    delete setup.mapId;
    setup.list = null;
    setup.pool = null;
  }
  if (opts.list) setup.list = opts.list;
  /* (a game made for one set of rules, the course sheet's Race: those, not your last setup's) */
  if (opts.rules) setup.rules = opts.rules;
  /* maps ticked on the Maps page: the game starts on the first and plays the rest */
  if (opts.pool?.length) setup.pool = { maps: opts.pool, shuffle: !!last?.pool?.shuffle };
  return {
    mapId: opts.pool?.length && !opts.mapId ? opts.pool[0] : picked ? undefined : last?.mapId,
    save(code: string) {
      try {
        sessionStorage.setItem(PENDING_KEY, JSON.stringify({ code, setup }));
      } catch {
        /* storage can be off; the game just starts with the usual settings */
      }
    },
  };
}

/* the setup waiting for this game, once: only games this tab just made */
/* a setup to apply when you reach the lobby of game `code` (a game moved to your computer, hostedWhere.tsx) */
export function savePending(code: string, setup: Setup) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ code, setup }));
  } catch {
    /* storage can be off; the game just starts with the usual settings */
  }
}

const START_NOW_KEY = 'tagballs.startNow';
export function markStartNow(code: string) {
  try {
    sessionStorage.setItem(START_NOW_KEY, code);
  } catch {
    /* storage off: the lobby's Start game as usual */
  }
}
function takeStartNow(code: string | null): boolean {
  try {
    if (!code || sessionStorage.getItem(START_NOW_KEY) !== code) return false;
    sessionStorage.removeItem(START_NOW_KEY);
    return true;
  } catch {
    return false;
  }
}
/* the host's lobby: the pending setup sent, then start when this tab asked for it */
export function applyPending(code: string | null, send: (m: { t: 'settings'; settings: Partial<RoomSettings> } | { t: 'start' }) => void) {
  const pending = takePending(code);
  const now = takeStartNow(code);
  const go = () => now && send({ t: 'start' });
  if (!pending) return void go();
  void setupMessage(pending, false).then((msg) => {
    if (Object.keys(msg).length) send({ t: 'settings', settings: msg });
    go();
  }, go);
}

export function takePending(code: string | null): Setup | null {
  if (!code) return null;
  try {
    const p = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null') as { code: string; setup: Setup } | null;
    if (!p || p.code !== code) return null;
    sessionStorage.removeItem(PENDING_KEY);
    return p.setup;
  } catch {
    return null;
  }
}

/* A setup as a settings message for the room. A list is fetched for its maps; a list that's gone or private is skipped.
   Ticked maps go as they are (the room checks them). */
export async function setupMessage(setup: Setup, withMap: boolean): Promise<Partial<RoomSettings>> {
  const { list, mapId, pool, ...rest } = setup;
  const msg: Partial<RoomSettings> = { ...rest };
  if (withMap && mapId) msg.mapId = mapId;
  if (pool?.maps.length) {
    msg.pool = pool.maps;
    msg.list = { id: '', name: '', shuffle: !!pool.shuffle };
  } else if (list?.maps?.length) {
    msg.list = { id: list.id, name: list.name, shuffle: !!list.shuffle, maps: list.maps.slice(0, 200) };
  } else if (list) {
    /* A failed fetch used to drop the list without a word, so Play list came up on the list's first map with no list
       (a busy tab, say in a group whose page and polls had used up the per-network request limit, got a 429). It's
       tried again a few times now; a list that's gone or private (404, 403) is skipped. */
    for (let i = 0; i < 4; i++) {
      try {
        const r = await api<{ list: { ids: string[]; name: string } }>(`/lists/${encodeURIComponent(list.id)}?lite=1`);
        if (r.list.ids.length) msg.list = { id: list.id, name: r.list.name, shuffle: !!list.shuffle, maps: r.list.ids };
        break;
      } catch (e) {
        if (/No such list|private|not found/i.test((e as Error).message)) break;
        await new Promise((ok) => setTimeout(ok, 800 * 2 ** i));
      }
    }
  } else if (list === null) msg.list = null;
  else if (pool === null) msg.pool = null;
  return msg;
}
