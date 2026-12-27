/* Site update notices, page side (shared/updateNotice.ts; ui/deployNotice.tsx shows them).

   One poll of GET /api/update for the whole page: every minute while the tab shows, every 10 s near the update, when
   the server isn't answering, or while something asks (the game's "Rejoining" overlay: fast()). Two failed polls in a
   row while the browser is online is an outage (the outage screen says "Updating TagBalls" when an update is due,
   "Can't reach TagBalls" otherwise; a 503 that says maintenance is "Down for maintenance").

   The "Updated" toast: the server's build (BUILD, a new one each deploy) is remembered per browser; a page loaded after
   a newer build went live tells a returning visitor once. */
import { useSyncExternalStore } from 'react';
import { noticeLive, noticePhase, type UpdateInfo, type UpdateNotice } from '../../shared/updateNotice';
import { COOKIELESS_LIVE } from '../../shared/privacyLive';
import { currentMe } from './me';

interface UpdateState {
  info: UpdateInfo | null;
  /* polls failed in a row (while online) */
  fails: number;
  outage: boolean;
  /* the poll on its way has had no answer for POLL_SLOW_MS: shown as still trying, never an outage (only a real
     failure is one). Display only: the poll is never cut, its answer counts whenever it lands */
  slow: boolean;
  /* the server said it's down for maintenance (503) */
  maintenance: boolean;
  /* when the last poll answered, and when the next is planned */
  okAt: number;
  nextAt: number;
  /* a new build went live after this page was loaded (show "Updated" once) */
  updated: boolean;
}

let state: UpdateState = { info: null, fails: 0, outage: false, slow: false, maintenance: false, okAt: 0, nextAt: 0, updated: false };
const subs = new Set<() => void>();
const set = (p: Partial<UpdateState>) => {
  state = { ...state, ...p };
  subs.forEach((s) => s());
};

const BUILD_KEY = 'tb:seen-build';
const loadedAt = typeof performance !== 'undefined' && performance.timeOrigin ? performance.timeOrigin : Date.now();
/* the build this page started under (the first answer), to tell a restart for an update from a plain drop */
let firstBuild: string | null = null;

function noteBuild(build: string) {
  if (!build || build === '0') return;
  firstBuild ??= build;
  let seen = '';
  try {
    seen = localStorage.getItem(BUILD_KEY) ?? '';
  } catch {
    return;
  }
  if (seen === build) return;
  /* only a page running the new code says so (this page was loaded after that deploy began) */
  if (Number(build) * 1000 > loadedAt) return;
  /* (COOKIELESS_LIVE: a first note waits for sign-in; a visitor who never signs in keeps nothing) */
  if (!seen && COOKIELESS_LIVE && !currentMe()) return;
  try {
    localStorage.setItem(BUILD_KEY, build);
  } catch {}
  /* (a first visit just remembers it) */
  if (seen) set({ updated: true });
}

let timer: ReturnType<typeof setTimeout> | null = null;
let fastUntil = 0;
let burstUntil = 0;
const BURST_MS = 1_000;
let inFlight: Promise<void> | null = null;
/* after this long with no answer the poll is shown as `slow` (still trying). Nothing is aborted or given up: a late
   answer counts when it lands, and the dropped-game screen's automatic rejoin follows it as before. The player's own
   Retry never waits on a poll (game/tryAgain.ts; docs/incidents #try-again) */
const POLL_SLOW_MS = 8_000;

function plan() {
  if (timer) clearTimeout(timer);
  const now = Date.now();
  const n = state.info?.notice;
  const near = !!n && noticeLive(n, now) && n.at - now < 2 * 60_000;
  const quick = state.outage || state.fails > 0 || near || now < fastUntil;
  /* (right after a game drops: every second, so the Rejoining overlay goes as soon as the server answers) */
  const wait = now < burstUntil ? BURST_MS : quick ? (state.fails > 3 && !near && now >= fastUntil ? 15_000 : 5_000) : 60_000;
  set({ nextAt: now + wait });
  timer = setTimeout(() => {
    if (typeof document !== 'undefined' && document.hidden && !quick) return plan();
    void poll();
  }, wait);
}

export function poll(fresh = false): Promise<void> {
  if (fresh && inFlight) return inFlight.then(() => poll(true));
  inFlight ??= (async () => {
    const slowMark = setTimeout(() => set({ slow: true }), POLL_SLOW_MS);
    try {
      const r = await fetch(fresh ? '/api/update?fresh=1' : '/api/update', { cache: 'no-store' });
      if (r.ok) {
        const info = (await r.json()) as UpdateInfo;
        set({ info, fails: 0, outage: false, slow: false, maintenance: false, okAt: Date.now() });
        noteBuild(String(info.build ?? ''));
      } else if (r.status >= 500) {
        const body = (await r.json().catch(() => null)) as { error?: string } | null;
        fail(r.status === 503 && /maintenance/i.test(body?.error ?? ''));
      } else fail(false);
    } catch {
      fail(false);
    } finally {
      clearTimeout(slowMark);
      inFlight = null;
      plan();
    }
  })();
  return inFlight;
}

function fail(maintenance: boolean) {
  /* offline is the connection, not the server (the offline mode has its own notes) */
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return set({ fails: 0, outage: false, slow: false });
  const fails = state.fails + 1;
  set({ fails, outage: fails >= 2 || maintenance, maintenance, slow: false });
}

/* poll every few seconds for a while (the game's Rejoining overlay) */
export function fast(ms = 120_000, burstMs = 0) {
  fastUntil = Date.now() + ms;
  burstUntil = Date.now() + burstMs;
  void poll();
}

export const updateState = () => state;
export function useUpdateState() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => state,
  );
}

/* the live notice, if any */
export const liveNotice = (s: UpdateState = state, now = Date.now()): UpdateNotice | null => (noticeLive(s.info?.notice, now) ? s.info!.notice : null);

/* Why the server dropped us: an update (its time came, or the build changed since this page started), maintenance,
   or just the connection. */
export function dropReason(s: UpdateState = state, now = Date.now()): 'update' | 'maintenance' | 'drop' {
  if (s.maintenance) return 'maintenance';
  const n = s.info?.notice;
  if (n && noticePhase(n, now) !== 'none' && n.at - now < 2 * 60_000) return 'update';
  if (firstBuild && s.info?.build && s.info.build !== firstBuild) return 'update';
  return 'drop';
}

/* the build this page saw first (null until the first answer) */
export const pageBuild = () => firstBuild;
