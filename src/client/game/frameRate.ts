import { AutoLock, RefreshClock } from './frameLock';
type FrameRatePick = 'auto' | 'screen' | `${number}`;
export function framePick(v: unknown, hz = 0): FrameRatePick {
  if (v === 'auto' || v === 'screen') return v;
  if (typeof v !== 'string' || !/^[1-9]\d{1,3}$/.test(v) || Number(v) < 20) return 'auto';
  return hz > 0 && !framesFor(hz).includes(Number(v)) ? 'auto' : (v as `${number}`);
}
export function framesFor(hz: number): number[] {
  const n = hz > 0 ? Math.max(2, Math.round(hz / 30)) : 0;
  return !n || Math.abs(hz / n - 30) <= 3 ? [...capsFor(hz), 30] : capsFor(hz);
}
export class DrawnCount {
  steps = 0;
  drawn = 0;
  add(draw: boolean) { this.steps++; if (draw) this.drawn++; }
  /* the second's counts, then zero: drawn frames for the readout, every rAF step for the hitch line */
  take() { const r = { fps: this.drawn, steps: this.steps }; this.steps = this.drawn = 0; return r; }
}

const RATES = [60, 72, 75, 90, 100, 120, 144, 165, 170, 175, 180, 200, 240, 280, 300, 360, 480, 500];
function hzOf(gaps: number[], fitOnly = false): number {
  if (gaps.length < 16) return 0;
  const g = gaps.filter((x) => x > 1 && x < 50);
  if (g.length < 16) return 0;
  const fit: number[] = [];
  let top = 0;
  for (const r of RATES) {
    const p = 1000 / r;
    let near = 0, t = 0, c = 0, sn = 0;
    for (const x of g) {
      if (x > p * 0.6 && x < p * 1.4) near++;
      t += x;
      c += Math.cos((2 * Math.PI * t) / p);
      sn += Math.sin((2 * Math.PI * t) / p);
    }
    const f = near >= g.length * 0.3 ? Math.hypot(c, sn) / g.length : 0;
    fit.push(f);
    if (f > top) top = f;
  }
  if (top >= 0.3) {
    const best = RATES[fit.indexOf(top)];
    /* (a whole divisor that fits about as well wins: late rAF times wrap round a half-length grid as well as the real one) */
    for (let k = 0; k < RATES.length; k++) if (RATES[k] < best && best % RATES[k] === 0 && fit[k] >= top * 0.85) return RATES[k];
    return best;
  }
  if (fitOnly) return 0;
  const s = g.sort((a, b) => a - b);
  const hz = 1000 / s[Math.floor(s.length * 0.25)];
  return RATES.find((r) => Math.abs(hz - r) / r < 0.03) ?? Math.round(hz);
}
const KB = 0.005, KW = 24, KG = Array.from({ length: 2 * KW + 1 }, (_, i) => Math.exp(-0.5 * ((i - KW) / 6) ** 2));
const KLO = Math.log(1.5), KN = Math.ceil((Math.log(40) - KLO) / KB);
function hzPeak(gaps: number[]): number {
  const d = new Float64Array(KN);
  let n = 0;
  for (const x of gaps) {
    if (!(x > 1.5 && x < 40)) continue;
    const c = Math.round((Math.log(x) - KLO) / KB);
    for (let j = -KW; j <= KW; j++) if (c + j >= 0 && c + j < KN) d[c + j] += KG[j + KW];
    n++;
  }
  if (n < 64) return 0;
  let mx = 0;
  for (let i = 0; i < KN; i++) if (d[i] > mx) mx = d[i];
  for (let i = 1; i < KN - 1; i++) {
    if (d[i] >= d[i - 1] && d[i] >= d[i + 1] && d[i] >= 0.4 * mx) {
      const hz = 1000 / Math.exp(KLO + i * KB);
      let b = 0, be = 0.06;
      for (const r of RATES) if (Math.abs(hz - r) / r < be) { be = Math.abs(hz - r) / r; b = r; }
      return b;
    }
  }
  return 0;
}
/* the caps a screen of `hz` can hold evenly: every 2nd, 3rd ... refresh, down to 60 a second */
function capsFor(hz: number): number[] {
  const out: number[] = [];
  for (let n = 2; hz / n >= 59; n++) out.push(Math.round(hz / n));
  return out;
}
const HZ_KEY = 'tb:hz';
export const savedHz = () => { try { return Number(localStorage.getItem(HZ_KEY)) || 0; } catch { return 0; } };
const saveHz = (hz: number) => { try { localStorage.setItem(HZ_KEY, String(hz)); } catch { /* private mode */ } };
/* (Settings: the screen's rate for the list of caps, from a short run of frames; the last one seen until then) */
export function measureHz(done: (hz: number) => void, frames = 48) {
  const gaps: number[] = [];
  let last = -1, raf = 0;
  const tick = (t: number) => {
    if (last >= 0) gaps.push(t - last);
    last = t;
    if (gaps.length < frames) raf = requestAnimationFrame(tick);
    else { const hz = hzOf(gaps); if (hz) { saveHz(hz); done(hz); } }
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

/* Auto's lock stepped down in a game on this device: the Settings line about the graphics chip reads it */
const LOCK_KEY = 'tb:lock-down';
export const savedLockDown = () => { try { return !!localStorage.getItem(LOCK_KEY); } catch { return false; } };
const saveLockDown = () => { try { if (!localStorage.getItem(LOCK_KEY)) localStorage.setItem(LOCK_KEY, String(Date.now())); } catch { /* private mode */ } };

const SW = (globalThis as { __TB_HALF?: boolean }).__TB_HALF;
/* (off until its frame spacing is tuned: on the stand-in at 60 ms it drew 30 a second with p95 gaps of 55 ms against 47
   at the uneven 35; at 0 ms it cut p95 133 to 76. Frame rate 30, picked, is on:) */
const HALF_AUTO = { on: SW ?? false };

const WIN = 3000, SLOW_FPS = 50, MIN_GAP = 25, RETRY = 30_000, RETRY_MAX = 300_000;

class FrameRate {
  /* drawing every second frame now */
  half = false;
  /* (Auto's lock, for the label: "Auto (Low, 30 fps)") */
  auto = false;
  private gaps: number[] = [];
  private gapSum = 0;
  private lastDraw = 0;
  private lockedAt = 0;
  private retry = RETRY;
  private tried = 0;
  private listeners = new Set<() => void>();
  /* (a cap) the last 256 frame intervals (the phase fit reads the last 64) and the refresh they give, ms (0 until known) */
  private ring: number[] = [];
  private ringN = 0;
  private hzRead = 0;
  private hzAt = 0;
  refreshMs = 0;
  /* the refresh index of each frame, the last drawn one's, Auto's lock */
  private clock = new RefreshClock();
  private lastIdx = -1;
  lock = new AutoLock();
  /* Auto is locking (a known refresh with a whole rate down to 60 under it) */
  lockOn = false;
  /* Auto quality may not step the picture down: Auto's frame rate is still above its floor, or holds it */
  get qualityHold() { return this.lockOn && !(this.lock.n === this.lock.nMax && this.lock.floorLate); }

  /* this frame (rAF time `now`, `gap` ms since the one before): whether it is drawn */
  frame(now: number, gap: number, pick: FrameRatePick, low: boolean, lowered = false): boolean {
    if (gap > 0 && gap < 1000) {
      this.gaps.push(gap);
      this.gapSum += gap;
      while (this.gapSum - this.gaps[0] >= WIN) this.gapSum -= this.gaps.shift()!;
    }
    if (gap > 1 && gap < 50) {
      this.ring[this.ringN++ % 256] = gap;
      if (this.ringN % (this.refreshMs ? 128 : 32) === 0) {
        /* (in order, oldest first: the phase fit adds them up) */
        const o = this.ringN % 256;
        const all = this.ringN >= 256 ? this.ring.slice(o).concat(this.ring.slice(0, o)) : this.ring;
        let hz = hzOf(all.slice(-64), this.refreshMs > 0 || this.ringN < 128);
        if (!hz && this.refreshMs && this.ringN >= 256 && now - this.hzAt < 30_000) hz = hzPeak(all);
        /* a computer that misses refreshes reads lower than its screen: once this game has a rate, only a
           higher one read twice in a row replaces it (a slower screen plugged in mid-game is drawn on every rAF all the
           same: its refreshes count as several); before that, the rate Settings measured on a light page stands when it
           is a whole multiple of what the game reads */
        const sv = savedHz();
        const cur = this.refreshMs ? Math.round(1000 / this.refreshMs) : 0;
        if (hz && !cur && sv > hz && Math.abs(sv / hz - Math.round(sv / hz)) < 0.05) hz = sv;
        const again = hz === this.hzRead;
        this.hzRead = hz;
        if (hz && (!cur || (hz > cur && again))) {
          if (!this.refreshMs && hz !== sv) saveHz(hz);
          this.refreshMs = 1000 / hz;
          this.hzAt = now;
          this.lock.setHz(hz, now);
        }
      }
    }
    const idx = this.refreshMs > 0 ? this.clock.at(now, this.refreshMs) : 0;
    const cap = pick !== 'auto' && pick !== 'screen' ? Number(pick) : 0;
    this.lockOn = pick === 'auto' && this.refreshMs > 0 && this.lock.nMax > 1;
    if ((cap > 0 || this.lockOn) && this.refreshMs > 0) {
      if (this.half !== (pick === '30') || this.auto) { this.half = pick === '30'; this.auto = false; for (const l of this.listeners) l(); }
      const n = this.lockOn ? this.lock.n : Math.max(this.half ? 2 : 1, Math.round(1000 / cap / this.refreshMs));
      const k = idx - this.lastIdx;
      if (n === 1 || k >= n || this.lastIdx < 0 || k <= 0) {
        if (this.lockOn && this.lastIdx >= 0 && k > 0) {
          const was = this.lock.n;
          if (this.lock.drawn(now, k, lowered) !== was) {
            if (this.lock.stepped) saveLockDown();
            for (const l of this.listeners) l();
          }
        }
        this.lastIdx = idx;
        this.lastDraw = now;
        return true;
      }
      return false;
    }
    this.lastIdx = idx;
    let half = pick === '30';
    let auto = false;
    if ((pick === 'auto' || pick === 'screen') && low && HALF_AUTO.on) {
      const full = this.gapSum >= WIN * 0.9;
      /* (the rate the frames ran at: while every second one is drawn, the frames still come at the screen's pace) */
      const fps = full ? (this.gaps.length * 1000) / this.gapSum : 60;
      if (this.auto) {
        /* a long stretch at 30: try 60 again */
        auto = !(now - this.lockedAt >= this.retry);
        if (!auto) this.tried = now;
      } else if (full && fps < SLOW_FPS && (!this.tried || now - this.tried > WIN)) {
        auto = true;
        /* (60 tried and slow again soon after: twice as long at 30 before the next try) */
        this.retry = this.tried && now - this.tried < WIN * 2 ? Math.min(RETRY_MAX, this.retry * 2) : this.tried ? this.retry : RETRY;
        this.lockedAt = now;
        this.tried = 0;
        this.gaps = [];
        this.gapSum = 0;
      }
      half = auto;
    } else if (this.auto) this.tried = 0;
    if (half !== this.half || auto !== this.auto) {
      this.half = half;
      this.auto = auto;
      for (const l of this.listeners) l();
    }
    if (!half || now - this.lastDraw >= MIN_GAP) {
      this.lastDraw = now;
      return true;
    }
    return false;
  }
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
}

/* the game page's (one at a time): Play makes it, the quality badge reads it */
export const frameRate = new FrameRate();
