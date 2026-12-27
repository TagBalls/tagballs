import { ROOM_STALE_MS } from './reportPace';

interface DirRoom {
  custom: boolean;
  at: number;
  queue: string;
  homeMode?: string | null;
}

const CUSTOM = 1, CLOUD = 2;

const short = (x: unknown) => typeof x === 'string' && x.length > 0 && x.length <= 40;
const numOrNone = (x: unknown) => x === undefined || (typeof x === 'number' && Number.isFinite(x));
export function summaryWhy(s: unknown): string | null {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return 'not an object';
  const o = s as Record<string, unknown>;
  if (!short(o.queue)) return 'queue';
  if (o.homeMode !== undefined && o.homeMode !== null && !short(o.homeMode)) return 'homeMode';
  if (o.custom !== undefined && typeof o.custom !== 'boolean') return 'custom';
  if (o.phase !== undefined && typeof o.phase !== 'string') return 'phase';
  for (const k of ['humans', 'bots', 'teamSize', 'v'] as const) if (!numOrNone(o[k])) return k;
  return null;
}

type DirHow = 'place' | 'report' | 'handover';
interface DirAsk {
  id: unknown;
  how: DirHow;
  isNew: boolean;
  size: number;
  owner: string | null;
  owned: number;
}
export class RoomDir<E extends DirRoom> extends Map<string, E> {
  private seqOf = new Map<string, number>();
  private nextSeq = 0;
  private flagsOf = new Map<string, number>();
  private customN = 0;
  private cloudN = 0;
  private bucketOf = new Map<string, string>();
  private buckets = new Map<string, { queue: string; home: string; ids: Set<string> }>();
  private dueOf = new Map<string, number>();
  private heapDue: number[] = [];
  private heapId: string[] = [];
  private openOf: (e: E) => boolean = () => false;
  private cloudOf: (e: E) => boolean = () => false;
  private ownerOf: (e: E) => string | null = () => null;
  private ownerKey = new Map<string, string>();
  private owned = new Map<string, Set<string>>();

  /* open: may this room take a Quick Play join, by what does not change in place (worker.ts); cloud: a room on the
     Backup path (counted against MAX_ROOMS) */
  /* (admit: why a room may not enter, or null (roomLife.ts admitWhy), asked for every new key and every change of an
     entry's server whatever wrote it; none given: everything enters, as a plain Map) */
  static make<E extends DirRoom>(o: { open: (e: E) => boolean; cloud: (e: E) => boolean; owner?: (e: E) => string | null; admit?: (a: DirAsk) => string | null }): RoomDir<E> {
    const d = new RoomDir<E>();
    d.openOf = o.open;
    d.cloudOf = o.cloud;
    if (o.owner) d.ownerOf = o.owner;
    if (o.admit) d.admit = o.admit;
    return d;
  }
  private admit: ((a: DirAsk) => string | null) | null = null;
  /* writes refused since the start (a placement's is never expected: it passed the ceiling first) */
  refused = 0;
  why(id: string, e: E, how: DirHow): string | null {
    if (!this.admit) return null;
    const isNew = !super.has(id);
    const key = this.ownerOf(e);
    const owner = key !== null && this.ownerKey.get(id) !== key ? key : null;
    if (!isNew && owner === null) return null;
    return this.admit({ id, how, isNew, size: this.size, owner, owned: owner === null ? 0 : this.ownedCount(owner) });
  }
  /* set, unless refused: the reason then, and nothing changed */
  put(id: string, e: E, how: DirHow): string | null {
    const why = this.why(id, e, how);
    if (why) return this.refused++, why;
    this.write(id, e);
    return null;
  }
  /* how many rooms the directory holds for this server, and which (a copy: the caller may delete) */
  ownedCount(key: string) {
    return this.owned.get(key)?.size ?? 0;
  }
  ownedIds(key: string): string[] {
    return [...(this.owned.get(key) ?? [])];
  }

  get customCount() {
    return this.customN;
  }
  get cloudCount() {
    return this.cloudN;
  }
  /* is this room counted in cloudCount (a room being placed again is not counted against itself) */
  cloudHas(id: string) {
    return ((this.flagsOf.get(id) ?? 0) & CLOUD) !== 0;
  }

  /* (a Map's set, as a placement: refused only for an id that is no short string or past the ceiling's slack) */
  override set(id: string, e: E): this {
    if (!this.seqOf) return super.set(id, e);
    this.put(id, e, 'place');
    return this;
  }
  private write(id: string, e: E) {
    if (!super.has(id)) this.seqOf.set(id, this.nextSeq++);
    this.unflag(id);
    super.set(id, e);
    const f = (e.custom ? CUSTOM : 0) | (this.cloudOf(e) ? CLOUD : 0);
    this.flagsOf.set(id, f);
    if (f & CUSTOM) this.customN++;
    if (f & CLOUD) this.cloudN++;
    this.own(id, this.ownerOf(e));
    /* (filed only with a line and home that are strings: anything else never takes a join, and a bucket's line and home
       are exactly its rooms', reportOne checks a report's types before it gets here) */
    const home = e.homeMode ?? e.queue;
    this.file(id, this.openOf(e) && typeof e.queue === 'string' && typeof home === 'string' ? `${e.queue}\n${home}` : null, e);
    this.due(id, e.at + ROOM_STALE_MS);
  }

  override delete(id: string): boolean {
    if (!super.has(id)) return false;
    this.unflag(id);
    this.flagsOf.delete(id);
    this.own(id, null);
    this.file(id, null);
    this.seqOf.delete(id);
    this.dueOf.delete(id);
    return super.delete(id);
  }

  override clear() {
    super.clear();
    for (const m of [this.seqOf, this.flagsOf, this.bucketOf, this.buckets, this.dueOf, this.ownerKey, this.owned]) m.clear();
    this.customN = this.cloudN = 0;
    this.heapDue = [];
    this.heapId = [];
  }

  /* the rooms that may take a join of a line (`want(queue, homeMode)`, shared/maps startsIn), in the Map's order; the
     caller still applies its whole filter */
  open(want: (queue: string, home: string) => boolean): E[] {
    const got: { s: number; e: E }[] = [];
    for (const [key, b] of this.buckets) {
      if (!b.ids.size) {
        this.buckets.delete(key);
        continue;
      }
      if (!want(b.queue, b.home)) continue;
      for (const id of b.ids) {
        const e = super.get(id);
        if (!e || !this.openOf(e)) {
          b.ids.delete(id);
          this.bucketOf.delete(id);
          continue;
        }
        got.push({ s: this.seqOf.get(id)!, e });
      }
    }
    got.sort((a, b) => a.s - b.s);
    return got.map((g) => g.e);
  }

  /* remove every room silent for over ROOM_STALE_MS at `now` (the old scan's rule), unless `hold` gives a later time to
     look again; `dropped` runs after each removal */
  /* (at most one look per heap entry a call: a room put back is due after `now`, so a correct pass never needs more, and a
     wrong time can't spin World: the next call goes on) */
  prune(now: number, dropped?: (id: string) => void, hold?: (id: string, e: E, now: number) => number) {
    for (let left = this.heapDue.length; left > 0 && this.heapDue.length && this.heapDue[0] < now; left--) {
      const due = this.heapDue[0], id = this.heapId[0];
      this.pop();
      if (this.dueOf.get(id) !== due) continue;
      const e = super.get(id);
      if (!e) continue;
      if (now - e.at > ROOM_STALE_MS) {
        const later = hold ? hold(id, e, now) : 0;
        if (later > now) {
          this.due(id, later);
          continue;
        }
        this.delete(id);
        dropped?.(id);
      } else this.due(id, e.at + ROOM_STALE_MS);
    }
    if (this.heapDue.length > 2 * this.size + 1024) this.rebuildHeap();
  }

  private unflag(id: string) {
    const f = this.flagsOf.get(id) ?? 0;
    if (f & CUSTOM) this.customN--;
    if (f & CLOUD) this.cloudN--;
  }

  private own(id: string, key: string | null) {
    const old = this.ownerKey.get(id);
    if (old === key) return;
    if (old !== undefined) {
      const set = this.owned.get(old);
      set?.delete(id);
      if (set && !set.size) this.owned.delete(old);
      this.ownerKey.delete(id);
    }
    if (key === null) return;
    let set = this.owned.get(key);
    if (!set) this.owned.set(key, (set = new Set()));
    set.add(id);
    this.ownerKey.set(id, key);
  }

  private file(id: string, key: string | null, e?: E) {
    const old = this.bucketOf.get(id);
    if (old === key) return;
    if (old !== undefined) {
      const ob = this.buckets.get(old);
      ob?.ids.delete(id);
      /* (an empty bucket goes: a line or home no room plays any more holds nothing) */
      if (ob && !ob.ids.size) this.buckets.delete(old);
    }
    if (key === null || !e) {
      this.bucketOf.delete(id);
      return;
    }
    let b = this.buckets.get(key);
    if (!b) this.buckets.set(key, (b = { queue: e.queue, home: e.homeMode ?? e.queue, ids: new Set() }));
    b.ids.add(id);
    this.bucketOf.set(id, key);
  }

  private due(id: string, at: number) {
    this.dueOf.set(id, at);
    /* (a time that is not a number never goes stale, as in the old scan, and stays out of the heap's order) */
    if (Number.isFinite(at)) this.push(at, id);
  }

  private push(at: number, id: string) {
    const d = this.heapDue, n = this.heapId;
    let i = d.length;
    d.push(at);
    n.push(id);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (d[p] <= at) break;
      d[i] = d[p];
      n[i] = n[p];
      i = p;
    }
    d[i] = at;
    n[i] = id;
  }

  private pop() {
    const d = this.heapDue, n = this.heapId;
    const lastD = d.pop()!, lastN = n.pop()!;
    if (!d.length) return;
    let i = 0;
    const len = d.length;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i, md = lastD;
      if (l < len && d[l] < md) (m = l), (md = d[l]);
      if (r < len && d[r] < md) m = r;
      if (m === i) break;
      d[i] = d[m];
      n[i] = n[m];
      i = m;
    }
    d[i] = lastD;
    n[i] = lastN;
  }

  private rebuildHeap() {
    this.heapDue = [];
    this.heapId = [];
    for (const [id, at] of this.dueOf) if (Number.isFinite(at)) this.push(at, id);
  }
}
