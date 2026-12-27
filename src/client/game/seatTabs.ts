
export type Took = { k: string; tab: string; at: number };
/* what a stopped tab says (TAKEN_MSG is the room's own word, server-rs net.rs JOINED_AGAIN, lib/gameTabFind.ts) */
export const TAKEN_MSG = 'You opened this game in another tab.';
export const OTHER_MSG = 'Playing somewhere else.';

/* a seat the room closed (no code: 1005 on a WebSocket, 1000 on a WebTransport session) this soon after it was taken,
   FLAP_TIMES times running: someone else holds it */
const FLAP_MS = 8000;
const FLAP_TIMES = 2;
/* records older than this are dropped from localStorage */
const TOOK_KEEP_MS = 6 * 3600_000;

/* this tab's seat was taken by another tab after this tab took it */
export function displacedBy(mine: Took | null, other: Took | null | undefined): boolean {
  return !!mine && !!other && other.k === mine.k && other.tab !== mine.tab && other.at > mine.at;
}

export class FlapGuard {
  private n = 0;
  constructor(private within = FLAP_MS, private times = FLAP_TIMES) {}
  /* a connection closed `upMs` after its seat was taken (null: it never got one); clean: the room closed it on purpose.
     True: stop, the seat is held elsewhere. */
  closed(upMs: number | null, clean: boolean): boolean {
    if (upMs !== null && clean && upMs < this.within) this.n++;
    else if (upMs !== null) this.n = 0;
    return this.n >= this.times;
  }
}
export const cleanClose = (code: number) => code === 1000 || code === 1005;

const LS = 'tb:seat-tabs';
const tabId = Math.random().toString(36).slice(2, 10);
type Listener = (t: Took) => void;
const listeners = new Set<Listener>();
/* (only in a page: a channel with a listener would keep a node test running) */
let chan: BroadcastChannel | null | undefined;
function channel(): BroadcastChannel | null {
  if (chan !== undefined) return chan;
  chan = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('tb-seat-tabs') : null;
  chan?.addEventListener('message', (e: MessageEvent<Took>) => {
    const t = e.data;
    if (t && typeof t.k === 'string' && typeof t.tab === 'string' && typeof t.at === 'number' && t.tab !== tabId) for (const f of listeners) f(t);
  });
  return chan;
}

function readAll(): Record<string, Took> {
  try {
    const v = JSON.parse(localStorage.getItem(LS) ?? '{}') as Record<string, Took>;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/* the browser's part: this tab took seat `k` now; the last record of `k`; another tab taking one */
export const SeatTabs = {
  tab: tabId,
  took(k: string): Took {
    const t: Took = { k, tab: tabId, at: Date.now() };
    try {
      const all = readAll();
      for (const [key, v] of Object.entries(all)) if (!v || t.at - v.at > TOOK_KEEP_MS) delete all[key];
      all[k] = t;
      localStorage.setItem(LS, JSON.stringify(all));
    } catch {
      /* (no storage: the channel still tells open tabs) */
    }
    channel()?.postMessage(t);
    return t;
  },
  last(k: string): Took | null {
    return readAll()[k] ?? null;
  },
  on(f: Listener): () => void {
    listeners.add(f);
    channel();
    return () => listeners.delete(f);
  },
};
