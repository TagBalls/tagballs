/* A steady tick for Join when a spot opens (game/spotJoinLive.ts): a worker's timers keep time in a hidden tab, where
   the page's own run once a second at best, and once a minute after a while. Four a second; the page compares
   against the clock on each, so a late one only catches up. */
const ctx = self as unknown as { postMessage(m: number): void };
setInterval(() => ctx.postMessage(Date.now()), 250);
