import { metaLetGo, type KeyEv } from '../game/heldKeys';

const ALONE_HOLD_MS = 1500;

interface HoldEv extends KeyEv {
  shiftKey?: boolean;
  ctrlKey?: boolean;
  repeat?: boolean;
}

export class AloneHold {
  /* when the hold began (-1: not held) */
  private since = -1;
  /* another key or modifier was down at the press or went down during the hold */
  private spoiled = false;
  /* the other keys down now */
  private readonly others = new Set<string>();
  constructor(private mine: (code: string) => boolean, readonly ms = ALONE_HOLD_MS) {}

  /* every keydown and keyup the window sees; true when what shows may have changed */
  event(e: HoldEv, now: number): boolean {
    const was = this.shown(now), held = this.since >= 0, sp = this.spoiled;
    metaLetGo(this.others, e, false);
    const mods = !!(e.metaKey || e.shiftKey || e.ctrlKey);
    if (this.mine(e.code)) {
      if (e.type === 'keydown' && !e.repeat && this.since < 0) {
        this.since = now;
        this.spoiled = mods || this.others.size > 0;
      } else if (e.type === 'keyup') {
        this.since = -1;
        this.spoiled = false;
      }
    } else {
      if (e.type === 'keydown') this.others.add(e.code);
      else if (e.type === 'keyup') this.others.delete(e.code);
      if (this.since >= 0 && (e.type === 'keydown' || mods)) this.spoiled = true;
    }
    return was !== this.shown(now) || held !== this.since >= 0 || sp !== this.spoiled;
  }
  /* the key is held (alone or not) */
  get held() {
    return this.since >= 0;
  }
  shown(now: number) {
    return this.since >= 0 && !this.spoiled && now - this.since >= this.ms;
  }
  /* when it will show on its own, for a timer; Infinity: never this hold */
  nextChange(now: number) {
    const at = this.since + this.ms;
    return this.since >= 0 && !this.spoiled && at > now ? at : Infinity;
  }
  /* blur, hidden, typing: nothing held, nothing shown */
  reset() {
    this.since = -1;
    this.spoiled = false;
    this.others.clear();
  }
}
