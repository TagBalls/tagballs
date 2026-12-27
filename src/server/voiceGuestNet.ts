import { limit } from './limits';
import { networkOf } from '../shared/network';

const GID = /^[A-Za-z0-9_-]{8,40}$/;
/* at most this many guest ids kept; past it those not seen for KEEP_MS go first */
const CAP = limit('voiceGuestNet.CAP');
const KEEP_MS = limit('voiceGuestNet.KEEP_MS');

export class GuestNets {
  private m = new Map<string, { net: string; at: number }>();
  constructor(private now: () => number = Date.now, private cap = CAP) {}

  /* a join by this browser id from this address (worker.ts match) */
  joined(gid: string | null | undefined, ip: string | null | undefined) {
    const net = networkOf(ip);
    if (!gid || !GID.test(gid) || !net) return;
    const now = this.now();
    this.m.delete(gid);
    this.m.set(gid, { net, at: now });
    if (this.m.size > this.cap) {
      for (const [k, v] of this.m) if (now - v.at > KEEP_MS) this.m.delete(k);
      /* (still over: the oldest joins go; a Map keeps insertion order and a join moves its id to the end) */
      for (const k of this.m.keys()) {
        if (this.m.size <= this.cap) break;
        this.m.delete(k);
      }
    }
  }

  /* may this browser id have relay credentials from this address: its joins' network, or, with no join recorded, the
     first network that asks (then bound to it) */
  from(gid: string, ip: string | null | undefined): boolean {
    const net = networkOf(ip);
    if (!net) return false;
    const rec = this.m.get(gid);
    if (rec) return rec.net === net;
    this.joined(gid, ip);
    return true;
  }

  get size() {
    return this.m.size;
  }
}
