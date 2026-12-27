/* The Hangout place this page is in, and the one a game was found from (shared/hangQueueLive.ts, R8). Pure storage, no
   page modules, so lib/waitLine.ts and lib/rankedLine.ts may read it from the first load.
   - here: set by the game page (pages/Play.tsx) while it shows one of the Hangouts places (shared/hangoutPlaces.ts),
     null anywhere else. A Hangout is free for the lines: being in one never counts as playing.
   - kept: when a found game (the Casual line's or the ranked line's) moves this tab out of a place (lib/waitLine.ts
     leaveGameTo), that place is kept in this tab's sessionStorage, so the end of that game, and of the games the line
     brings after it, offers "Back to <place>". A move from a page that is not a game (Home, the Play page) forgets it; so
     does any other game, Back to <place> itself, Leave, and an hour. */
import { HANG_QUEUE_LIVE } from '../../shared/hangQueueLive';
import { parkedPlace } from './placePark';

export interface HangPlace {
  id: string;
  name: string;
}
const HANG_BACK_KEY = 'tb:hangBack';
const HANG_BACK_MS = 60 * 60_000;

let here: HangPlace | null = null;
const subs = new Set<() => void>();
export const hangHere = (): HangPlace | null => (HANG_QUEUE_LIVE ? here : null);
export function setHangHere(p: HangPlace | null) {
  if (!HANG_QUEUE_LIVE || here?.id === p?.id) return;
  here = p ? { id: p.id, name: p.name } : null;
  for (const f of subs) f();
}

const store = (): Storage | null => {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
};
/* the place a found game moved this tab out of (null: none, or more than an hour ago); else a place kept behind this
   game (lib/placePark.ts: you still hold its seat) */
export function hangBack(now = Date.now()): HangPlace | null {
  if (!HANG_QUEUE_LIVE) return null;
  return storedBack(now) ?? parkedBack(now);
}
function parkedBack(now: number): HangPlace | null {
  const p = parkedPlace(now);
  return p ? { id: p.place.id, name: p.place.name || 'Hangout' } : null;
}
function storedBack(now: number): HangPlace | null {
  try {
    const v = JSON.parse(store()?.getItem(HANG_BACK_KEY) ?? 'null') as { id?: unknown; name?: unknown; at?: unknown } | null;
    if (!v || typeof v.id !== 'string' || !v.id || typeof v.name !== 'string' || typeof v.at !== 'number' || now - v.at > HANG_BACK_MS || v.at > now + 60_000) return null;
    return { id: v.id, name: v.name };
  } catch {
    return null;
  }
}
export function clearHangBack() {
  try {
    store()?.removeItem(HANG_BACK_KEY);
  } catch {
    /* (storage off: nothing kept) */
  }
}
/* a found game moves this tab (lib/waitLine.ts leaveGameTo): from a place, that place is kept; from a game page (the end
   of a game the line found, a Casual game) what was kept stays; from any other page it goes */
export function noteMove(fromGame: boolean, now = Date.now()) {
  if (!HANG_QUEUE_LIVE) return;
  const p = hangHere();
  /* (a home or another Hangout room that is not one of the places: free, but nothing to go back to) */
  if (p && !p.id) clearHangBack();
  else if (p) {
    try {
      store()?.setItem(HANG_BACK_KEY, JSON.stringify({ id: p.id, name: p.name, at: now }));
    } catch {
      /* (storage off: no Back to <place>) */
    }
  } else if (!fromGame) clearHangBack();
}
