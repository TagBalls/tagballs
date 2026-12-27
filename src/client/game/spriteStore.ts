import type { Sprite } from './drawBackend';

/* scales kept per key, and pictures repainted at a new scale per frame */
const VARIANTS = 3;
export const REPAINTS = 6;
const DEVICE_GB = (globalThis as { navigator?: { deviceMemory?: number } }).navigator?.deviceMemory;
const STORE_BUDGET = (typeof DEVICE_GB === 'number' && DEVICE_GB <= 4 ? 12 : 24) * 1048576;

export class SpriteStore {
  budget = STORE_BUDGET;
  bytes = 0;
  count = 0;
  /* pictures dropped, and frames a sweep found nothing it could drop while over the budget */
  evictions = 0;
  over = 0;
  /* repaints at a new scale left this frame */
  repaints = REPAINTS;
  private byKey: Map<string, Sprite>[];
  private all: Sprite[] = [];
  private retry = 0;
  private gone = 0;
  constructor(classes: number) {
    this.byKey = [];
    for (let i = 0; i < classes; i++) this.byKey.push(new Map());
  }
  /* the picture for a key at scale px (0: not tied to a scale). undefined: paint it (add). stale: it is at another
     scale, to be drawn scaled. */
  find(cls: number, key: string, px: number): Sprite | undefined {
    const s = this.byKey[cls].get(key);
    if (!s || s.px === px) return s;
    let best = s;
    for (let v = s.next; v; v = v.next) {
      if (v.px === px) return v;
      if (v.used > best.used) best = v;
    }
    return this.repaints > 0 ? undefined : best;
  }
  add(s: Sprite, frame: number) {
    this.all.push(s);
    this.count++;
    this.bytes += s.bytes;
    if (s.key !== null) {
      const m = this.byKey[s.cls], head = m.get(s.key);
      if (head) {
        /* another scale of a picture already kept: one of this frame's repaints; the scale drawn longest ago goes
           once there are more than VARIANTS (a picture not tied to a scale replaces the one it had) */
        if (s.px) this.repaints--;
        s.next = head;
        let n = 1, old: Sprite = head;
        for (let v: Sprite | null = head; v; v = v.next) {
          n++;
          if (v.used < old.used) old = v;
        }
        m.set(s.key, s);
        if (n > VARIANTS || !s.px) this.drop(old);
      } else m.set(s.key, s);
    }
    if (this.bytes > this.budget && frame >= this.retry) this.trim(frame);
  }
  /* a picture its keeper no longer wants, or one the store drops */
  drop(s: Sprite) {
    if (s.dead) return;
    s.dead = true;
    this.count--;
    this.bytes -= s.bytes;
    this.evictions++;
    if (s.key !== null) {
      const m = this.byKey[s.cls], head = m.get(s.key);
      if (head === s) {
        if (s.next) m.set(s.key, s.next);
        else m.delete(s.key);
      } else for (let v: Sprite | null | undefined = head; v; v = v.next) if (v.next === s) { v.next = s.next; break; }
    }
    s.next = null;
    if ('close' in s.img) s.img.close();
    /* (the list of all is tidied once the dropped outnumber the kept) */
    if (++this.gone > 64 && this.gone > this.count) this.tidy();
  }
  private tidy() {
    const live: Sprite[] = [];
    for (const s of this.all) if (!s.dead) live.push(s);
    this.all = live;
    this.gone = 0;
  }
  /* over the budget: the pictures drawn longest ago go, down to 7/8 of it; never one drawn this frame or the last */
  trim(frame: number) {
    this.tidy();
    const live = this.all;
    live.sort((a, b) => a.used - b.used);
    const goal = this.budget * 0.875;
    let i = 0;
    for (; i < live.length && this.bytes > goal; i++) {
      if (live[i].used >= frame - 1) break;
      this.drop(live[i]);
    }
    if (i) this.tidy();
    if (this.bytes > this.budget) {
      /* everything left is in use: look again in half a second's frames, not on every new picture */
      this.over++;
      this.retry = frame + 30;
    }
  }
  /* (tests) every picture dropped */
  clear() {
    const all = this.all;
    this.all = [];
    for (const s of all) this.drop(s);
    this.gone = 0;
  }
}
