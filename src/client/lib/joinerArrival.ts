import type { Row } from '../pages/Games';
import { JOINER_PATH } from '../../shared/joinerPageLive';

const ARRIVAL_MS = 60_000;
const KEY = 'tb-joiner-arrival';

interface Arrival {
  room: string;
  at: number;
  /* the card's line from the joiner page ("4 players · US West"), kept so the words stay the same */
  line: string;
}

export function markArrival(room: string, line: string, now = Date.now()) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ room, at: now, line } satisfies Arrival));
  } catch {
    /* (storage off: the game page's own wait shows) */
  }
}

/* the arrival for this room, while fresh */
export function arrivalFor(room: string | null | undefined, now = Date.now()): Arrival | null {
  if (!room) return null;
  try {
    const a = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Arrival | null;
    return a && a.room === room && typeof a.at === 'number' && now - a.at >= 0 && now - a.at < ARRIVAL_MS ? { room: a.room, at: a.at, line: typeof a.line === 'string' ? a.line : '' } : null;
  } catch {
    return null;
  }
}

/* the live games under the joiner's card (ui/joinerGames.tsx): the busiest public games with people playing or about to,
   most people first, at most JOINER_GAMES_MAX; none with people, none at all (never a made-up row) */
const JOINER_GAMES_MAX = 4;
/* (`skip`: the game page's card leaves out the game it is joining) */
export function joinerGamesOf(rows: readonly Row[] | undefined | null, max = JOINER_GAMES_MAX, skip?: string | null): Row[] {
  return (rows ?? [])
    .filter((r) => r.id !== skip && !r.custom && !r.locked && r.humans > 0 && (r.phase === 'playing' || r.phase === 'overtime' || r.phase === 'countdown'))
    .sort((a, b) => b.humans - a.humans || a.id.localeCompare(b.id))
    .slice(0, max);
}

export function joinerKeepsLine(to: string, here: { game?: string | null; room?: string | null } = {}): boolean {
  const u = new URL(to, 'https://x.invalid');
  if (u.pathname === JOINER_PATH || u.pathname === '/watch') return true;
  if (here.game && u.pathname + u.search === here.game) return true;
  return u.pathname === '/play' && !!here.room && u.searchParams.get('room') === here.room;
}

/* the joiner page went away by a full load while in line (pagehide): the next page load in this tab decides with
   joinerKeepsLine (lib/waitLine.ts). Read once; a bfcache return clears it (pages/Joiner.tsx) */
const HIDE_KEY = 'tb-joiner-hide';
const HIDE_MS = 15_000;
export function markJoinerHide(on: boolean, now = Date.now()) {
  try {
    if (on) sessionStorage.setItem(HIDE_KEY, String(now));
    else sessionStorage.removeItem(HIDE_KEY);
  } catch {
    /* (storage off: World's away and 30 s timeout, lib/waitLine.ts pagehide) */
  }
}
export function joinerLeftByLoad(to: string, now = Date.now()): boolean {
  let at = NaN;
  try {
    at = Number(sessionStorage.getItem(HIDE_KEY));
    sessionStorage.removeItem(HIDE_KEY);
  } catch {
    return false;
  }
  return at > 0 && now - at >= 0 && now - at < HIDE_MS && !joinerKeepsLine(to);
}
