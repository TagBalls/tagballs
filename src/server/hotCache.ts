/* World's memory cache for hot reads (the boards, the map list for guests, the stats half of a profile): answers
   kept for a few seconds to a minute, so a burst of the same read costs World one query instead of hundreds.

   - Off unless turned on (World and the local server turn it on: db.hot = new HotCache()). Tests build an Api over a
     fresh database and expect each read to see the write just before it, so they run without it.
   - Each entry has tags; a write that must show at once drops them (bump). Other writes are caught up by the TTL,
     so every TTL here is "how stale may this be".
   - Only answers that are the same for everyone, or for one account whatever the viewer (the profile's stats), are
     kept: never anything private to the viewer.
   - Bounded: past MAX entries the expired ones go, then everything. */

interface Entry {
  exp: number;
  v: unknown;
  tags: readonly string[];
  bytes: number;
}

const MAX = 2_000;
/* a byte budget as well as an entry count: a few big answers (the map list is ~100 KB each) must not grow World's
   memory without bound even if their keys ever vary. Past it the expired entries go, then the oldest, until under. */
const BYTES_MAX = 32 * 1024 * 1024;
/* a value's rough size: an answer carries its JSON in `body`; anything else counts as a small fixed cost */
const sizeOf = (v: unknown): number => (v && typeof (v as { body?: unknown }).body === 'string' ? (v as { body: string }).body.length + 64 : 256);

export class HotCache {
  private m = new Map<string, Entry>();
  /* tag -> keys holding it, so a bump touches only its own entries */
  private byTag = new Map<string, Set<string>>();
  private bytes = 0;
  hits = 0;
  misses = 0;
  /* make room for a new entry of `add` bytes: drop expired first, then the oldest (insertion order) */
  private room(add: number, now: number) {
    if (this.m.size < MAX && this.bytes + add <= BYTES_MAX) return;
    for (const [k, x] of this.m) if (x.exp <= now) this.drop(k);
    for (const k of this.m.keys()) {
      if (this.m.size < MAX && this.bytes + add <= BYTES_MAX) break;
      this.drop(k);
    }
  }

  /* the cached value for `key`, or make() kept for `ttl` ms */
  get<T>(key: string, ttl: number, make: () => T, tags: readonly string[] = [], now = Date.now()): T {
    const e = this.m.get(key);
    if (e && e.exp > now) {
      this.hits++;
      return e.v as T;
    }
    this.misses++;
    const v = make();
    const bytes = sizeOf(v);
    this.room(bytes, now);
    this.m.set(key, { exp: now + ttl, v, tags, bytes });
    this.bytes += bytes;
    for (const t of tags) {
      let ks = this.byTag.get(t);
      if (!ks) this.byTag.set(t, (ks = new Set()));
      ks.add(key);
    }
    return v;
  }

  /* a kept value, or undefined (for answers made asynchronously: put() after) */
  peek<T>(key: string, now = Date.now()): T | undefined {
    const e = this.m.get(key);
    if (e && e.exp > now) {
      this.hits++;
      return e.v as T;
    }
    return undefined;
  }

  put(key: string, v: unknown, ttl: number, tags: readonly string[] = [], now = Date.now()) {
    this.misses++;
    this.drop(key);
    const bytes = sizeOf(v);
    this.room(bytes, now);
    this.m.set(key, { exp: now + ttl, v, tags, bytes });
    this.bytes += bytes;
    for (const t of tags) {
      let ks = this.byTag.get(t);
      if (!ks) this.byTag.set(t, (ks = new Set()));
      ks.add(key);
    }
  }

  private drop(key: string) {
    const e = this.m.get(key);
    if (!e) return;
    this.m.delete(key);
    this.bytes -= e.bytes;
    for (const t of e.tags) {
      const ks = this.byTag.get(t);
      ks?.delete(key);
      if (ks && !ks.size) this.byTag.delete(t);
    }
  }

  /* drops every entry with this tag */
  bump(tag: string) {
    const ks = this.byTag.get(tag);
    if (!ks) return;
    for (const k of [...ks]) this.drop(k);
  }

  clear() {
    this.m.clear();
    this.byTag.clear();
    this.bytes = 0;
  }

  get size() {
    return this.m.size;
  }
  }

/* the tag for one account's cached reads (its profile's stats) */
export const userTag = (id: number) => `u:${id}`;
/* the tag for everything built from the published maps (the map list) */
export const MAPS_TAG = 'maps';
/* the published maps' own rows behind the map list (db.ts mapsListed): a vote or a favorite doesn't change them */
export const MAP_ROWS_TAG = 'map-rows';
/* the hot maps (maptests.ts: a map going hot, off, retired, vetoed or added) behind the kept rotation (api.ts) */
export const HOT_MAPS_TAG = 'hot-maps';
/* one account's favorites (lists.ts): its kept map search counts (mapSearch.ts countRows) */
export const favsTag = (id: number) => `favs:${id}`;
