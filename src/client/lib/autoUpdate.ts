/* An open page moves to a newer build by itself, at a moment that costs the player nothing. Asked by ui/UpdateNotice.tsx (a newer build is
   live), lib/lazyPage.ts (a file this page needs is gone) and game/joinWait.tsx (the game server is on another
   protocol). Looks once a second while something is waiting; the load keeps the address (a Quick Play page comes back
   to the same game: game/joinUrl.ts lastGame) and the scroll, and the new page says "Updated to the latest version." */
import { GUARD_KEY, nextTry, waitReason, type GameMoment, type KV, type Moment, type UpdateWhy } from './autoUpdateRules';
import { freshHeld } from './router';

let game: (() => GameMoment | null) | null = null;
/* the game page says what it is doing (Play.tsx) */
export function setGameMoment(f: (() => GameMoment | null) | null) {
  game = f;
  return () => {
    if (game === f) game = null;
  };
}
/* what the game page is doing now (lib/rankedLine.ts: a game's end screen counts as between games); null: no game */
export const gameMomentNow = () => game?.() ?? null;
/* the game page keeps what the load would lose (the end screen: Play.tsx, lib/endKeepRules.ts); false: not now */
let keeper: (() => boolean) | null = null;
export function setUpdateKeeper(f: (() => boolean) | null) {
  keeper = f;
  return () => {
    if (keeper === f) keeper = null;
  };
}
/* a game where leaving or a distraction costs something (a cup, a scrim, ranked): no feature spotlights (ui/spotSlot.tsx) */
export const gameCosts = () => !!game?.()?.costs;
let editors = 0;
/* the map editor is open (Editor.tsx) */
export function holdForEditor() {
  editors++;
  return () => void editors--;
}

const loadedAt = Date.now();
let lastInput = Date.now();
let hiddenAt = typeof document !== 'undefined' && document.hidden ? Date.now() : 0;
let phase: { p: string | null; at: number } = { p: null, at: Date.now() };

const store = (): KV | null => {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
};

/* the page's own entry file (a dev server has none) */
export const mine = (() => {
  try {
    const s = [...document.querySelectorAll('script[type="module"][src]')].map((e) => (e as HTMLScriptElement).src).find((u) => /\/assets\/index-[\w-]+\.js$/.test(u));
    return s ? new URL(s).pathname : null;
  } catch {
    /* (no page: tests) */
    return null;
  }
})();

function typingNow() {
  const a = document.activeElement as HTMLElement | null;
  if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) {
    const type = (a as HTMLInputElement).type;
    if (!/^(button|checkbox|radio|range|submit|reset|color|file)$/.test(type ?? '')) return true;
  }
  /* (a half-written post or message left in a box; one-line fields hold names and links, not drafts) */
  for (const el of document.querySelectorAll<HTMLTextAreaElement>('textarea')) {
    if (el.value.trim() && !el.readOnly && !el.disabled && el.getClientRects().length > 0) return true;
  }
  return false;
}

function momentNow(now = Date.now()): Moment {
  const g = game?.() ?? null;
  if (g) {
    if (g.phase !== phase.p) phase = { p: g.phase, at: now };
    g.phaseMs = now - phase.at;
  }
  return {
    game: g,
    editor: editors > 0,
    hidden: document.hidden,
    hiddenMs: document.hidden && hiddenAt ? now - hiddenAt : 0,
    idleMs: now - lastInput,
    typing: typingNow(),
    dialog: [...document.querySelectorAll<HTMLElement>('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')].some((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'),
    held: freshHeld(),
    sinceLoadMs: now - loadedAt,
  };
}

/* (tests: a shorter idle wait for a visible page) */
const idleWait = () => (globalThis as { __TB_AUTO_IDLE_MS?: number }).__TB_AUTO_IDLE_MS;

interface Ask {
  why: UpdateWhy;
  to: string;
  /* the load itself: 'fresh' goes past the service worker and the caches */
  go: (how: 'plain' | 'fresh') => void;
}
let asked: Ask | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const rank: Record<UpdateWhy, number> = { build: 0, chunk: 1, proto: 2 };

/* Load the newer build when it costs nothing. `to`: what it moves to (the new entry file, or a name for the reason),
   for the loop guard. False when the guard says no (two tries already made for it). */
export function requestUpdate(why: UpdateWhy, to: string, go: Ask['go']): boolean {
  const s = store();
  if (!s) return false;
  try {
    const t = JSON.parse(s.getItem(GUARD_KEY) ?? 'null') as { to?: string; n?: number; at?: number } | null;
    if (t?.to === to && (t.n ?? 0) >= 2 && Date.now() - (t.at ?? 0) < 6 * 3600_000) return false;
  } catch {}
  if (!asked || rank[why] >= rank[asked.why]) asked = { why, to, go };
  tick();
  timer ??= setInterval(tick, 1000);
  return true;
}

function tick() {
  if (!asked) return;
  const why = waitReason(momentNow(), asked.why, idleWait());
  document.documentElement.dataset.autoUpdate = why || 'now';
  if (why) return;
  if (keeper && !keeper()) {
    document.documentElement.dataset.autoUpdate = 'end screen not kept';
    return;
  }
  const a = asked;
  const how = nextTry(store()!, a.to, mine ?? '', a.why, Date.now());
  asked = null;
  if (timer) clearInterval(timer);
  timer = null;
  if (!how) return;
  try {
    sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ path: location.pathname + location.search, y: window.scrollY }));
  } catch {}
  a.go(how);
}

/* 'fresh': past the service worker and its caches, the address marked so nothing in between keeps an old page */
export async function freshLoad() {
  try {
    for (const r of (await navigator.serviceWorker?.getRegistrations?.()) ?? []) await r.unregister();
  } catch {}
  try {
    for (const k of await caches.keys()) await caches.delete(k);
  } catch {}
  const u = new URL(location.href);
  u.searchParams.set('fresh', String(Date.now()));
  location.replace(u.toString());
}

const SCROLL_KEY = 'tb:auto-update-scroll';

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && typeof document?.addEventListener === 'function') {
  const touch = () => void (lastInput = Date.now());
  for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(e, touch, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    hiddenAt = document.hidden ? Date.now() : 0;
    tick();
  });
}
