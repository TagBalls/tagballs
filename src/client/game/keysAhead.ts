
export const BIN_KEYS_AHEAD = 0x26;
/* the farthest past the newest snapshot an apply tick is believed (the room tells at most 5 ticks past its next, and a
   snapshot is at most a round trip old; more is a bad frame) */
const KA_FAR = 64;

/* the keys as the page holds them (client.ts onSnapshot: movement bits and the extra keys from bit 7) */
const kaKeys = (k: number) => (k & 31) | (k & 0xff80);

type Entry = { tick: number; keys: number; at: number; used: boolean };

export class KeysAhead {
  private e = new Map<number, Entry[]>();
  /* the newest snapshot's tick (-1: none yet) */
  private snapTick = -1;
  /* (the read-out: relays that stepped a ball before their snapshot, each with how long before it they came) */
  private used: { at: number; lead: number }[] = [];
  /* every relay's lead in ms, used or not (the measurement; the newest 20,000) */
  private all: number[] = [];
  dropped = 0;
  taken = 0;

  /* a BIN_KEYS_AHEAD frame: the entries kept (known: is this ball in the room) */
  onFrame(b: Uint8Array, now: number, known: (id: number) => boolean): number {
    if (b.length < 4 || b[0] !== BIN_KEYS_AHEAD || this.snapTick < 0) return (this.dropped++, 0);
    const n = b[3];
    if (b.length < 4 + 4 * n) return (this.dropped++, 0);
    const lo = b[1] | (b[2] << 8);
    /* (the full tick: the nearest to the newest snapshot's with these low 16 bits) */
    const tick = this.snapTick + ((((lo - (this.snapTick & 0xffff)) & 0xffff) << 16) >> 16);
    if (tick <= this.snapTick || tick - this.snapTick > KA_FAR) return (this.dropped += n, 0);
    let kept = 0;
    for (let i = 0; i < n; i++) {
      const o = 4 + 4 * i, id = b[o], keys = kaKeys(b[o + 1] | (b[o + 2] << 8));
      const list = this.e.get(id) ?? [];
      const last = list[list.length - 1];
      if (!known(id) || (last && (tick <= last.tick || keys === last.keys))) {
        this.dropped++;
        continue;
      }
      list.push({ tick, keys, at: now, used: false });
      this.e.set(id, list);
      kept++;
    }
    this.taken += kept;
    return kept;
  }

  /* ball id's keys at server tick t from what came ahead: the newest entry at or before t, or undefined */
  at(id: number, t: number): number | undefined {
    const list = this.e.get(id);
    if (!list) return undefined;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].tick <= t) {
        list[i].used = true;
        return list[i].keys;
      }
    }
    return undefined;
  }

  /* a snapshot of tick s came: it is the truth up to s; entries it covers go, a used one counted with its lead */
  snap(s: number, now: number) {
    if (s <= this.snapTick) return;
    this.snapTick = s;
    for (const [id, list] of this.e) {
      let i = 0;
      while (i < list.length && list[i].tick <= s) {
        const lead = now - list[i].at;
        if (list[i].used) this.used.push({ at: now, lead });
        this.all.push(lead);
        i++;
      }
      if (i) list.splice(0, i);
      if (!list.length) this.e.delete(id);
    }
    while (this.used.length && this.used[0].at < now - 60_000) this.used.shift();
    if (this.all.length > 20_000) this.all.splice(0, this.all.length - 20_000);
  }

  /* a ball left: its entries go */
  gone(id: number) {
    this.e.delete(id);
  }

  /* the smoothing lab's two numbers over the last minute: relays used, and their mean lead in ms (0 with none) */
  stats(now: number): { usedMin: number; leadMs: number } {
    const u = this.used.filter((x) => x.at >= now - 60_000);
    return { usedMin: u.length, leadMs: u.length ? Math.round(u.reduce((s, x) => s + x.lead, 0) / u.length) : 0 };
  }
  /* every relay's lead, used or not (the measurement's mean and p95) */
  leads(): number[] {
    return this.all.slice();
  }
}
