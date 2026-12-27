/* Draft history on this device (editor/historyPanel.tsx shows it; behind DRAFT_LINKS_ON, shared/draftLinksLive.ts).
 Automatic snapshots of each map you edit, kept in IndexedDB, never sent anywhere:
   - the map as it was before your first change, then every 5 minutes while it changes (SNAP_EVERY_MS)
   - before big changes (a paste, a large clear, a resize or new layer: bigChange), a restore, and someone else
     joining your live session
 Thinned as they age (thinSnaps): all from the last 24 hours, then one an hour for a week, then one a day; at most
 SNAP_KEEP per map and SNAP_BYTES on the device (the oldest go first). Save points with a note are kept on the
 account when you're signed in (the draft's versions, server/mapShares.ts); a guest's stay here, beside the
 automatic ones (kind 'point', never thinned, SNAP_KEEP of them).
 The store is an interface so tests run it in memory (scripts/draft-history-test.ts). */
import type { MapDef } from '../../shared/map';
import { thumbRows } from '../../shared/mapFiles';

const SNAP_EVERY_MS = 5 * 60_000;
const SNAP_KEEP = 50;
const SNAP_BYTES = 40_000_000;
/* one snapshot at most (a draft's own cap, server/drafts.ts DRAFT_MAX) */
const SNAP_ONE_MAX = 1_900_000;
/* a change this many tiles or more is big: the map before it is kept first */
const BIG_CELLS = 300;
const PASTE_GAP_MS = 60_000;
/* big changes in a row (dragging a resize): one snapshot each 10 s */
const BIG_GAP_MS = 10_000;
const HOUR = 3_600_000, DAY = 24 * HOUR;

type SnapReason = 'timer' | 'big' | 'paste' | 'restore' | 'join' | 'point';
export interface SnapMeta { id: string; key: string; at: number; by: string; note: string; kind: 'auto' | 'point'; reason: SnapReason; name: string; size: number; thumb: string[] }

interface SnapStore {
  put(meta: SnapMeta, json: string): Promise<void>;
  /* one map's snapshots (no bodies), any order */
  list(key: string): Promise<SnapMeta[]>;
  all(): Promise<SnapMeta[]>;
  body(id: string): Promise<string | null>;
  del(ids: string[]): Promise<void>;
}

/* Which snapshots to keep, by id: save points (the newest SNAP_KEEP), and automatic ones thinned by age. */
function thinSnaps(list: SnapMeta[], now: number): Set<string> {
  const keep = new Set<string>();
  const newest = [...list].sort((a, b) => b.at - a.at);
  newest.filter((s) => s.kind === 'point').slice(0, SNAP_KEEP).forEach((s) => keep.add(s.id));
  const seen = new Set<string>();
  let autos = 0;
  for (const s of newest) {
    if (s.kind !== 'auto') continue;
    const age = now - s.at;
    const bucket = age < DAY ? s.id : age < 7 * DAY ? `h${Math.floor(s.at / HOUR)}` : `d${Math.floor(s.at / DAY)}`;
    if (seen.has(bucket)) continue;
    seen.add(bucket);
    if (++autos > SNAP_KEEP) break;
    keep.add(s.id);
  }
  return keep;
}

/* Whether going from a to b is a big change (the map before it is worth keeping on its own). */
function bigChange(a: MapDef, b: MapDef): boolean {
  if (a === b) return false;
  if (a.tiles.length !== b.tiles.length || (a.layers?.length ?? 0) !== (b.layers?.length ?? 0)) return true;
  let n = 0;
  const count = (ra: string[], rb: string[]) => {
    if (ra === rb) return false;
    if (ra.length !== rb.length) return true;
    for (let y = 0; y < ra.length; y++) {
      const x = ra[y], z = rb[y];
      if (x === z) continue;
      if (x.length !== z.length) return true;
      for (let i = 0; i < x.length; i++) if (x[i] !== z[i] && ++n >= BIG_CELLS) return true;
    }
    return false;
  };
  if (count(a.tiles, b.tiles)) return true;
  for (let l = 0; l < (a.layers?.length ?? 0); l++) if (count(a.layers![l].tiles, b.layers![l].tiles)) return true;
  return false;
}

const rid = () => Math.random().toString(36).slice(2, 8);

class DraftHistory {
  /* the newest snapshot's time and body per map, once read */
  private last = new Map<string, { at: number; json: string | null }>();
  private busy = new Map<string, Promise<unknown>>();
  private tried = new Map<string, { timer: number; big: number }>();
  constructor(private store: SnapStore, private now: () => number = Date.now) {}

  private async newest(key: string) {
    const had = this.last.get(key);
    if (had) return had;
    const list = (await this.store.list(key)).filter((s) => s.kind === 'auto').sort((a, b) => b.at - a.at);
    const v = { at: list[0]?.at ?? 0, json: list[0] ? await this.store.body(list[0].id) : null };
    this.last.set(key, v);
    return v;
  }

  /* Keep this map now. Automatic ones are skipped when nothing changed since the last one. One at a time per map. */
  snap(key: string, def: MapDef, o: { by: string; reason: SnapReason; note?: string }): Promise<SnapMeta | null> {
    const run = (this.busy.get(key) ?? Promise.resolve()).then(() => this.snapNow(key, def, o));
    this.busy.set(key, run.catch(() => null));
    return run;
  }
  private async snapNow(key: string, def: MapDef, o: { by: string; reason: SnapReason; note?: string }): Promise<SnapMeta | null> {
    const json = JSON.stringify(def);
    if (json.length > SNAP_ONE_MAX) return null;
    const kind = o.reason === 'point' ? 'point' : 'auto';
    const at = Math.max(this.now(), (this.last.get(key)?.at ?? 0) + 1);
    if (kind === 'auto') {
      const last = await this.newest(key);
      if (last.json === json) return null;
      /* pastes come in runs: one snapshot a minute is enough */
      if (o.reason === 'paste' && this.now() - last.at < PASTE_GAP_MS) return null;
      this.last.set(key, { at, json });
    }
    const meta: SnapMeta = { id: `${key}|${at}|${rid()}`, key, at, by: o.by.slice(0, 40), note: (o.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 80), kind, reason: o.reason, name: String(def.name ?? '').slice(0, 40), size: json.length, thumb: thumbRows(def.tiles, 40, 24) };
    await this.store.put(meta, json);
    await this.prune(key);
    return meta;
  }

  /* The map changed from prev to next (the editor, as you edit): prev is kept when it's the first change in a while
     (SNAP_EVERY_MS since the last snapshot) or a big one. */
  changed(key: string, prev: MapDef, next: MapDef, by: string): Promise<SnapMeta | null> | null {
    const now = this.now();
    const had = this.last.get(key);
    const big = bigChange(prev, next);
    /* (tried: when this map last asked, so a burst of changes asks once, even before the first snapshot lands) */
    const tried = this.tried.get(key) ?? { timer: 0, big: 0 };
    if (big ? now - tried.big < BIG_GAP_MS : now - tried.timer < SNAP_EVERY_MS || (had && now - had.at < SNAP_EVERY_MS)) return null;
    this.tried.set(key, big ? { ...tried, big: now } : { ...tried, timer: now });
    return this.snap(key, prev, { by, reason: big ? 'big' : 'timer' });
  }

  async list(key: string): Promise<SnapMeta[]> {
    return (await this.store.list(key)).sort((a, b) => b.at - a.at);
  }
  async load(id: string): Promise<MapDef | null> {
    const j = await this.store.body(id);
    return j ? (JSON.parse(j) as MapDef) : null;
  }
  async remove(id: string) {
    await this.store.del([id]);
    for (const [k, v] of this.last) if (id.startsWith(`${k}|`)) this.last.set(k, { at: v.at, json: null });
  }

  /* thin this map's, then the oldest automatic ones anywhere while the device holds too much */
  private async prune(key: string) {
    const mine = await this.store.list(key);
    const keep = thinSnaps(mine, this.now());
    const drop = mine.filter((s) => !keep.has(s.id)).map((s) => s.id);
    if (drop.length) await this.store.del(drop);
    const all = (await this.store.all()).sort((a, b) => a.at - b.at);
    let total = all.reduce((t, s) => t + s.size, 0);
    const over: string[] = [];
    for (const s of all) {
      if (total <= SNAP_BYTES) break;
      if (s.kind !== 'auto') continue;
      over.push(s.id);
      total -= s.size;
    }
    if (over.length) await this.store.del(over);
  }
}

/* in memory (tests, and when IndexedDB isn't there: private windows) */
function memoryStore(): SnapStore {
  const meta = new Map<string, SnapMeta>(), body = new Map<string, string>();
  return {
    put: async (m, j) => void (meta.set(m.id, m), body.set(m.id, j)),
    list: async (key) => [...meta.values()].filter((m) => m.key === key),
    all: async () => [...meta.values()],
    body: async (id) => body.get(id) ?? null,
    del: async (ids) => ids.forEach((id) => (meta.delete(id), body.delete(id))),
  };
}

/* IndexedDB: metas and bodies apart, so a list never reads the maps */
function idbStore(name = 'tb-draft-history'): SnapStore {
  let dbp: Promise<IDBDatabase> | null = null;
  const open = () =>
    (dbp ??= new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => {
        const m = r.result.createObjectStore('meta', { keyPath: 'id' });
        m.createIndex('key', 'key');
        r.result.createObjectStore('body');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
  const req = <T,>(q: IDBRequest<T>) => new Promise<T>((res, rej) => ((q.onsuccess = () => res(q.result)), (q.onerror = () => rej(q.error))));
  const done = (t: IDBTransaction) => new Promise<void>((res, rej) => ((t.oncomplete = () => res()), (t.onerror = () => rej(t.error)), (t.onabort = () => rej(t.error))));
  return {
    put: async (m, j) => {
      const t = (await open()).transaction(['meta', 'body'], 'readwrite');
      t.objectStore('meta').put(m);
      t.objectStore('body').put(j, m.id);
      await done(t);
    },
    list: async (key) => req((await open()).transaction('meta').objectStore('meta').index('key').getAll(key)) as Promise<SnapMeta[]>,
    all: async () => req((await open()).transaction('meta').objectStore('meta').getAll()) as Promise<SnapMeta[]>,
    body: async (id) => ((await req((await open()).transaction('body').objectStore('body').get(id))) as string | undefined) ?? null,
    del: async (ids) => {
      const t = (await open()).transaction(['meta', 'body'], 'readwrite');
      for (const id of ids) {
        t.objectStore('meta').delete(id);
        t.objectStore('body').delete(id);
      }
      await done(t);
    },
  };
}

/* the one this tab uses */
let shared: DraftHistory | null = null;
export function draftHistory(): DraftHistory {
  if (!shared) {
    let store: SnapStore;
    try {
      store = typeof indexedDB !== 'undefined' ? idbStore() : memoryStore();
    } catch {
      store = memoryStore();
    }
    shared = new DraftHistory(store);
  }
  return shared;
}
