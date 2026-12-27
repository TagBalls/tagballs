/* Item pads in prediction (shared/items.ts): whether this game has them (the map's pads and the room's rule), every
 ball's item from the snapshot's item block, the pads as the server had them at that snapshot (GameState.itemPads),
 your own Item key's turn before your input (the same step as the room, so a dash, blink or hover shows at once and
 the replay agrees), and the pads taken in the replay (the same rule as the room). client.ts calls it at the snapshot,
 before your input and after each tick's air step. */
import type { BodyLike as Body } from '../../shared/simData/bodyLike';
import { flying, type Air } from '../../shared/simData/air';
import type { MapDef } from '../../shared/map';
import { clearItem, itemOf, itemPads, setItem } from '../../shared/simData/itemState';
import type { Rules } from '../../shared/rules';
import { itemPadsOf, itemsOn, padView, readItemBlock, SNAP_ITEM_MARK, type ItemPad } from '../../shared/simData/items';
export { type ItemPadDraw } from '../../shared/simData/items';

type Ball = { body: Body; air: Air };

export class ItemPred {
  on = false;
  pads: ItemPad[] = [];
  /* the tick each pad is back (0 up), as prediction has it now */
  back: number[] = [];
  /* every ball's item at the last snapshot (others' are drawn from here) */
  held = new Map<number, { k: number; n: number }>();
  private objs: unknown = null;
  private synced = false;
  /* your own pickups, for a sound */
  onPad?: (k: number) => void;
  /* pickups wait for the server (shared/serverEventsLive.ts): none taken in prediction, and your pickup's sound comes
     when a snapshot first shows the item (you: your ball) */
  serverOnly = false;
  you = 0;
  private mineWas = 0;

  /* the map's pads and the game's rule */
  sync(def: MapDef | null, rules: Rules | undefined) {
    if (!this.synced || def?.objects !== this.objs) {
      this.synced = true;
      this.objs = def?.objects;
      this.pads = itemPadsOf(def);
      this.back = this.pads.map(() => 0);
    }
    this.on = this.pads.length > 0 && itemsOn(rules);
  }
  /* a snapshot: every ball's item as the server had it, and the pads from the latest state */
  atSnap(tags: Map<number, Uint8Array> | undefined, balls: Map<number, Ball>, statePads: number[] | undefined) {
    this.held.clear();
    if (!this.on) return;
    const m = readItemBlock(tags?.get(SNAP_ITEM_MARK));
    for (const [id, b] of balls) {
      const s = m.get(id);
      if (s) setItem(b.body, s);
      else clearItem(b.body);
      if (s?.k) this.held.set(id, { k: s.k, n: s.n });
    }
    const k = this.held.get(this.you)?.k ?? 0;
    if (this.serverOnly && k && k !== this.mineWas) this.onPad?.(k);
    this.mineWas = k;
    this.back = this.pads.map((_, i) => statePads?.[i] ?? 0);
  }
  /* after a tick's air step: pads taken (balls in id order, as the room takes them) */
  afterAir(balls: Map<number, Ball>, skip: (id: number) => boolean, tick: number, you: number, replay: boolean) {
    if (!this.on || !this.pads.length || this.serverOnly) return;
    const list = [...balls].filter(([id, b]) => !skip(id) && b.body.isActive()).sort((a, b) => a[0] - b[0]).map(([id, b]) => ({ id, body: b.body, grounded: !flying(b.air) }));
    for (const g of itemPads(this.pads, this.back, list, tick)) if (g.id === you && !replay) this.onPad?.(this.pads[g.i].k);
  }
  /* your item now, for the HUD (null: none) */
  mine(b: Ball | undefined) {
    if (!this.on || !b || !b.body.isActive()) return null;
    const s = itemOf(b.body);
    return s.k ? { k: s.k, n: s.n, m: s.m, ready: s.cd === 0 } : null;
  }
  /* the pads to draw now: up, or coming back (render.ts) */
  view(tick: number) {
    if (!this.on) return undefined;
    return padView(this.pads, this.back, tick);
  }
}

