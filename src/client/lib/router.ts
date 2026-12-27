import { useEffect, useState } from 'react';
import { inAppTarget } from './navClick';

const listeners = new Set<() => void>();

/* Leaving a game in progress: the game page sets a guard, and an in-app link away from it asks first (LeaveConfirm in
   App.tsx). `force` skips the question (the game's own Leave buttons). */
/* A ranked game that counts answers with its own question (shared/rated.ts leaveWarning): the dialog then says what
   leaving costs, and Back is caught too. Never a browser "leave site?" prompt. */
/* onLeave: runs when they answer Leave (the game remembers its held seat for the rejoin prompt) */
export interface LeaveAsk { title: string; text: string; onLeave?: () => void }
let leaveGuard: ((to: string) => boolean | LeaveAsk) | null = null;
let pendingLeave: string | null = null;
let pendingAsk: LeaveAsk | null = null;
/* what Leave runs instead of going to the pending page (askLeaveFirst) */
let pendingThen: (() => void) | null = null;
const leaveListeners = new Set<() => void>();
export function setLeaveGuard(g: ((to: string) => boolean | LeaveAsk) | null) {
  leaveGuard = g;
}
/* a ranked game's question for going to `to`, if leaving it now would cost something (else null) */
export function rankedLeaveAsk(to: string): LeaveAsk | null {
  const a = leaveGuard?.(to);
  return a && typeof a === 'object' ? a : null;
}
export function askLeaveFirst(to: string, then: () => void): boolean {
  const ask = leaveGuard?.(to);
  if (!ask) return false;
  pendingLeave = to;
  pendingAsk = typeof ask === 'object' ? ask : null;
  pendingThen = then;
  leaveListeners.forEach((l) => l());
  return true;
}
/* the question the leave dialog shows (null: the plain "Leave this game?") */
export const pendingLeaveAsk = () => pendingAsk;
/* a link away from the game waiting on the leave question */
export const leavePending = () => pendingLeave;
/* the page on screen, for putting it back when Back is caught */
let shown = location.pathname + location.search;
export function usePendingLeave() {
  const [to, setTo] = useState(pendingLeave);
  useEffect(() => {
    const l = () => setTo(pendingLeave);
    leaveListeners.add(l);
    return () => void leaveListeners.delete(l);
  }, []);
  return to;
}
export function answerLeave(go: boolean) {
  const to = pendingLeave, then = pendingThen;
  pendingLeave = null;
  pendingThen = null;
  if (go) pendingAsk?.onLeave?.();
  pendingAsk = null;
  leaveListeners.forEach((l) => l());
  if (go && then) then();
  else if (go && to) navigate(to, false, true);
}

/* the in-app page you were on before this one (for "Back" links that return where you came from) */
let previous: string | null = null;
export const previousPath = () => previous;

/* set once a newer build is live: the next page change loads the page fresh through `go` (lib/pwa.ts applyUpdate) */
let freshNav: ((to: string) => void) | null = null;
export function reloadOnNextNav(go: (to: string) => void) {
  freshNav = go;
}
let holdFresh: (() => boolean) | null = null;
export function holdFreshNavWhile(f: () => boolean) {
  holdFresh = f;
}
/* (lib/autoUpdate.ts waits on the same) */
export const freshHeld = () => !!holdFresh?.();

export function navigate(to: string, replace = false, force = false) {
  if (to === location.pathname + location.search) return;
  const ask = !force ? leaveGuard?.(to) : false;
  if (ask) {
    pendingLeave = to;
    pendingAsk = typeof ask === 'object' ? ask : null;
    pendingThen = null;
    leaveListeners.forEach((l) => l());
    return;
  }
  beforeNav?.(to, replace);
  /* a newer build is live (ui/UpdateNotice.tsx): this page change loads it, a natural moment (a game asks before
     anyone leaves it, above). In-page changes (replace, same page) stay as they are. */
  if (freshNav && !replace && to.split(/[?#]/)[0] !== location.pathname && !holdFresh?.()) {
    const go = freshNav;
    freshNav = null;
    go(to);
    return;
  }
  if (!replace) {
    previous = location.pathname + location.search;
    kept.set(entryId(), placeNow());
  }
  /* (each entry its own key, and the page it was opened from: lib/backRestore.ts backPath) */
  const s = { tbk: newKey(), tbp: replace ? st().tbp : previous };
  if (replace) history.replaceState(s, '', to);
  else history.pushState(s, '', to);
  here = null;
  shown = location.pathname + location.search;
  shownId = entryId();
  listeners.forEach((l) => l());
  window.scrollTo(0, 0);
}

/* Back and Forward put each history entry back as it was left (lib/backRestore.ts): its scroll, and the <details> a
   page asks to keep open, remembered per entry (a key in history.state: the same address twice is two places) when it
   is left (at a reload too: lib/backRestore.ts). A page using useBackRestore sets them in
   the commit that draws it, so its first frame is already there; for every page the scroll is also held once the page
   is tall enough (lists can take a moment to load). */
type Kept = { y: number; open?: string[]; k?: string };
const kept = new Map<string, Kept>();
let keyN = 0;
const newKey = () => Date.now().toString(36) + keyN++;
const st = () => (history.state ?? {}) as { tbk?: string; tbp?: string };
/* (pushState(history.state) copies a key: the address tells those apart) */
const entryId = () => `${st().tbk} ${location.pathname}${location.search}`;
const placeNow = (): Kept => ({ y: window.scrollY, open: undefined });
/* what the page on screen had when it was left, when Back, Forward or a reload brought it back (else null) */
let here: Kept | null = null;
/* (the first entry gets its key at load; only where history can take it: a test's stand-in may not) */
if (!st().tbk && typeof history.replaceState === 'function') history.replaceState({ ...st(), tbk: newKey() }, '');
let shownId = entryId();
/* (lib/returnTo.ts: a Leave going back to the page the game was joined from, after a reload in the game too) */
let told: (Kept & { page: string }) | null = null;
export const rememberScroll = (page: string, y: number) => void (told = { page, y });
/* lib/returnTo.ts: told of each page change just before it happens (the page left is still the address) */
let beforeNav: ((to: string, replace: boolean) => void) | null = null;
export function onBeforeNavigate(f: (to: string, replace: boolean) => void) {
  beforeNav = f;
}
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
window.addEventListener('popstate', () => {
  /* Back (or Forward) out of a ranked game: stay on it and ask first; Leave then goes where Back was going */
  const to = location.pathname + location.search;
  const ask = to !== shown ? leaveGuard?.(to) : false;
  if (ask && typeof ask === 'object') {
    history.pushState(null, '', shown);
    pendingLeave = to;
    pendingAsk = ask;
    pendingThen = null;
    leaveListeners.forEach((l) => l());
    return;
  }
  /* the page left keeps its scroll too, so Forward puts it back (a list's own pages: pushInPage); the entry it is
     already gone from, so this one only in memory */
  const samePage = to === shown;
  if (!samePage) kept.set(shownId, placeNow());
  shownId = entryId();
  shown = to;
  if (samePage) return void listeners.forEach((l) => l());
  here = told?.page === to ? told : kept.get(shownId) ?? null;
  told = null;
  listeners.forEach((l) => l());
  const y = here?.y ?? 0;
  const until = performance.now() + 1500;
  /* held until it stays put for a few frames (a list measuring its rows above can move it after the first match), and
     never against the player: a wheel, touch, key or click stops it */
  let still = 0, theirs = false;
  const mine = () => void (theirs = true);
  const evs = ['wheel', 'touchstart', 'keydown', 'mousedown'] as const;
  evs.forEach((e) => window.addEventListener(e, mine, { passive: true, once: true }));
  const put = () => {
    if (!theirs && Math.abs(window.scrollY - y) > 2) (window.scrollTo(0, y), (still = 0));
    else still++;
    if (!theirs && still < 12 && performance.now() < until) requestAnimationFrame(put);
    else evs.forEach((e) => window.removeEventListener(e, mine));
  };
  requestAnimationFrame(put);
});
export function pushInPage(to: string) {
  const now = location.pathname + location.search;
  if (to === now || to === now + location.hash) return;
  kept.set(entryId(), placeNow());
  history.pushState({ tbk: newKey(), tbp: st().tbp }, '', to);
  here = null;
  shown = location.pathname + location.search;
  shownId = entryId();
}
/* a "Back" link: really go back when there's an in-app page behind this one */
export function goBack(fallback: string) {
  if (previous) history.back();
  else navigate(fallback);
}

/* runs on every page change: in-app links, Back and Forward (not a pager's own pushState) */
export function onNavigate(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export function useLocation() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const l = () => setPath(location.pathname);
    listeners.add(l);
    /* (a page change between this render and now, a redirect a child made on its first render: App.tsx Moved) */
    l();
    return () => void listeners.delete(l);
  }, []);
  return path;
}

/* Click handler for <a href> links inside the app (ui/bits.tsx Link): a plain left click changes the page here;
   Cmd, Ctrl, Shift, Alt, the middle button, a target or another site are left to the browser (lib/navClick.ts).
   True when it changed the page. */
export function linkClick(e: React.MouseEvent<HTMLAnchorElement>) {
  const a = e.currentTarget;
  const to = inAppTarget(e, { href: a.href, target: a.target, download: a.hasAttribute('download') }, location.origin);
  if (to === null) return false;
  e.preventDefault();
  const [path, hash = ''] = to.split('#');
  /* (the same page with an anchor: to the anchor, without starting the page over) */
  if (hash && path === location.pathname + location.search) {
    if (location.hash !== `#${hash}`) history.pushState(history.state, '', to);
    const el = document.getElementById(decodeURIComponent(hash));
    /* no element by that name: a page with places of its own (a community's #chat) hears it as a typed hash, which
       pushState alone never fires */
    if (el) el.scrollIntoView({ block: 'start' });
    else window.dispatchEvent(new HashChangeEvent('hashchange'));
    return true;
  }
  navigate(to);
  return true;
}
