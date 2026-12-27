import { navigate, onBeforeNavigate, onNavigate, rankedLeaveAsk, rememberScroll } from './router';

interface Origin {
  id: string;
  /* path, query and hash */
  href: string;
  y: number;
  /* the game address the join went to, and when (a full page load of that address right after keeps the origin) */
  for: string;
  at: number;
}
const KEY = 'tb:returnTo';
/* the game pages: an online game (pages/Play.tsx, lib/social.ts isGamePath) or a course played alone (CoursePlay) */
const GAME = /^\/(play|watch)$|^\/(g|h|course)\//;
const isGame = (path: string) => GAME.test(path);
const pathOf = (to: string) => to.split(/[?#]/)[0];
const pageOf = (to: string) => to.split('#')[0];
const here = () => location.pathname + location.search;

let origin: Origin | null = load();
function load(): Origin | null {
  let o: Origin | null = null;
  try {
    o = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Origin | null;
  } catch {
    return null;
  }
  if (!o || typeof o.href !== 'string' || isGame(pathOf(o.href))) return null;
  /* a reload keeps it, and so does a full load of the game it was for (a newer build loads on that page change, router.ts
     reloadOnNextNav) in this same tab's history; any other fresh load (an address opened cold, a new tab) starts clean */
  const nav = (performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined)?.type;
  if (nav === 'reload' || nav === 'back_forward') return o;
  if (o.for === here() && Date.now() - o.at < 30000 && history.length > 1) return o;
  /* (not save(): this runs in origin's own initializer) */
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* storage off */
  }
  return null;
}
function save(o: Origin | null) {
  origin = o;
  try {
    if (o) sessionStorage.setItem(KEY, JSON.stringify(o));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage off: memory only */
  }
}

/* the steps back to the origin from the history entry on screen (0: unknown) */
function stamp(): number {
  const s = history.state as { tbo?: string; tbs?: number } | null;
  return origin && s && s.tbo === origin.id && typeof s.tbs === 'number' && s.tbs > 0 ? s.tbs : 0;
}
let lastPush: { from: { href: string; y: number }; to: string } | null = null;
let stampNext: number | null = null;

onBeforeNavigate((to, replace) => {
  const from = { href: location.pathname + location.search + location.hash, y: window.scrollY };
  const pushedHere = lastPush;
  if (!replace) lastPush = { from, to: pageOf(to) };
  stampNext = null;
  if (!isGame(pathOf(to))) return;
  if (!isGame(location.pathname)) {
    /* joined from this page; or, a page replacing itself with the game, from the page before it */
    const src = !replace ? from : pushedHere && pushedHere.to === here() && !isGame(pathOf(pushedHere.from.href)) ? pushedHere.from : null;
    save(src ? { id: Math.random().toString(36).slice(2, 10), href: src.href, y: src.y, for: pageOf(to), at: Date.now() } : null);
    if (src) stampNext = 1;
  } else if (origin) {
    const s = stamp();
    if (s) stampNext = replace ? s : s + 1;
  }
});

/* a Leave going back: where it lands, the scroll to put back, and whether it went by Back */
let returning: { page: string; href: string; y: number; back: boolean; until: number } | null = null;
onNavigate(() => {
  if (stampNext !== null && origin && isGame(location.pathname)) {
    history.replaceState({ ...(history.state as object | null), tbo: origin.id, tbs: stampNext }, '');
  }
  stampNext = null;
  const r = returning;
  if (!r || Date.now() > r.until) return void (returning = null);
  /* still on the game: the leave question is up (a ranked seat, a host); its Leave comes back through here */
  if (isGame(location.pathname)) return;
  returning = null;
  /* Stay on the question, then a link away (the game kept behind it): not a leave, the origin stays */
  if (here() !== r.page && !r.back) return;
  save(null);
  /* Back went somewhere else (the history wasn't what the stamp said): the origin then, in place of that page */
  if (here() !== r.page) return navigate(r.href, true, true);
  const until = performance.now() + 1500;
  const put = () => {
    window.scrollTo(0, r.y);
    if (Math.abs(window.scrollY - r.y) > 2 && performance.now() < until) requestAnimationFrame(put);
  };
  requestAnimationFrame(put);
});

/* Leave the game on screen for the page it was joined from, else `fallback` (today's landing). `force`: no leave
   question, as router.ts navigate. The caller has called leavingGame(). */
export function leaveGame(fallback: string, force = false) {
  const o = origin;
  if (!o || !isGame(location.pathname) || isGame(pathOf(o.href))) return navigate(fallback, false, force);
  const page = pageOf(o.href);
  const steps = stamp();
  /* (a leave with a question (a ranked seat, a loss, a host) goes as it always did, only to the origin: Back would ask it
     too, and a forced one never asks) */
  const back = !!steps && !rankedLeaveAsk(o.href);
  rememberScroll(page, o.y);
  returning = { page, href: o.href, y: o.y, back, until: Date.now() + 8000 };
  if (back) return void history.go(-steps);
  navigate(o.href, false, force);
}
