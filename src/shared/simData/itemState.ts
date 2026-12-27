/* What each ball holds, as the room and prediction read and set it (pred-out slice E), moved here unchanged from
   items.ts: the store, itemOf, setItem, clearItem and the pad pickups (itemPads). items.ts imports the store back
   (itemStep and the wire read it) and re-exports the rest, so prediction reads a ball's item and takes pads with no sim
   module behind it. It imports no sim code; scripts/sim-data-leaf-test.mjs checks it stays a leaf. A ball's body as
   these read it: a key, where it is, whether it is in play, and its floor (ballState.ts floorOfBody). */
import { ITEM, ITEM_UNLIMITED, type ItemPad, type ItemState } from './items';
import { floorOfBody } from './ballState';
import type { BallBodyLike } from './bodyLike';

type Body = BallBodyLike & { isActive(): boolean; getPosition(): { x: number; y: number } };
const states = new WeakMap<Body, ItemState>();
export function itemOf(body: Body): ItemState {
  let s = states.get(body);
  if (!s) states.set(body, (s = { k: 0, n: 0, m: 0, key: false, cd: 0 }));
  return s;
}
export function setItem(body: Body, v: Partial<ItemState>) {
  Object.assign(itemOf(body), v);
}
/* no item (a pop, a new game); keyHeld: whether the Item key is down now, so holding it isn't a fresh press */
export function clearItem(body: Body, keyHeld = false) {
  const s = itemOf(body);
  s.k = s.n = s.m = s.cd = 0;
  s.key = keyHeld;
}

/* Pads taken this tick (after the air step): each ball on the ground (`grounded`) on a pad's layer whose centre is
   within ITEM.reach takes it, unless it already holds that item with as many uses. back: the tick each pad is up again
   (0 up), changed in place. Balls in id order, so the room and prediction pick the same one. */
export function itemPads(pads: readonly ItemPad[], back: number[], balls: readonly { id: number; body: Body; grounded: boolean }[], tick: number): { i: number; id: number }[] {
  const out: { i: number; id: number }[] = [];
  if (!pads.length) return out;
  for (let i = 0; i < pads.length; i++) {
    if ((back[i] ?? 0) > tick) continue;
    const pd = pads[i];
    for (const b of balls) {
      if (!b.grounded || !b.body.isActive() || floorOfBody(b.body) !== pd.l) continue;
      const q = b.body.getPosition();
      if ((q.x - pd.x) ** 2 + (q.y - pd.y) ** 2 > ITEM.reach * ITEM.reach) continue;
      const s = itemOf(b.body);
      if (s.k === pd.k && (s.n === ITEM_UNLIMITED || s.n >= pd.n)) continue;
      s.k = pd.k;
      s.n = s.m = pd.n;
      if (pd.re > 0) back[i] = tick + pd.re;
      out.push({ i, id: b.id });
      break;
    }
  }
  return out;
}
