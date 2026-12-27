import type { Pt } from './spawnPan';

type DriftCfg = { k: number; tauMs: number; capTiles: number };
/* the numbers: share of the ball's speed kept at the pop, decay time constant, cap on the total drift */
const DRIFT_DEFAULTS: DriftCfg = { k: 0.35, tauMs: 250, capTiles: 1.5 };
/* the one switch: false = no drift anywhere (today's camera, byte for byte) */
const DRIFT_ON = true;

/* null = off */
let driftConfig: DriftCfg | null = DRIFT_ON ? { ...DRIFT_DEFAULTS } : null;

/* how far (tiles) along the ball's heading the camera has drifted t ms after the pop; v0 in tiles per second */
function driftTiles(v0: number, tMs: number, c: DriftCfg | null): number {
  if (!c || !(v0 > 0) || !(tMs > 0) || !(c.k > 0) || !(c.tauMs > 0)) return 0;
  const tau = c.tauMs / 1000;
  const raw = c.k * v0 * tau * (1 - Math.exp(-tMs / c.tauMs));
  return Math.min(raw, Math.max(0, c.capTiles));
}

/* Per pop: remembers your last speed while alive; from the first dead frame gives the drifted camera. */
export class DeathDrift {
  private v: Pt = { x: 0, y: 0 };
  private base: Pt | null = null;
  private t0 = 0;
  /* `cam` is the camera this frame before any drift; returns the drifted camera, or null (alive, or off) */
  step(alive: boolean, now: number, ball: { vx: number; vy: number } | undefined, cam: Pt, bounds: Pt): Pt | null {
    if (alive) {
      if (ball) this.v = { x: ball.vx, y: ball.vy };
      this.base = null;
      return null;
    }
    const c = driftConfig;
    if (!c) return null;
    if (!this.base) {
      this.base = { ...cam };
      this.t0 = now;
    }
    const sp = Math.hypot(this.v.x, this.v.y);
    const d = driftTiles(sp, now - this.t0, c);
    if (d <= 0) return null;
    return {
      x: Math.max(0, Math.min(bounds.x, this.base.x + (this.v.x / sp) * d)),
      y: Math.max(0, Math.min(bounds.y, this.base.y + (this.v.y / sp) * d)),
    };
  }
}
