/* Maps kept on this device for offline play: practice vs bots, the Sandbox and
   the editor (someone else's map opens there as a credited copy). Kept in IndexedDB (`tagballs-offline`, store
   `maps`), one record per map with why it's here:
   - 'saved': Save offline on a map card or map page (anyone's published map you can open).
   - 'mine': Settings › Offline › Keep my maps offline (default on): your drafts and published maps.
   - 'fav': Keep favorites offline (default off).
   The map picture is drawn from the map itself (ui/MapPreview), so the record is the map's definition and its facts.
   Only maps the server already let you open get here (private and unlisted ones only if you had access), and
   syncOfflineMaps() asks again on every online visit: a map that's gone, or no longer yours to see, leaves this device.
   Built-in maps are in the game's own files and always work offline. Signing out forgets the account's maps. */
import { useSyncExternalStore } from 'react';
import type { MapDef } from '../../shared/map';
import { isOnline } from './net';

type OfflineWhy = 'saved' | 'mine' | 'fav';
interface OfflineMap {
  /* the map's id: 'u-…' published, 'd-…' your draft */
  id: string;
  def: MapDef;
  name: string;
  author: string;
  why: OfflineWhy[];
  /* the account it was kept for ('mine' and 'fav'), and whether it's that account's own map */
  account: number | null;
  mine: boolean;
  /* when it was saved here, and its size as stored (bytes of JSON) */
  saved: number;
  bytes: number;
  /* the draft's or map's `updated` when it was last fetched, if the server said */
  updated?: number;
}

const DB_NAME = 'tagballs-offline';
const STORE = 'maps';
const PREFS = 'tb:offline-prefs';

interface OfflinePrefs { mine: boolean; favs: boolean }
let prefs: OfflinePrefs = readPrefs();
function readPrefs(): OfflinePrefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? '{}');
    return { mine: p.mine !== false, favs: p.favs === true };
  } catch {
    return { mine: true, favs: false };
  }
}

let maps: OfflineMap[] = [];
let loaded: Promise<OfflineMap[]> | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());

function open(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    if (typeof indexedDB === 'undefined') return no(new Error('No IndexedDB'));
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((ok, no) => {
      const t = db.transaction(STORE, mode);
      const req = run(t.objectStore(STORE));
      t.oncomplete = () => ok(req ? req.result : undefined);
      t.onerror = () => no(t.error);
      t.onabort = () => no(t.error);
    });
  } finally {
    db.close();
  }
}

/* every kept map (read once per page, then kept in memory) */
function loadOfflineMaps(): Promise<OfflineMap[]> {
  return (loaded ??= tx<OfflineMap[]>('readonly', (s) => s.getAll() as IDBRequest<OfflineMap[]>)
    .then((l) => {
      maps = (l ?? []).filter((m) => m && m.def && Array.isArray(m.def.tiles)).sort((a, b) => b.saved - a.saved);
      emit();
      return maps;
    })
    .catch(() => maps));
}
export const offlineMap = (id: string) => maps.find((m) => m.id === id) ?? null;
export async function offlineMapDef(id: string): Promise<OfflineMap | null> {
  await loadOfflineMaps();
  return offlineMap(id);
}

async function put(m: OfflineMap) {
  await tx('readwrite', (s) => s.put(m));
  maps = [m, ...maps.filter((x) => x.id !== m.id)];
  emit();
}
async function del(id: string) {
  await tx('readwrite', (s) => s.delete(id));
  maps = maps.filter((x) => x.id !== id);
  emit();
}

/* Keeps a map on this device for one more reason (or updates it). */
export async function keepMapOffline(def: MapDef, o: { why: OfflineWhy; account?: number | null; mine?: boolean; updated?: number; id?: string }) {
  await loadOfflineMaps();
  const id = o.id ?? def.id;
  const was = offlineMap(id);
  const json = JSON.stringify(def);
  await put({
    id,
    def,
    name: def.name || 'Untitled',
    author: def.author || '',
    why: [...new Set([...(was?.why ?? []), o.why])],
    account: o.account ?? was?.account ?? null,
    mine: o.mine ?? was?.mine ?? false,
    saved: was && JSON.stringify(was.def) === json ? was.saved : Date.now(),
    bytes: json.length,
    updated: o.updated ?? was?.updated,
  });
}
/* Drops one reason; the map leaves when none is left. No reason: it leaves now (Remove in Settings). */
export async function dropMapOffline(id: string, why?: OfflineWhy) {
  await loadOfflineMaps();
  const was = offlineMap(id);
  if (!was) return;
  const left = why ? was.why.filter((w) => w !== why) : [];
  if (left.length) await put({ ...was, why: left });
  else await del(id);
}
export async function clearOfflineMaps() {
  await tx('readwrite', (s) => s.clear()).catch(() => {});
  maps = [];
  emit();
}
/* signed out: the account's own maps and favorites leave this device (public maps saved by hand stay) */
export async function forgetAccountMaps() {
  await loadOfflineMaps();
  for (const m of [...maps]) {
    if (m.mine) await del(m.id);
    else if (m.why.includes('mine') || m.why.includes('fav')) await dropMapOffline(m.id, m.why.includes('saved') ? 'fav' : undefined);
  }
}

export function setOfflinePrefs(p: Partial<OfflinePrefs>) {
  prefs = { ...prefs, ...p };
  try {
    localStorage.setItem(PREFS, JSON.stringify(prefs));
  } catch {}
  emit();
}

/* what this site keeps on the device, all told (maps, the game's files, replays), if the browser says */
export async function storageUsed(): Promise<{ maps: number; total: number | null; quota: number | null }> {
  await loadOfflineMaps();
  const est = await navigator.storage?.estimate?.().catch(() => null);
  return { maps: maps.reduce((n, m) => n + m.bytes, 0), total: est?.usage ?? null, quota: est?.quota ?? null };
}

const get = async (path: string): Promise<{ ok: boolean; status: number; data: any }> => {
  try {
    const r = await fetch(`/api${path}`, { credentials: 'same-origin', cache: 'no-store' });
    return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
  } catch {
    return { ok: false, status: 0, data: {} };
  }
};

let syncing: Promise<void> | null = null;
/* Brings the kept maps up to date with the server (online, once per visit and after Settings changes): your maps and
   favorites per the settings, and each hand-saved map asked for again, so removed or no-longer-visible maps leave. */
export function syncOfflineMaps(account: number | null | undefined): Promise<void> {
  if (!isOnline()) return Promise.resolve();
  return (syncing ??= run(account ?? null).finally(() => (syncing = null)));
}
async function run(account: number | null) {
  await loadOfflineMaps();
  /* hand-saved maps: still there, still yours to see? */
  for (const m of maps.filter((x) => x.why.includes('saved'))) {
    const r = await get(m.id.startsWith('d-') ? `/drafts/${m.id}` : `/maps/${encodeURIComponent(m.id)}`);
    if (r.status === 0) return;
    /* (410: deleted by its maker or staff, server/mapDelete.ts) */
    if (r.status === 404 || r.status === 410 || r.status === 403 || r.status === 401) await dropMapOffline(m.id, 'saved');
    else if (r.ok) {
      const def = (r.data.map ?? r.data.draft?.map) as MapDef | undefined;
      if (def && JSON.stringify(def) !== JSON.stringify(m.def)) await keepMapOffline(def, { why: 'saved', id: m.id });
    }
  }
  /* other accounts' kept maps (someone else signed in on this device) aren't this one's to keep fresh */
  const theirs = (why: OfflineWhy) => maps.filter((x) => x.why.includes(why) && (account === null || x.account === account));
  if (!account || !prefs.mine) for (const m of theirs('mine')) await dropMapOffline(m.id, 'mine');
  if (!account || !prefs.favs) for (const m of theirs('fav')) await dropMapOffline(m.id, 'fav');
  if (!account) return;
  if (prefs.mine) {
    const r = await get('/drafts');
    if (r.ok) {
      const rows = [...(r.data.drafts ?? []), ...(r.data.maps ?? [])] as { id: string; updated: number }[];
      const ids = new Set(rows.map((x) => x.id));
      for (const m of theirs('mine')) if (!ids.has(m.id)) await dropMapOffline(m.id, 'mine');
      for (const row of rows) {
        const was = offlineMap(row.id);
        if (was?.why.includes('mine') && was.updated === row.updated) continue;
        const one = await get(row.id.startsWith('d-') ? `/drafts/${row.id}` : `/maps/${encodeURIComponent(row.id)}`);
        if (one.status === 0) return;
        const def = (one.data.draft?.map ?? one.data.map) as MapDef | undefined;
        if (one.ok && def) await keepMapOffline(def, { why: 'mine', id: row.id, account, mine: true, updated: row.updated });
      }
    }
  }
  if (prefs.favs) {
    const r = await get('/favorites');
    if (r.ok) {
      const list = (r.data.maps ?? []) as (MapDef & { builtin?: boolean })[];
      const ids = new Set(list.map((x) => x.id));
      for (const m of theirs('fav')) if (!ids.has(m.id)) await dropMapOffline(m.id, 'fav');
      /* built-in maps are always offline */
      for (const def of list) if (!def.builtin) await keepMapOffline(stripEntry(def), { why: 'fav', account, mine: offlineMap(def.id)?.mine ?? false });
    }
  }
}
/* a map list entry is the map plus its rating and plays: keep the map */
function stripEntry(entry: MapDef): MapDef {
  const e = entry as MapDef & Record<string, unknown>;
  const { up: _u, down: _d, score: _s, myVote: _v, meh: _m, plays: _p, featured: _f, favs: _fv, myFav: _mf, builtin: _b, created: _c, updated: _up, quality: _q, visibility: _vis, trial: _t, ...def } = e;
  return def as MapDef;
}

/* a map as a file to keep on your computer and import in the editor later (File › Import accepts .tbmap) */
export function downloadTbmap(def: MapDef) {
  const slug = (def.name || 'map').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'map';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(def, null, 2) + '\n'], { type: 'application/json' }));
  a.download = `${slug}.tbmap`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function useOfflineMaps() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      void loadOfflineMaps();
      return () => void subs.delete(cb);
    },
    () => maps,
  );
}
export function useOfflinePrefs() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => prefs,
  );
}
