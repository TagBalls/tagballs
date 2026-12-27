/* Editor drafts saved while offline. The editor puts each save here instead of
   sending it while there's no network (and while an earlier offline save of the same draft is still waiting); once
   back online syncDrafts() sends them in order, oldest first:
   - a draft from the account: a careful save (PUT { map, base }, server/drafts.ts). If the server's copy changed since
     `base` (another device or tab), the entry keeps the server's copy as `conflict` and waits for a choice: keep
     mine (save over it), keep theirs (drop these edits) or save as a copy (a new draft; the server's stays).
   - a map started offline (no draft id yet): a new draft (POST).
   Entries belong to the account that made them and only sync while it's signed in. Kept in localStorage (the editor's
   device copy lives there too); nothing here is ever sent anywhere but the account's own drafts. */
import { useSyncExternalStore } from 'react';
import type { MapDef } from '../../shared/map';
import { isOnline } from './net';

export interface QueuedDraft {
  /* the draft id, or `l-…` for a map started offline */
  key: string;
  account: number;
  draftId: string | null;
  /* the draft's `updated` (server time) when this device last had the server's copy; null: never had one */
  base: number | null;
  map: MapDef;
  /* when it was last edited here (this device's clock) */
  at: number;
  /* the server's copy changed meanwhile: waiting for keep mine / keep theirs / save as a copy */
  conflict?: { name: string; updated: number; map: MapDef };
}

/* what a sync or a choice did to an entry, for an editor that has it open */
interface DraftSynced {
  key: string;
  /* the draft the edits are in now (a new one for a map started offline, or for "save as a copy") */
  draftId: string;
  updated: number;
  /* keep theirs: the server's copy, to show instead of the edits */
  map?: MapDef;
}

const KEY = 'tb:offline-drafts';
let list: QueuedDraft[] = read();
let status: SyncStatus = { syncing: false, total: 0, done: 0, error: '' };
interface SyncStatus { syncing: boolean; total: number; done: number; error: string }
const subs = new Set<() => void>();
const syncedSubs = new Set<(e: DraftSynced) => void>();
const emit = () => subs.forEach((s) => s());

function read(): QueuedDraft[] {
  try {
    const l = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(l) ? l.filter((e) => e && typeof e.key === 'string' && typeof e.account === 'number' && e.map && Array.isArray(e.map.tiles)) : [];
  } catch {
    return [];
  }
}
/* false: storage is full or off (the edits are only in this tab) */
function write(next: QueuedDraft[]): boolean {
  try {
    if (next.length) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
    list = next;
    emit();
    return true;
  } catch {
    return false;
  }
}
if (typeof window !== 'undefined') {
  /* another tab queued or synced one */
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    list = read();
    emit();
  });
}

export const queuedDrafts = (account?: number) => (account === undefined ? list : list.filter((e) => e.account === account));
export const queuedDraft = (key: string | null | undefined) => (key ? list.find((e) => e.key === key || e.draftId === key) ?? null : null);

/* Saves a draft's edits on this device until they can be sent. Same key (or draft id): replaces the edits, keeping a
   waiting conflict. Returns the entry's key, or null if this device couldn't keep it. */
export function queueDraft(e: { key?: string | null; account: number; draftId: string | null; base: number | null; map: MapDef }): string | null {
  const was = queuedDraft(e.key ?? e.draftId);
  const key = was?.key ?? e.draftId ?? e.key ?? `l-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const entry: QueuedDraft = { key, account: e.account, draftId: was?.draftId ?? e.draftId, base: was ? was.base : e.base, map: e.map, at: Date.now(), conflict: was?.conflict };
  return write([...list.filter((x) => x.key !== key), entry]) ? key : null;
}

export function onDraftSynced(cb: (e: DraftSynced) => void) {
  syncedSubs.add(cb);
  return () => void syncedSubs.delete(cb);
}
const synced = (e: DraftSynced) => syncedSubs.forEach((s) => s(e));

/* one request; `net` true when there was no answer at all */
async function send(path: string, method: string, body: unknown): Promise<{ ok: boolean; status: number; data: any; net?: boolean }> {
  try {
    const r = await fetch(`/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin', cache: 'no-store' });
    return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
  } catch {
    return { ok: false, status: 0, data: {}, net: true };
  }
}
const newDraft = (map: MapDef) => send('/drafts', 'POST', { map });

/* sends one entry; 'net': stop (offline again), 'conflict': waits for a choice */
async function syncOne(e: QueuedDraft): Promise<'ok' | 'net' | 'conflict' | string> {
  if (e.draftId) {
    /* without a base nothing says the server's copy is the one these edits started from: a careful save from 0 always
       asks when the draft exists */
    const r = await send(`/drafts/${e.draftId}`, 'PUT', { map: e.map, base: e.base ?? 0 });
    if (r.net) return 'net';
    if (r.ok) {
      finish(e, { key: e.key, draftId: e.draftId, updated: r.data.draft?.updated ?? Date.now() });
      return 'ok';
    }
    if (r.status === 409 && r.data.conflict) {
      const c = r.data.conflict as { name: string; updated: number; map: MapDef };
      /* the server already has exactly these edits (sent before the connection dropped): nothing to choose */
      if (JSON.stringify(c.map.tiles) === JSON.stringify(e.map.tiles) && c.map.name === e.map.name) {
        finish(e, { key: e.key, draftId: e.draftId, updated: c.updated });
        return 'ok';
      }
      write(list.map((x) => (x.key === e.key ? { ...x, conflict: { name: c.name, updated: c.updated, map: c.map } } : x)));
      return 'conflict';
    }
    /* deleted elsewhere meanwhile: the edits become a new draft rather than vanish */
    if (r.status !== 404) return r.data.error ?? `Sync failed (${r.status}).`;
  }
  const r = await newDraft({ ...e.map, ...(e.draftId ? { id: 'new' } : {}) });
  if (r.net) return 'net';
  if (!r.ok) return r.data.error ?? `Sync failed (${r.status}).`;
  finish(e, { key: e.key, draftId: r.data.draft.id, updated: r.data.draft.updated ?? Date.now() });
  return 'ok';
}
/* the entry is in the account now; edits made here while it was sending stay queued (with the new id and base) */
function finish(sent: QueuedDraft, ev: DraftSynced) {
  const now = list.find((x) => x.key === sent.key);
  if (now && now.at > sent.at) write(list.map((x) => (x.key === sent.key ? { ...x, key: ev.draftId, draftId: ev.draftId, base: ev.updated, conflict: undefined } : x)));
  else write(list.filter((x) => x.key !== sent.key));
  synced(ev);
}

let running: Promise<void> | null = null;
/* Sends this account's waiting drafts (once at a time; a second call waits for the first). */
export function syncDrafts(account: number | null | undefined): Promise<void> {
  if (!account || !isOnline()) return Promise.resolve();
  if (running) return running;
  const todo = list.filter((e) => e.account === account && !e.conflict);
  if (!todo.length) return Promise.resolve();
  const run = (async () => {
    status = { syncing: true, total: todo.length, done: 0, error: '' };
    emit();
    for (const e of todo) {
      const cur = list.find((x) => x.key === e.key);
      if (!cur || cur.conflict) continue;
      const r = await syncOne(cur);
      if (r === 'net') break;
      if (r !== 'ok' && r !== 'conflict') {
        status = { ...status, error: r };
        break;
      }
      /* a conflict waits for its dialog: not counted as synced */
      if (r === 'ok') status = { ...status, done: status.done + 1 };
      emit();
    }
    status = { ...status, syncing: false };
    emit();
  })();
  running = run.finally(() => (running = null));
  return running;
}

/* The choice for a draft whose server copy changed while it was edited offline. Returns an error to show, or ''. */
export async function resolveConflict(key: string, choice: 'mine' | 'theirs' | 'copy'): Promise<string> {
  const e = list.find((x) => x.key === key);
  if (!e?.conflict || !e.draftId) return '';
  if (choice === 'theirs') {
    write(list.filter((x) => x.key !== key));
    synced({ key, draftId: e.draftId, updated: e.conflict.updated, map: e.conflict.map });
    return '';
  }
  if (choice === 'mine') {
    const r = await send(`/drafts/${e.draftId}`, 'PUT', { map: e.map });
    if (r.net) return 'You’re offline. Try again when you’re back online.';
    if (!r.ok) return r.data.error ?? `Could not save (${r.status}).`;
    finish({ ...e, conflict: undefined }, { key, draftId: e.draftId, updated: r.data.draft?.updated ?? Date.now() });
    return '';
  }
  const name = `${e.map.name || 'Untitled'} (offline copy)`.slice(0, 40);
  const r = await newDraft({ ...e.map, id: 'new', name });
  if (r.net) return 'You’re offline. Try again when you’re back online.';
  if (!r.ok) return r.data.error ?? `Could not save (${r.status}).`;
  finish({ ...e, conflict: undefined }, { key, draftId: r.data.draft.id, updated: r.data.draft.updated ?? Date.now() });
  return '';
}

export function useQueuedDrafts() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => list,
  );
}
export function useSyncStatus() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => status,
  );
}
