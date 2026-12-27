
const HANDOFF_MS = 200;
const HOLD_MS = 450;
const FLASH_MS = 160;
/* (a room event names the new holder: kept this long for the frame that sees the change) */
const HINT_MS = 1000;
/* (the popped holder's tagger, when no event says: the nearest live enemy within this many tiles) */
const NEAR = 1.6;

type Spot = { x: number; y: number };
interface HandoffIn {
  now: number;
  /* who holds it for the page now (0: nobody) */
  holder: number;
  /* where the held egg is drawn on a live ball, else undefined (popped or gone) */
  spot: (id: number) => Spot | undefined;
  /* the loose egg's drawn place, null when none is on the field */
  loose: Spot | null;
  low: boolean;
  teamOf: (id: number) => number;
  /* live balls, for the nearest-enemy guess */
  alive: () => Iterable<{ id: number; x: number; y: number }>;
}
export interface HandoffOut {
  /* draw the egg here instead (traveling, or held on a scorer through the goal); undefined: draw as usual */
  at?: Spot;
  /* the holder whose own egg is not drawn this frame (it is drawn at `at`) */
  hide: number;
  /* a loose egg is not drawn this frame */
  hideLoose: boolean;
  /* a flash ring on this ball, k 0 to 1 */
  flash?: { id: number; k: number };
}

const ease = (k: number) => 1 - (1 - k) ** 3;

export class EggHandoff {
  /* off: the old look (the controls in egg-ui-test and egg-ui-e2e) */
  off = false;
  private last = { holder: 0, at: null as Spot | null };
  /* (carried: a goal's egg held on a scorer who carried it in) */
  private fly: { from: Spot; to: number; t0: number; goal: boolean; at: Spot; carried?: boolean } | null = null;
  private flashOn: { id: number; t0: number; goal: boolean } | null = null;
  private hint: { id: number; t: number } | null = null;
  /* a new holder not drawn yet (a kickoff's kicker still respawning): their flash when their ball shows */
  private wait = 0;

  /* a room event: `id` has the egg now (a tackle, an interception, a catch) */
  took(id: number, now: number) {
    this.hint = { id, t: now };
  }
  clear() {
    this.last = { holder: 0, at: null };
    this.fly = this.flashOn = this.hint = null;
    this.wait = 0;
  }

  frame(i: HandoffIn): HandoffOut {
    const out: HandoffOut = { hide: 0, hideLoose: false };
    if (this.off) return out;
    const { now, holder } = i;
    const prev = this.last.holder;
    const hint = this.hint && now - this.hint.t < HINT_MS ? this.hint : null;
    if (holder !== prev) {
      this.fly = null;
      this.flashOn = null;
      this.wait = 0;
      if (holder) this.start(i, holder, false, hint);
      else if (!i.loose && prev) {
        const to = i.spot(prev) ? prev : this.tagger(i, prev, hint);
        /* (carried: no travel, it sits on the scorer from the first frame, every quality) */
        if (to === prev) { const s = i.spot(prev)!; this.fly = { from: s, to, t0: now - HANDOFF_MS, goal: true, at: s, carried: true }; }
        else if (to) this.start(i, to, true, hint && hint.id === to ? hint : null);
      }
    }
    else if (this.wait && holder === this.wait && i.spot(holder)) {
      this.wait = 0;
      this.flashOn = { id: holder, t0: now, goal: false };
    }
    if (this.fly?.carried && holder === 0 && !i.loose && !i.spot(this.fly.to)) {
      const was = this.fly.to;
      this.fly = null;
      const to = this.tagger(i, was, hint);
      if (to) this.start(i, to, true, hint && hint.id === to ? hint : null);
    }
    if (this.fly) {
      const f = this.fly;
      const k = (now - f.t0) / HANDOFF_MS;
      const tgt = i.spot(f.to);
      /* (the new holder lost again, or popped mid-way: stop; a goal's scorer keeps it through its hold) */
      if ((f.goal ? holder !== 0 || i.loose : holder !== f.to) || !tgt || k >= (f.goal ? 1 + HOLD_MS / HANDOFF_MS : 1)) this.fly = null;
      else {
        const e = ease(Math.min(1, k));
        f.at = { x: f.from.x + (tgt.x - f.from.x) * e, y: f.from.y + (tgt.y - f.from.y) * e };
        out.at = f.at;
        out.hide = f.to;
        out.hideLoose = true;
      }
    }
    if (this.flashOn) {
      const f = this.flashOn;
      const k = (now - f.t0) / FLASH_MS;
      const tgt = i.spot(f.id);
      if (k >= (f.goal ? 1 + HOLD_MS / FLASH_MS : 1) || !tgt || (f.goal ? holder !== 0 : holder !== f.id)) this.flashOn = null;
      else {
        out.flash = { id: f.id, k: Math.min(1, k) };
        /* (Low's snap into a goal: the egg sits on the scorer through the hold) */
        if (f.goal) {
          out.at = tgt;
          out.hide = f.id;
        }
      }
    }
    this.last = { holder, at: out.at ?? (holder ? i.spot(holder) ?? null : i.loose) };
    return out;
  }

  private start(i: HandoffIn, to: number, goal: boolean, hint: { id: number } | null) {
    const from = this.last.at;
    const tgt = i.spot(to);
    if (!tgt) {
      if (!goal) this.wait = to;
      return;
    }
    if (hint && hint.id === to) this.hint = null;
    if (!from || i.low) this.flashOn = { id: to, t0: i.now, goal };
    else this.fly = { from, to, t0: i.now, goal, at: from };
  }

  /* who popped `prev` and took the egg into a goal: the room's tackle event, else the nearest live enemy */
  private tagger(i: HandoffIn, prev: number, hint: { id: number } | null) {
    return hint && i.teamOf(hint.id) !== i.teamOf(prev) ? hint.id : this.nearestEnemy(i, prev);
  }

  private nearestEnemy(i: HandoffIn, prev: number) {
    const at = this.last.at;
    if (!at) return 0;
    const team = i.teamOf(prev);
    let best = 0, bd = NEAR;
    for (const b of i.alive()) {
      const t = i.teamOf(b.id);
      if (b.id === prev || !t || t === team) continue;
      const d = Math.hypot(b.x - at.x, b.y - at.y);
      if (d < bd) [best, bd] = [b.id, d];
    }
    return best;
  }
}
