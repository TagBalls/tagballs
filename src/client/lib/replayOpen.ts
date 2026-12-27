import { getSettings } from './settings';
import { navigate } from './router';

const replays = () => import('../game/replay');

/* checked before reading: the viewer refuses more than 24 MB unzipped (shared/replayFrame.ts RAW_MAX), and a zipped
   file is never larger than that by more than its header */
const OPEN_MAX_BYTES = 25 * 1024 * 1024;
const TOO_BIG_FILE = 'Replay files over 25 MB can’t be opened.';
const NOT_OPENED = 'That file couldn’t be opened.';
const OPEN_PATH = '/replays/open';

/* ---------- the drop hint ---------- */

let hintEl: HTMLDivElement | null = null;
let hintTimer = 0;
/* shown while a file is dragged over the page; it goes 300 ms after the last dragover (the browser sends one about
   every 50 ms while the pointer is still; leaving the window sends none) */
export function hint(on = true) {
  clearTimeout(hintTimer);
  if (!on) {
    hintEl?.remove();
    hintEl = null;
    return;
  }
  if (!hintEl) {
    hintEl = document.createElement('div');
    hintEl.dataset.testid = 'replay-drop-hint';
    hintEl.style.cssText = 'position:fixed;inset:0;z-index:10000;display:grid;place-items:center;padding:16px;background:rgba(6,9,18,.72);pointer-events:none';
    hintEl.innerHTML = '<div style="display:flex;align-items:center;gap:12px;padding:24px 36px;border:2px dashed rgba(255,255,255,.55);border-radius:20px;background:rgba(14,19,34,.9);color:#fff;font:700 22px var(--display)"><svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>Drop to watch</div>';
    document.body.append(hintEl);
  }
  hintTimer = window.setTimeout(() => hint(false), 300);
}

/* ---------- recent files ---------- */

export interface RecentFile {
  name: string;
  size: number;
  /* when it was last opened (ms) */
  at: number;
  /* its copy in this browser's replays */
  id: string;
  /* SHA-256 of its bytes (the first 32 hex digits), '' where the browser can't hash */
  hash: string;
  /* a handle was kept for it */
  disk?: boolean;
}
const KEY = 'tagballs-replay-recent';
const RECENT_MAX = 10;
const subs = new Set<() => void>();
export const onRecentChanged = (fn: () => void) => (subs.add(fn), () => void subs.delete(fn));
const isRecent = (r: unknown): r is RecentFile => {
  const o = r as RecentFile;
  return !!o && typeof o.name === 'string' && typeof o.size === 'number' && typeof o.at === 'number' && typeof o.id === 'string' && typeof o.hash === 'string';
};
export function recentFiles(): RecentFile[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter(isRecent).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
function keepRecent(list: RecentFile[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch { /* storage off: no list */ }
  subs.forEach((f) => f());
}
/* newest first; one row a file (by its bytes, else by its copy) */
function noteRecent(r: RecentFile, handle?: FileSystemHandle | null) {
  const same = (o: RecentFile) => (r.hash ? o.hash === r.hash : o.id === r.id);
  const old = recentFiles();
  const disk = !!handle || !!old.find(same)?.disk;
  keepRecent([{ ...r, disk }, ...old.filter((o) => !same(o))]);
  if (handle && r.hash) void handles('readwrite', (s) => s.put(handle, r.hash));
  /* (handles of rows that fell off the end) */
  const gone = old.filter((o) => !same(o)).slice(RECENT_MAX - 1).filter((o) => o.disk && o.hash);
  if (gone.length) void handles('readwrite', (s) => gone.forEach((o) => s.delete(o.hash)));
}
export function clearRecent() {
  try {
    localStorage.removeItem(KEY);
  } catch { /* nothing kept */ }
  void handles('readwrite', (s) => s.clear());
  subs.forEach((f) => f());
}

/* the handles' own small database (the replays' database is game/replay.ts's, at its version) */
function handles<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return new Promise<T | undefined>((res) => {
    try {
      const r = indexedDB.open('tagballs-replay-files', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('handles');
      r.onerror = () => res(undefined);
      r.onsuccess = () => {
        try {
          const d = r.result;
          const t = d.transaction('handles', mode);
          const q = fn(t.objectStore('handles'));
          t.oncomplete = () => {
            d.close();
            res(q ? q.result : undefined);
          };
          t.onerror = t.onabort = () => {
            d.close();
            res(undefined);
          };
        } catch {
          res(undefined);
        }
      };
    } catch {
      res(undefined);
    }
  });
}

async function digest(buf: ArrayBuffer) {
  try {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
    return [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return '';
  }
}

/* ---------- opening ---------- */

/* a file to the viewer: '' when it opened, else the reason it didn't */
export async function openReplayFile(f: File, handle?: FileSystemHandle | null): Promise<string> {
  if (f.size > OPEN_MAX_BYTES) return TOO_BIG_FILE;
  let R: typeof import('../game/replay') | null = null;
  try {
    R = await replays();
    const { getReplayMeta, importReplay } = R;
    const buf = await f.arrayBuffer();
    const hash = await digest(buf);
    const prev = hash ? recentFiles().find((r) => r.hash === hash) : undefined;
    let id = prev && (await getReplayMeta(prev.id).catch(() => undefined)) ? prev.id : '';
    if (!id) id = await importReplay(buf, getSettings().keepReplays ?? 25, f.name);
    noteRecent({ name: f.name, size: f.size, at: Date.now(), id, hash }, handle);
    navigate(`/replays/${id}`);
    return '';
  } catch (e) {
    return R && e instanceof R.ReplayError ? e.message : NOT_OPENED;
  }
}

/* a reason shown on /replays/open: a file dropped on another page that didn't open goes there with it */
let pending = '';
const errSubs = new Set<(m: string) => void>();
export const pendingOpenError = () => pending;
export const clearOpenError = () => void (pending = '');
export const onOpenError = (fn: (m: string) => void) => (errSubs.add(fn), () => void errSubs.delete(fn));

/* from lib/replayDrop.ts: dropped or pasted anywhere */
export async function dropped(f: File, handle?: Promise<FileSystemHandle | null | undefined>) {
  hint(false);
  const h = (await handle?.catch(() => null)) ?? null;
  /* (by its place in the drop: kept only when it is this file's) */
  const why = await openReplayFile(f, h && h.kind === 'file' && h.name === f.name ? h : null);
  if (!why) return;
  if (location.pathname === OPEN_PATH && errSubs.size) errSubs.forEach((fn) => fn(why));
  else {
    pending = why;
    navigate(OPEN_PATH);
  }
}

/* a row of Recent files: its copy here, else the file again from disk (its handle; the browser asks to allow it) */
export async function reopen(r: RecentFile): Promise<string> {
  if (await replays().then((m) => m.getReplayMeta(r.id)).catch(() => undefined)) {
    navigate(`/replays/${r.id}`);
    return '';
  }
  type Handle = FileSystemFileHandle & { queryPermission?: (o: object) => Promise<string>; requestPermission?: (o: object) => Promise<string> };
  const h = r.disk && r.hash ? await handles<Handle>('readonly', (s) => s.get(r.hash) as IDBRequest<Handle>) : undefined;
  if (!h) return 'This replay isn’t in this browser any more.';
  try {
    const o = { mode: 'read' };
    if ((await h.queryPermission?.(o)) !== 'granted' && (await h.requestPermission?.(o)) !== 'granted') return 'TagBalls wasn’t allowed to read that file.';
    return await openReplayFile(await h.getFile(), h);
  } catch {
    return 'That file was moved or deleted.';
  }
}

/* the installed app was opened with files (the manifest's file_handlers): the first one */
export function takeLaunch(run: (f: File, h: FileSystemFileHandle) => void) {
  const q = (window as unknown as { launchQueue?: { setConsumer(fn: (p: { files?: readonly FileSystemHandle[] }) => void): void } }).launchQueue;
  q?.setConsumer((p) => {
    const h = p.files?.find((x): x is FileSystemFileHandle => x.kind === 'file');
    if (h) void h.getFile().then((f) => run(f, h), () => {});
  });
  return !!q;
}
