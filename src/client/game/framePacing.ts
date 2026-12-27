
/* intervals of a second or more are a pause (a hidden tab, a stall): not a frame, never counted */
const PAUSE_MS = 1000;
/* seconds kept for Auto (two windows and a little) */
const KEEP = 32;

interface PaceSec { at: number; frames: number; miss: number; worst: number; refresh: number }

export class PaceMeter {
  /* the display's refresh interval, ms (0 until 16 intervals are seen) */
  refresh = 0;
  /* the last whole second */
  last: PaceSec = { at: 0, frames: 0, miss: 0, worst: 0, refresh: 0 };
  private ring = new Float64Array(128);
  private ringN = 0;
  private seen = 0;
  private secAt = 0;
  private secN = 0;
  private secMiss = 0;
  private secWorst = 0;
  /* the last KEEP seconds, oldest first once full */
  private secs: PaceSec[] = [];
  onSec: ((s: PaceSec) => void) | null = null;

  /* one frame: `dt` ms since the last one, at `now` (performance.now()) */
  add(dt: number, now: number) {
    if (!(dt > 0) || dt >= PAUSE_MS) {
      this.secAt = 0;
      return;
    }
    this.ring[this.ringN] = dt;
    this.ringN = (this.ringN + 1) & 127;
    this.seen++;
    if (this.seen === 16 || (this.seen & 31) === 0) this.measure();
    const r = this.refresh;
    const miss = r > 0 && dt > r * 1.5 ? Math.round(dt / r) - 1 : 0;
    if (!this.secAt || now - this.secAt > 2000) {
      this.secAt = now;
      this.secN = 0;
      this.secMiss = 0;
      this.secWorst = 0;
    }
    this.secN++;
    this.secMiss += miss;
    if (dt > this.secWorst) this.secWorst = dt;
    if (now - this.secAt >= 1000) {
      this.last = { at: now, frames: this.secN, miss: this.secMiss, worst: Math.round(this.secWorst * 10) / 10, refresh: r };
      if (this.secs.length >= KEEP) this.secs.shift();
      this.secs.push(this.last);
      this.onSec?.(this.last);
      this.secAt = now;
      this.secN = 0;
      this.secMiss = 0;
      this.secWorst = 0;
    }
  }
  private measure() {
    const n = Math.min(this.seen, 128);
    const s = Array.from(this.ring.subarray(0, n)).sort((a, b) => a - b);
    this.refresh = s[Math.floor(n * 0.25)];
  }
  /* the whole seconds that ended in [t0, t1) */
  since(t0: number, t1 = Infinity): PaceSec[] {
    return this.secs.filter((s) => s.at >= t0 && s.at < t1);
  }
}

