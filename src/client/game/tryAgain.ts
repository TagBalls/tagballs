
const TRY_KEY = 'tb:tryAgain';
const TRY_WINDOW_MS = 120_000;
const TRY_PLAIN = 2;

/* the presses kept (Date.now each), the last TRY_WINDOW_MS only */
function pressesIn(raw: string | null, now: number): number[] {
  try {
    const v = JSON.parse(raw ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((t): t is number => typeof t === 'number' && now - t >= 0 && now - t < TRY_WINDOW_MS) : [];
  } catch {
    return [];
  }
}

const store = () => (typeof sessionStorage === 'undefined' ? null : sessionStorage);
export function presses(now = Date.now()): number[] {
  try {
    return pressesIn(store()?.getItem(TRY_KEY) ?? null, now);
  } catch {
    return [];
  }
}
function notePress(now = Date.now()) {
  try {
    store()?.setItem(TRY_KEY, JSON.stringify([...presses(now), now]));
  } catch {}
}
export function clearPresses() {
  try {
    store()?.removeItem(TRY_KEY);
  } catch {}
}

/* The dropped-game screen's Retry. `pressed`: the player's own press (else its countdown). A press: always the fresh
   attempt. The countdown: rejoin once the site answered (`ready`) or after the automatic tries ran out (`!auto`), else
   ask the site again. */
type DropAct = 'rejoin' | 'poll';
/* the screen's automatic rejoin waits for this: the site answered after the drop (`at`), no outage, no update under
   way. A late answer counts whenever it lands: no time limit ever discards one (lib/updateNotice.ts POLL_SLOW_MS only
   changes the words shown) */
export function dropReady(o: { okAt: number; at: number; outage: boolean; deploying: boolean }): boolean {
  return o.okAt > o.at + 1500 && !o.outage && !o.deploying;
}
export function dropAct(o: { pressed: boolean; ready: boolean; auto: boolean }): DropAct {
  if (o.pressed) return 'rejoin';
  return o.ready || !o.auto ? 'rejoin' : 'poll';
}

/* whether a load is the automatic rejoin's (its first close is final, no second dial: #join-loop), not a press's: the
   newest automatic rejoin within `ms`, and no press after it */
export function autoRejoinLoad(rejoins: number[], pressed: number[], now: number, ms: number): boolean {
  const last = Math.max(-Infinity, ...rejoins.filter((t) => now - t < ms));
  if (!Number.isFinite(last)) return false;
  return !pressed.some((t) => t >= last);
}

/* After TRY_PLAIN presses: what is wrong, in plain words, where the page can tell; null before then (the screen's own
   words). `said`: the room's or World's own words, if any; `watch`: watching, so no Find another game (that joins as a
   player). */
type TryHelp = { line: string; find: boolean };
export function tryHelp(o: { presses: number; said?: string | null; watch?: boolean }): TryHelp | null {
  if (o.presses < TRY_PLAIN) return null;
  const find = !o.watch;
  const s = (o.said ?? '').toLowerCase();
  if (/ended|no longer|not found|doesn.t exist|link is wrong/.test(s)) return { line: 'This game has ended.', find };
  /* (the room's or World's own words: kept, they say more than we can) */
  if (o.said && o.said.trim()) return { line: o.said.trim(), find };
  return { line: find ? 'The game server is not answering. Find another game, or try again in a minute.' : 'The game server is not answering. Try again in a minute.', find };
}

/* The press itself: once per attempt (this page's life: a press loads the page again). Online: counted, and the page
   loads again now. Offline: counted and loaded when the network is back. `again`: this attempt was already pressed. */
export type Pressed = 'going' | 'waiting' | 'again';
let pressedHere = false;
export function pressRetry(o: { online?: () => boolean; reload?: () => void; onOnline?: (go: () => void) => void } = {}): Pressed {
  if (pressedHere) return 'again';
  pressedHere = true;
  const reload = o.reload ?? (() => location.reload());
  const go = () => {
    notePress();
    reload();
  };
  const online = o.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  if (online()) {
    go();
    return 'going';
  }
  (o.onOnline ?? ((f) => window.addEventListener('online', f, { once: true })))(go);
  return 'waiting';
}

/* Find another game: Quick Play anywhere but the game that didn't answer (as the end screen's New players, ?new=) */
export function findAnotherPath(room: string | null | undefined): string {
  return room && /^[a-z0-9_-]{1,80}$/.test(room) ? `/play?new=${encodeURIComponent(room)}` : '/play';
}
