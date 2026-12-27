import { limit } from './limits';
const HEALTH_FLOOR_MS = limit('healthPace.HEALTH_FLOOR_MS');
const HEALTH_CEIL_MS = limit('healthPace.HEALTH_CEIL_MS');
const HEALTH_HISTORY = limit('healthPace.HEALTH_HISTORY');
/* the fewest starts a look allows (the cap is twice the steady need when that is more) */
const HEALTH_STARTS_MIN = limit('healthPace.HEALTH_STARTS_MIN');
/* how often World looks for due reads (worker.ts hostsTick, on its requests) */
export const HEALTH_LOOK_MS = limit('healthPace.HEALTH_LOOK_MS');

function phaseOf(url: string, sweep: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) h = Math.imul(h ^ url.charCodeAt(i), 0x01000193);
  return (h >>> 0) % Math.max(1, sweep);
}

/* a read's time limit from that address's last good reads' times (ms), newest last */
function limitFor(times: readonly number[] | undefined): number {
  if (!times?.length) return HEALTH_CEIL_MS;
  return Math.min(HEALTH_CEIL_MS, Math.max(HEALTH_FLOOR_MS, 3 * Math.max(...times) + 1000));
}
/* starts allowed in one look for n addresses: twice the steady need, HEALTH_STARTS_MIN at least */
function startsALook(n: number, sweep: number, look = HEALTH_LOOK_MS): number {
  return Math.max(HEALTH_STARTS_MIN, Math.ceil((2 * n * look) / Math.max(1, sweep)));
}

export class HealthPace {
  /* each address's sweep window it was last started in */
  private asked = new Map<string, number>();
  /* its last good reads' times, newest last; absent after a failed read (the ceiling next) */
  private times = new Map<string, number[]>();
  /* the reads out, and when each started (one out twice the ceiling is taken as lost: HostPicker ends a read at its limit) */
  private running = new Map<string, number>();
  /* due addresses a look's cap left for the next, oldest first */
  private waitingQ: string[] = [];
  private queued = new Set<string>();
  /* addresses whose read failed after a good one, read once more at the next look; the window of each one's last retry
     (no retry in the window after one: a server that fails every other read is read at most 1.5 times a window) */
  private again = new Set<string>();
  private retried = new Map<string, number>();
  /* how long each address's last read took when it answered, Infinity when it failed (worker.ts rustHold) */
  private last = new Map<string, number>();
  private now: () => number;
  constructor(o: { now?: () => number } = {}) {
    this.now = o.now ?? Date.now;
  }

  /* start every address whose phase came round in this `sweep` window (once a window), up to the look's cap, oldest due
     first; `start(url, ms, again)` reads under that time limit (again: the retry of a failed read, which must not take
     that failure as its answer); a result with `ok: false` or a throw is a failed read */
  look(urls: readonly string[], now: number, sweep: number, start: (url: string, ms: number, again: boolean) => Promise<unknown>) {
    for (const u of urls) {
      const win = Math.floor((now + phaseOf(u, sweep)) / sweep);
      if (this.asked.get(u) === win) continue;
      this.asked.set(u, win);
      if (this.queued.has(u)) continue;
      this.queued.add(u);
      this.waitingQ.push(u);
    }
    if (this.asked.size > 2 * urls.length + 64) {
      const keep = new Set(urls);
      for (const k of this.asked.keys()) if (!keep.has(k)) (this.asked.delete(k), this.times.delete(k), this.last.delete(k), this.retried.delete(k));
    }
    let left = startsALook(urls.length, sweep);
    const later: string[] = [];
    for (const u of this.waitingQ) {
      /* (its last read still out: at most one a time per address; it is due again at its next window) */
      if (now - (this.running.get(u) ?? -Infinity) < 2 * HEALTH_CEIL_MS && now >= (this.running.get(u) ?? now)) {
        this.queued.delete(u);
        this.again.delete(u);
        continue;
      }
      if (left <= 0) {
        later.push(u);
        continue;
      }
      left--;
      this.queued.delete(u);
      this.run(u, start);
    }
    this.waitingQ = later;
  }
  get inFlight() {
    return this.running.size;
  }
  get waiting() {
    return this.waitingQ.length;
  }
  limitOf(url: string) {
    return limitFor(this.times.get(url));
  }
  /* the address's last read: ms it took if it answered, Infinity if it failed, undefined if none yet */
  lastMs(url: string): number | undefined {
    return this.last.get(url);
  }
  private run(u: string, start: (url: string, ms: number, again: boolean) => Promise<unknown>) {
    const t0 = this.now();
    this.running.set(u, t0);
    const retry = this.again.delete(u);
    if (retry) this.retried.set(u, this.asked.get(u) ?? 0);
    let p: Promise<unknown>;
    try {
      p = start(u, this.limitOf(u), retry);
    } catch (e) {
      p = Promise.reject(e);
    }
    void p
      .then((r) => !(r && typeof r === 'object' && (r as { ok?: unknown }).ok === false), () => false)
      .then((good) => {
        if (this.running.get(u) === t0) this.running.delete(u);
        if (!this.asked.has(u)) return;
        if (!good) {
          this.last.set(u, Infinity);
          /* (lost after a good read: once more at the next look; the retry's own failure waits for the next window, and
             none in the window after a retry) */
          if (!retry && this.times.has(u) && !this.queued.has(u) && this.retried.get(u) !== (this.asked.get(u) ?? 0) - 1) (this.again.add(u), this.queued.add(u), this.waitingQ.push(u));
          return void this.times.delete(u);
        }
        const t = this.times.get(u) ?? [];
        t.push(Math.max(0, this.now() - t0));
        this.last.set(u, t[t.length - 1]);
        if (t.length > HEALTH_HISTORY) t.shift();
        this.times.set(u, t);
      });
  }
}
