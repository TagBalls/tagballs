import { noticeSound } from './gameRemind';

/* the server's word to a tab whose player another tab took over (server/host.ts JOINED_AGAIN; scripts/game-tab-find-test.ts) */
export const JOINED_AGAIN_MSG = 'You opened this game in another tab.';
const FIND_TITLE = '▶ Your game is here';
const FLASH_MS = 10_000;
const ANSWER_MS = 1000;

type Msg = { t: 'find'; from: string } | { t: 'here'; to: string; from: string };
const me = Math.random().toString(36).slice(2, 10);
const chan: BroadcastChannel | null = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('tb-game-tab') : null;

/* game tabs this page opened (window.open), newest last: the one that answers, or the last still open, is focused */
const opened: Window[] = [];
export function openGameTab(url: string): Window | null {
  /* (without noopener: the same site, and the handle is how this page can bring that tab up later) */
  const w = window.open(url, '_blank');
  if (w) {
    opened.push(w);
    if (opened.length > 8) opened.shift();
  }
  return w;
}

/* the page holding a live game says so (pages/Play.tsx); the last one registered answers */
let holding: (() => boolean) | null = null;
export function holdGameHere(live: () => boolean): () => void {
  holding = live;
  return () => {
    if (holding === live) holding = null;
  };
}

/* this tab, when another asks: its title and the sound */
let stopFlash: (() => void) | null = null;
function identifyHere() {
  stopFlash?.();
  if (typeof document === 'undefined') return;
  noticeSound();
  /* (showing already: nothing to flash) */
  if (!document.hidden) return;
  let real = document.title;
  const tick = () => {
    if (document.title === FIND_TITLE) document.title = real;
    else {
      real = document.title;
      document.title = FIND_TITLE;
    }
  };
  const stop = () => {
    clearInterval(timer);
    clearTimeout(end);
    document.removeEventListener('visibilitychange', seen);
    window.removeEventListener('focus', stop);
    if (document.title === FIND_TITLE) document.title = real;
    stopFlash = null;
  };
  const seen = () => !document.hidden && stop();
  tick();
  const timer = window.setInterval(tick, 1000);
  const end = setTimeout(stop, FLASH_MS);
  document.addEventListener('visibilitychange', seen);
  window.addEventListener('focus', stop);
  stopFlash = stop;
}

const waiting = new Map<string, () => void>();
chan?.addEventListener('message', (e: MessageEvent<Msg>) => {
  const m = e.data;
  if (!m || typeof m !== 'object') return;
  if (m.t === 'find' && m.from !== me && holding?.()) {
    chan.postMessage({ t: 'here', to: m.from, from: me } satisfies Msg);
    identifyHere();
  } else if (m.t === 'here' && m.to === me) waiting.get(m.to)?.();
});

/* "Show me that tab": true when a game tab answered (it's flashing, or focused when this page opened it) */
export function findGameTab(): Promise<boolean> {
  /* (a tab this page opened: brought up directly) */
  const mine = [...opened].reverse().find((w) => !w.closed);
  try {
    mine?.focus();
  } catch {
    /* gone */
  }
  if (!chan) return Promise.resolve(!!mine);
  return new Promise((done) => {
    const t = setTimeout(() => {
      waiting.delete(me);
      done(!!mine);
    }, ANSWER_MS);
    waiting.set(me, () => {
      clearTimeout(t);
      waiting.delete(me);
      done(true);
    });
    chan.postMessage({ t: 'find', from: me } satisfies Msg);
  });
}
