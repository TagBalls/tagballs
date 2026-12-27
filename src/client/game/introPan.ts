
/* the pan in starts with this many seconds of countdown left */
const INTRO_PAN_LEFT_S = 6;
/* and takes this long */
export const INTRO_PAN_S = 1.05;
/* the countdown's zoom out to the whole map, and the whole-map key's ease both ways */
const OUT_S = 0.6, KEY_S = 0.14;

/* the countdown shows the whole map while more than INTRO_PAN_LEFT_S is left */
export const introWanted = (ticksLeft: number, tickRate: number) => ticksLeft > INTRO_PAN_LEFT_S * tickRate;

const smooth = (t: number) => t * t * (3 - 2 * t);
/* smooth's inverse on 0..1 */
const unsmooth = (y: number) => 0.5 - Math.sin(Math.asin(Math.max(-1, Math.min(1, 1 - 2 * y))) / 3);
const easeOut = (u: number) => 1 - (1 - Math.max(0, Math.min(1, u))) ** 3;

export class OverviewTween {
  /* the eased amount of whole-map view: 0 your view, 1 the whole map */
  value = 0;
  /* its linear clock, 0..1 (smooth of it is value, outside the pan in) */
  private t = 0;
  /* the last whole-map view was the countdown's: leaving it is the slow pan in */
  private panIn = false;
  private wanted = false;
  /* the pan in under way: from the value it left at, p 0..1 */
  private pan: { from: number; p: number } | null = null;

  /* one frame; a slow frame moves it at most a 30th of a second, so it never jumps */
  step(dt: number, showOverview: boolean, intro: boolean): number {
    const want = showOverview || intro;
    if (intro) this.panIn = true;
    else if (showOverview) this.panIn = false;
    if (!want && this.wanted && this.panIn && this.value > 0) this.pan = { from: this.value, p: 0 };
    if (want) this.pan = null;
    this.wanted = want;
    const dur = want ? (intro ? OUT_S : KEY_S) : this.panIn ? INTRO_PAN_S : KEY_S;
    const step = Math.min(dt, 1 / 30) / dur;
    if (this.pan) {
      this.pan.p = Math.min(1, this.pan.p + step);
      this.value = this.pan.from * (1 - easeOut(this.pan.p));
      /* (the clock follows, so the whole-map key pressed mid-pan carries on from here) */
      this.t = unsmooth(this.value);
      if (this.pan.p >= 1) this.pan = null;
    } else {
      this.t = want ? Math.min(1, this.t + step) : Math.max(0, this.t - step);
      this.value = smooth(this.t);
    }
    return this.value;
  }
}
