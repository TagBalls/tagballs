/* Acked deltas on the page's side (shared/lossyLive.ts WIRE_ACKED; the room's half is server/wireAckedRoom.ts). On a
   link that loses and reorders packets the wire-2/4 chain (each frame on the one before) breaks at every lost frame
   until a key frame comes back a round trip later. Here every frame says which body it builds on (the frame header's
   base tick, as before) and the room only builds on bodies the page acknowledged, so the page keeps the bodies it
   expanded in the last ACKED_RING ticks and reads each frame on its own base: a lost frame costs only itself, a late
   one is still read (the page drops it as older than the newest, as ever), a copy reads the same. A base the page
   doesn't have (it started over) asks for a key frame, as SnapExpander does. `newest` is what the page acknowledges. */
import { ACKED_RING } from './lossyLive';
import { BIN_SNAP_D, SNAP_D_HEAD, SnapExpander, tick16 } from './wire';

export class AckedExpander extends SnapExpander {
  private ring = new Map<number, Uint8Array>();
  /* the newest tick expanded (low 16 bits), -1: none yet */
  newest = -1;
  /* frames read on a base other than the one before them (what the chain could not have read) */
  offChain = 0;
  override expand(buf: ArrayBuffer): ArrayBuffer | null {
    const u = new Uint8Array(buf);
    if (u.length < SNAP_D_HEAD || u[0] !== BIN_SNAP_D) return buf;
    if (!(u[1] & 1)) {
      const want = u[7] | (u[8] << 8);
      const base = this.ring.get(want);
      if (!base) {
        this.bad++;
        this.need();
        return null;
      }
      if (this.prev !== base) this.offChain++;
      this.prev = base;
    }
    const out = this.apply(u);
    if (!out) return null;
    if (u[1] & 1) this.needKey = false;
    const body = this.prev!;
    const t = tick16(body);
    this.ring.set(t, body);
    if (this.newest < 0 || ((t - this.newest) << 16) >> 16 > 0) this.newest = t;
    /* (the oldest go: anything more than the ring behind the newest) */
    if (this.ring.size > ACKED_RING) for (const k of this.ring.keys()) if ((((this.newest - k) << 16) >> 16) >= ACKED_RING) this.ring.delete(k);
    return out;
  }
  override next(): ArrayBuffer | null {
    return null;
  }
}
