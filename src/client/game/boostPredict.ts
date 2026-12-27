/* Boost in prediction (shared/boost.ts): whether this game has it (the room's rule), every ball's meter from the
 snapshot's boost block, the pads as the server had them at that snapshot, and the pads taken in the replay (the same
 rule as the room, so a pad you roll over fills your meter at once and the replay agrees). client.ts calls it at the
 snapshot, after each input and after each tick's air step. */
import type { BodyLike as Body } from '../../shared/simData/bodyLike';
import { flying, type Air } from '../../shared/air';
import { boostOn, boostOf, boostPads, boostPadsOf, readBoostBlock, setBoost, SNAP_BOOST_MARK, type BoostPad } from '../../shared/boost';
import type { MapDef } from '../../shared/map';
import type { Rules } from '../../shared/rules';

type Ball = { body: Body; air: Air };

export class BoostPred {
  on = false;
  pads: BoostPad[] = [];
  /* the tick each pad is back (0 up), as prediction has it now */
  back: number[] = [];
  private marks: unknown = null;
  private synced = false;
  /* your own pickups, for a sound */
  onPad?: (big: boolean) => void;

  /* the game's rule and the map's pads */
  sync(def: MapDef | null, rules: Rules | undefined, gravity: boolean) {
    this.on = !!def && boostOn(rules, def, gravity);
    if (!this.synced || def?.marks !== this.marks) {
      this.synced = true;
      this.marks = def?.marks;
      this.pads = boostPadsOf(def);
      this.back = this.pads.map(() => 0);
    }
  }
  /* a snapshot: every ball's meter as the server had it, and the pads from the latest state */
  atSnap(tags: Map<number, Uint8Array> | undefined, balls: Map<number, Ball>, statePads: number[] | undefined) {
    if (!this.on) return;
    const m = readBoostBlock(tags?.get(SNAP_BOOST_MARK));
    for (const [id, b] of balls) {
      const u = m.get(id);
      if (u !== undefined) setBoost(b.body, u);
    }
    this.back = this.pads.map((_, i) => statePads?.[i] ?? 0);
  }
  /* after a tick's air step: pads taken (balls in id order, as the room takes them) */
  afterAir(balls: Map<number, Ball>, skip: (id: number) => boolean, tick: number, you: number, replay: boolean) {
    if (!this.on || !this.pads.length) return;
    const list = [...balls].filter(([id, b]) => !skip(id) && b.body.isActive()).sort((a, b) => a[0] - b[0]).map(([id, b]) => ({ id, body: b.body, grounded: !flying(b.air) }));
    for (const g of boostPads(this.pads, this.back, list, tick)) if (g.id === you && !replay) this.onPad?.(this.pads[g.i].big);
  }
  /* your meter now (units), for the HUD */
  meter(b: Ball | undefined) {
    return b ? boostOf(b.body).m : 0;
  }
}
