const REDIAL_FIRST_MS = 500;
const REDIAL_MAX_MS = 15_000;
const REDIAL_STABLE_MS = 10_000;
const REDIAL_JITTER = 0.25;
/* and never more than REDIAL_CAP dials in REDIAL_WINDOW_MS, however long each connection stayed up: a room that keeps
   letting the page in and closing it again (another tab or device on the same seat, #two-tabs) can't keep it dialling */
const REDIAL_CAP = 12;
const REDIAL_WINDOW_MS = 300_000;
/* the last dial goes this long before the seat hold runs out (later, the room has let the seat go) */
export const REDIAL_LAST_MS = 500;
/* a dial this much past its time means the page stood still (asleep): a hold that ran out then was the page's being
   away, not the room's (client.ts wasAway) */
export const REDIAL_LATE_MS = 5_000;

/* the wait before the n-th dial in a row (0 first), `rnd` in [0, 1) */
function redialDelay(n: number, rnd = Math.random()): number {
  const base = Math.min(REDIAL_MAX_MS, REDIAL_FIRST_MS * 2 ** Math.min(n, 16));
  return Math.round(base * (1 - REDIAL_JITTER + 2 * REDIAL_JITTER * rnd));
}

export class RedialPace {
  private n = 0;
  private upAt = 0;
  constructor(private rnd: () => number = Math.random) {}
  /* a connection opened */
  opened(now: number) {
    this.upAt = now;
  }
  /* it dropped: the wait before dialing again, kept inside what's `left` of the seat hold; null: no time for another */
  private dials: number[] = [];
  next(now: number, left = Infinity): number | null {
    if (this.upAt && now - this.upAt >= REDIAL_STABLE_MS) this.n = 0;
    this.upAt = 0;
    const room = left - REDIAL_LAST_MS;
    if (room < 100) return null;
    this.dials = this.dials.filter((t) => now - t < REDIAL_WINDOW_MS);
    if (this.dials.length >= REDIAL_CAP) return null;
    this.dials.push(now);
    return Math.min(redialDelay(this.n++, this.rnd()), room);
  }
}
