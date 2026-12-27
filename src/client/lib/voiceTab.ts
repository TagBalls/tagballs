/* Which tab of this browser runs group voice. The group follows the browser (lib/group.ts keeps it in localStorage),
   so every open tab used to join group voice as the same member, and each join is a fresh session on the server:
   opening a second tab (Audio settings from the pill's mic menu opens one) cut the first tab's group call, and the
   two then fought over one session's setup messages, so neither connected well.
   Now one tab holds it: the first one open, until you use another tab on a game or the group page (a click or key
   there takes it over) or the holder closes (pagehide, or no heartbeat for STALE_MS). Without localStorage every tab
   holds it, as before. Room voice is per game and per tab, so it isn't affected. */
import { isGamePath } from './social';

const KEY = 'tb:voiceTab';
const BEAT_MS = 2000;
const STALE_MS = 10_000;
const id = Math.random().toString(36).slice(2, 10);
let holder = false;
const subs = new Set<() => void>();

function read(): { id: string; at: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { id?: unknown; at?: unknown } | null;
    return v && typeof v.id === 'string' && typeof v.at === 'number' ? { id: v.id, at: v.at } : null;
  } catch {
    return null;
  }
}
function update(claim = false) {
  const v = read();
  const mine = claim || !v || v.id === id || Date.now() - v.at > STALE_MS;
  if (mine) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ id, at: Date.now() }));
    } catch {
      /* no storage: every tab holds it */
    }
  }
  if (mine !== holder) {
    holder = mine;
    subs.forEach((f) => f());
  }
}

let started = false;
function start() {
  if (started || typeof window === 'undefined') return;
  started = true;
  update();
  setInterval(() => update(), BEAT_MS);
  window.addEventListener('storage', (e) => e.key === KEY && update());
  /* used on a game or the group page: this is where you talk now */
  const use = () => {
    if (!holder && (isGamePath(location.pathname) || location.pathname.startsWith('/group/'))) update(true);
  };
  window.addEventListener('pointerdown', use, true);
  window.addEventListener('keydown', use, true);
  window.addEventListener('pagehide', () => {
    if (!holder) return;
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* gone with the page */
    }
  });
}

export function isVoiceTab() {
  start();
  return holder;
}
export function subscribeVoiceTab(fn: () => void) {
  start();
  subs.add(fn);
  return () => void subs.delete(fn);
}
