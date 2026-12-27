import { TICK_RATE } from '../../shared/constants';

interface TakeCountEv { id: number; until: number; h?: 1 }

/* the number a ball shows `left` ticks before its takeover: 3, 2, 1, or 0 (none) */
const countDigit = (left: number) => (left > 0 ? Math.min(3, Math.ceil(left / TICK_RATE)) : 0);

export class TakeCounts {
  /* each counting ball: the takeover's tick, and the last number shown on it (0: none yet) */
  private list = new Map<number, { until: number; shown: number }>();
  on(ev: TakeCountEv) {
    if (!(ev.until > 0)) this.list.delete(ev.id);
    else this.list.set(ev.id, { until: ev.until, shown: 0 });
  }
  /* each frame: `show` is called once per number as it comes due (the room's tick now: client.serverTickNow) */
  frame(tickNow: number, show: (id: number, digit: number) => void) {
    for (const [id, c] of this.list) {
      const d = countDigit(c.until - tickNow);
      if (d === 0) {
        this.list.delete(id);
        continue;
      }
      if (d !== c.shown) {
        c.shown = d;
        show(id, d);
      }
    }
  }
  /* a new map or game: no count carries over */
  clear() {
    this.list.clear();
  }
  get size() {
    return this.list.size;
  }
}
