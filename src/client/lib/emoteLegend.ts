
const PAGE_TAP_MS = 4000;
const PAGE_HOLD_MS = 300;
const FADE_MS = 400;

export type LegendState = 'on' | 'fading' | 'off';

export class EmoteLegendClock {
  /* the page key */
  private pDown = false;
  private pDownAt = -1e9;
  /* this press hid a tap's legend: its release does nothing */
  private pSwallow = false;
  /* a tap's legend and arming last until then */
  private pUntil = -1e9;
  /* when the page legend went, for its fade (a tap's running out counts from pUntil) */
  private pOffAt = -1e9;
  /* sent on the outer ring since the last press */
  private pUsed = false;
  /* the legend key: up (pressed once); it goes with no fade */
  private tOn = false;

  pageDown(now: number) {
    if (this.pDown) return;
    this.pDown = true;
    if (!this.pUsed && now < this.pUntil) {
      /* a second tap: hide */
      this.pSwallow = true;
      this.pUntil = -1e9;
      this.pOffAt = now;
      return;
    }
    this.pSwallow = false;
    this.pUsed = false;
    this.pDownAt = now;
    this.pUntil = -1e9;
  }

  pageUp(now: number) {
    if (!this.pDown) return;
    this.pDown = false;
    if (this.pSwallow) {
      this.pSwallow = false;
      return;
    }
    if (this.pUsed) return;
    if (now - this.pDownAt <= PAGE_HOLD_MS) this.pUntil = this.pDownAt + PAGE_TAP_MS;
    else this.pOffAt = now;
  }

  /* the page key's keyup never came (lib/emotePage.ts: Cmd down, or Cmd's keyup lost): let go as a hold ends, never a
     tap that arms the ring */
  pageLost(now: number) {
    if (!this.pDown) return;
    this.pDown = false;
    this.pSwallow = false;
    if (!this.pUsed) this.pOffAt = now;
  }

  /* an emote went out on the outer ring */
  pageUsed(now: number) {
    if (this.pUsed) return;
    const wasOn = this.pageOn(now);
    this.pUsed = true;
    this.pUntil = -1e9;
    if (wasOn) this.pOffAt = now;
  }

  /* the outer ring is armed: the next emote key sends its outer slot */
  pageArmed(now: number) {
    return (this.pDown && !this.pSwallow) || (!this.pUsed && now < this.pUntil);
  }

  /* the outer ring's legend is up (armed and not used yet) */
  pageOn(now: number) {
    return !this.pUsed && ((this.pDown && !this.pSwallow) || now < this.pUntil);
  }

  page(now: number): LegendState {
    if (this.pageOn(now)) return 'on';
    const off = Math.max(this.pOffAt, this.pUntil > -1e9 && this.pUntil <= now ? this.pUntil : -1e9);
    return now - off < FADE_MS ? 'fading' : 'off';
  }

  /* the legend key pressed (not a repeat): up, or gone if it was up */
  tabToggle(now: number) {
    if (this.tabClose(now)) return;
    this.tOn = true;
  }
  /* it goes at once (Esc too); false when it wasn't up */
  tabClose(_now: number) {
    if (!this.tOn) return false;
    this.tOn = false;
    return true;
  }
  tab(_now: number): LegendState {
    return this.tOn ? 'on' : 'off';
  }

  /* another window, or typing: everything goes at once, no fade */
  drop() {
    this.pDown = false;
    this.pSwallow = false;
    this.pUntil = -1e9;
    this.pOffAt = -1e9;
    this.tOn = false;
  }

  /* the next moment either legend changes on its own (a tap running out, a fade ending), for a timer; Infinity: none */
  nextChange(now: number) {
    let t = Infinity;
    const later = (x: number) => { if (x > now && x < t) t = x; };
    if (!this.pUsed) later(this.pUntil);
    later(this.pUntil + FADE_MS);
    later(this.pOffAt + FADE_MS);
    return t;
  }
}
