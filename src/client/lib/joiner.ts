import { api } from './api';
import { REGION_LABEL, setSettings, type Settings } from './settings';
import { DEDICATED_CITY } from '../../shared/status';
import { RUNS_LABEL } from '../../shared/roomRuns';
import { keptPings } from './regionPing';
import { useEffect, useState } from 'react';
import { cleanHostViews, type HostRegionView } from '../../shared/hostsView';
import { cleanWakes } from './nearWaitRule';
import type { RegionWake } from '../../shared/regionWake';
import { lookStopped, startLook } from './waitLine';
import { JOINER_ON } from '../../shared/joinerLive';
import { botGame, onlyPick, planWait, skipOf, type WaitPick } from './waitPlan';
import { funRoomsOf, gameOfMode, lookGameOf, lookLineOf, lookMode } from './lookGame';

/* the server's cap for Automatic across regions, and the near line people within are taken first (server/regions.ts) */
const CROSS_NEAR_MS = 90;
const CROSS_MAX_MS = 250;

export interface PublicRoom { id: string; custom: boolean; phase: string; humans: number; teamSize: number; queue: string; region: string; v?: number; runsOn?: string; bots?: number }

/* the regions ticked, a set's patch and a tick (lib/regionSet.ts, no page modules: its unit test loads it) */
import { joinerPatch, joinerSet, tickRegion } from './regionSet';
export { joinerPatch, joinerSet, tickRegion };

/* may Find a game put you in a room in this region (a dev server's 'local' always) */
function regionOk(s: Pick<Settings, 'regions' | 'region'>, region: string): boolean {
  if (!REGION_LABEL[region]) return true;
  const set = joinerSet(s);
  if (set.length) return set.includes(region);
  const ms = keptPings()?.[region];
  return ms === undefined || ms <= CROSS_MAX_MS;
}
/* nearest first: people within CROSS_NEAR_MS before farther ones, then the nearer, then the fuller */
export function nearFirst<T extends { region: string; humans: number }>(rooms: readonly T[]): T[] {
  const ms = (r: T) => keptPings()?.[r.region] ?? 0;
  return [...rooms].sort((a, b) => Number(ms(a) > CROSS_NEAR_MS) - Number(ms(b) > CROSS_NEAR_MS) || ms(a) - ms(b) || b.humans - a.humans);
}
/* where a room is and its expected round trip, for the joining banner ("US West · Los Angeles · Dedicated · about 140 ms";
   the city on a Dedicated game only) */
export function whereLine(room: string, runs?: string, at?: string): string {
  const region = at ?? /^pub-([a-z]+)-/.exec(room)?.[1] ?? '';
  const ms = keptPings()?.[region];
  return [REGION_LABEL[region], runs === 'dedicated' && REGION_LABEL[region] ? DEDICATED_CITY[region] : '', runs === 'dedicated' || runs === 'cloud' ? RUNS_LABEL[runs] : '', ms !== undefined ? `about ${ms} ms` : ''].filter(Boolean).join(' · ');
}

/* public rooms of a Quick Play line you could join now: people in them, a free seat, a region you allow */
export function joinable(rooms: readonly PublicRoom[], line: string, s: Pick<Settings, 'regions' | 'region'>, not = '') {
  return rooms.filter((r) => !r.custom && r.id !== not && r.queue === line && r.phase !== 'ended' && r.humans > 0 && r.humans < r.teamSize * 2 && regionOk(s, r.region));
}

/* The two games the joiner waits for, and For fun's open games: lib/lookGame.ts (pure) */
export { LOOK_GAMES, LOOK_GAME_LABEL, lookGameOf, lookModeOf, gameOfMode, lineOfGame, funName, type LookGame } from './lookGame';
/* the joiner's line for this join: 'any' (Capture the flag) or 'egg' (Eggball); null: Play goes to another line as
   before (a fun game: no wait). The line is this join's ?mode= (a card's Play), else the Quick Play mode setting. */
export function lookLine(s: Pick<Settings, 'playMode'>, search = typeof location === 'undefined' ? '' : location.search): string | null {
  if (!JOINER_ON) return null;
  return lookLineOf(new URLSearchParams(search).get('mode') || (s.playMode && s.playMode !== 'mini' ? s.playMode : 'any'));
}
/* public games of a look's line with people and a free seat in a region you allow; not a bot game (someone else waiting
   with bots: joining it, you look too and play there meanwhile) */
export const joinableFor = (rooms: readonly PublicRoom[], s: Pick<Settings, 'regions' | 'region'>, line: string, not = '') =>
  (line === 'any' ? (['any', 'ctf', 'nf'] as const).flatMap((q) => joinable(rooms, q, s, not)) : joinable(rooms, line, s, not)).filter((r) => !botGame(r));
/* For fun: open games to hop into in the regions you allow (lib/lookGame.ts funRoomsOf) */
export const funRooms = (rooms: readonly PublicRoom[], s: Pick<Settings, 'regions' | 'region'>, max = 4) => funRoomsOf(rooms, (r) => regionOk(s, r), max);

/* where a While you wait item goes now, for this wait only (the panel's "... instead": null, join as usual for bots) */
export function whilePath(pick: WaitPick, rooms: readonly PublicRoom[], line: string, s: Pick<Settings, 'regions' | 'region'>): string | null {
  return planWait(rooms, onlyPick(pick), { line, fits: (r) => regionOk(s, r) }).to;
}

/* Play (a plain Find a game): a Capture game with people to join (null: join as usual), or nobody: start looking and go
   to the first While you wait item that works now (lib/waitPlan.ts planWait: by default a live game to spectate, else
   bots; the mini-game is off until switched on). `bots`: join as usual into a game of your own and vote bots on.
   Eggball the same on its line. A fun line (Gravity games, mini-games, Knockout ...): join as usual, no wait. */
export async function lookPlan(s: Settings): Promise<{ to: string | null; bots: boolean }> {
  const rooms = await api<{ rooms: PublicRoom[] }>('/rooms').then((r) => r.rooms ?? [], () => null);
  const line = lookLine(s);
  if (!rooms) return { to: null, bots: false };
  const fits = (r: string) => regionOk(s, r);
  if (!line) return { to: null, bots: false };
  if (joinableFor(rooms, s, line).length) return { to: null, bots: false };
  if (lookStopped()) return { to: null, bots: false };
  /* (the game picked is the circle's next look too: remembered) */
  if (lookGameOf(s) !== gameOfMode(lookMode(line))) setSettings({ lookGame: gameOfMode(lookMode(line)) });
  void startLook(lookMode(line), { auto: true });
  /* (?lookskip=: items to skip this time, a refused spectate or "Play with bots instead", lib/waitPlan.ts skipOf) */
  const to = planWait(rooms, s, { line, fits, skip: skipOf(location.search) }).to;
  return { to, bots: !to };
}

export function useHostsWake(): { hosts: HostRegionView[]; wake: RegionWake[] } {
  const [v, setV] = useState<{ hosts: HostRegionView[]; wake: RegionWake[] }>({ hosts: [], wake: [] });
  useEffect(() => {
    let live = true;
    const get = () => api<{ hosts?: unknown; wake?: unknown }>('/hosts').then((r) => live && setV({ hosts: cleanHostViews(r.hosts), wake: cleanWakes(r.wake) }), () => {});
    void get();
    const t = setInterval(get, 15_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return v;
}
