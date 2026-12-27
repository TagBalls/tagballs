const LOCK = { WIN: 3000, SETTLE: 500, LATE: 0.05, STEADY: 0.01, UP0: 30_000, UP_MAX: 300_000, MIN_HZ: 59, GAIN: 0.5, BLOCK0: 30_000 };

/* the largest N with hz / N >= 59 (1: nothing to lock to) */
const floorN = (hz: number) => (hz > 0 ? Math.max(1, Math.floor(hz / LOCK.MIN_HZ)) : 1);

export class AutoLock {
  /* draw every nth refresh */
  n = 1;
  nMax = 1;
  hz = 0;
  /* the floor's last full window was over the line: the screen's lowest whole rate is not held */
  floorLate = false;
  /* stepped down at least once (the Settings notice) */
  stepped = false;
  /* changes of n so far (tests) */
  changes = 0;
  private wt: number[] = [];
  private wl: number[] = [];
  private head = 0;
  private lateN = 0;
  private since = 0;
  private steadySince = 0;
  private upWait = LOCK.UP0;
  private trying = 0;
  private keptAt = -1e12;
  /* a step down on trial: the n it came from and the late share that caused it; the late line for a step down */
  private downFrom = 0;
  private downShare = 0;
  line = LOCK.LATE;
  /* no step down before this time; the block after the next failed trial */
  private downAt = -1e12;
  private downWait = LOCK.BLOCK0;

  setHz(hz: number, now: number) {
    if (hz === this.hz) return;
    this.hz = hz;
    this.nMax = floorN(hz);
    if (this.n > this.nMax) this.n = this.nMax;
    this.reset(now);
  }
  private reset(now: number) {
    this.since = now;
    this.steadySince = now;
    this.wt.length = this.wl.length = 0;
    this.head = this.lateN = 0;
    this.floorLate = false;
  }
  private change(n: number, now: number) {
    this.n = n;
    this.changes++;
    this.reset(now);
  }
  /* a drawn frame at `now`, `k` refreshes after the last drawn one; `lowered`: Auto quality has a step on. The n to use. */
  drawn(now: number, k: number, lowered: boolean): number {
    if (this.nMax <= 1) return 1;
    const start = this.since + LOCK.SETTLE;
    if (now < this.since) this.reset(now);
    if (now < start) return this.n;
    const late = k > this.n ? 1 : 0;
    this.wt.push(now);
    this.wl.push(late);
    this.lateN += late;
    while (this.wt[this.head] < now - LOCK.WIN) this.lateN -= this.wl[this.head++];
    if (this.head > 512) {
      this.wt.splice(0, this.head);
      this.wl.splice(0, this.head);
      this.head = 0;
    }
    if (now - start < LOCK.WIN) return this.n;
    const share = this.lateN / (this.wt.length - this.head);
    if (this.trying) {
      const from = this.trying;
      this.trying = 0;
      if (share > LOCK.LATE) {
        this.upWait = Math.min(LOCK.UP_MAX, this.upWait * 2);
        this.change(from, now);
        return this.n;
      }
      this.keptAt = now;
    }
    if (this.downFrom) {
      const from = this.downFrom;
      this.downFrom = 0;
      if (share <= LOCK.LATE || share > this.downShare * LOCK.GAIN) this.line = Math.max(LOCK.LATE, share / LOCK.GAIN);
      /* no clear gain: the late frames are not this game's; back */
      if (share > this.downShare * LOCK.GAIN) {
        this.change(from, now);
        this.downAt = now + this.downWait;
        this.downWait = Math.min(LOCK.UP_MAX, this.downWait * 2);
        return this.n;
      }
    }
    if (share <= LOCK.STEADY) {
      this.line = LOCK.LATE;
      this.downWait = LOCK.BLOCK0;
    }
    if (share > (this.n < this.nMax ? this.line : LOCK.LATE)) {
      if (this.n < this.nMax && now < this.downAt) {
        this.steadySince = now;
        return this.n;
      }
      if (this.n < this.nMax) {
        this.upWait = now - this.keptAt < this.upWait * 2 ? Math.min(LOCK.UP_MAX, this.upWait * 2) : LOCK.UP0;
        this.stepped = true;
        this.downFrom = this.n;
        this.downShare = share;
        this.change(this.n + 1, now);
      } else {
        this.floorLate = true;
        this.steadySince = now;
      }
      return this.n;
    }
    this.floorLate = false;
    if (share > LOCK.STEADY) this.steadySince = now;
    else if (this.n > 1 && !lowered && now - this.steadySince >= this.upWait) {
      this.trying = this.n;
      this.change(this.n - 1, now);
    }
    return this.n;
  }
}

export class RefreshClock {
  idx = 0;
  private tc = 0;
  private p = 0;
  private last = -1;
  at(now: number, p: number): number {
    if (p !== this.p || this.last < 0 || now < this.last || now - this.last > 1000) {
      this.idx += this.last < 0 || now < this.last || !this.p ? 1 : Math.max(1, Math.round((now - this.last) / this.p));
      this.p = p;
      this.tc = now;
    } else {
      const k = Math.max(1, Math.floor((now - this.tc) / p + 0.3));
      this.idx += k;
      this.tc += k * p;
      const res = now - this.tc;
      this.tc += res < 0 ? res / 4 : res / 64;
    }
    this.last = now;
    return this.idx;
  }
}

/* a renderer string (WEBGL_debug_renderer_info) that names a chip built into the processor: Intel's
   (UHD, Iris, the Arc in Core Ultra; not the Arc A or B cards) and AMD's (Radeon Graphics, Vega, the 6x0M to 8x0M).
   Apple's one chip and software drawing are not. */
export function integratedGpu(r: string): boolean {
  if (/swiftshader|llvmpipe|software|apple/i.test(r)) return false;
  if (/intel/i.test(r)) return !/arc\(?t?m?\)? ?[ab]\d{3}/i.test(r);
  if (/radeon|amd/i.test(r)) return !/\brx\b|radeon pro|firepro|instinct/i.test(r) && /radeon\(?t?m?\)? graphics|vega \d+|radeon \d{3}m\b|\b[678][0-9]0m\b/i.test(r);
  return false;
}
