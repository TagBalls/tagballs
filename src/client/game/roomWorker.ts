/* The in-tab games' room worker (game/inTab.worker.ts), started early (shared/loadingLive.ts ROOM_WORKER_EARLY_LIVE):
 App.tsx asks for one as a page that runs its room in this tab opens (the Sandbox, the tutorial), so its 600 KB
 script downloads, compiles and loads the physics while the page's own code still loads, and the game's InTab
 (game/inTab.ts) takes it. Small on purpose: App.tsx loads it before the page. A spare nobody takes within a minute
 goes. Messages the worker sends before it's taken (only `ready`) are noted here and passed on. */
import { ROOM_WORKER_EARLY_LIVE } from '../../shared/loadingLive';
import { rustBotsWorkerName } from '../../shared/rustBotsLive';

/* whether in-tab games run their room in a worker here */
export function roomWorkers() {
  if (typeof Worker === 'undefined') return false;
  try {
    if ((globalThis as { __tbRoomInPage?: boolean }).__tbRoomInPage) return false;
    if (typeof localStorage !== 'undefined' && localStorage.getItem('tb:roomInPage') === '1') return false;
  } catch {
    /* storage blocked: workers */
  }
  return true;
}

export const spawnRoomWorker = () => new Worker(new URL('./inTab.worker.ts', import.meta.url), { type: 'module', name: rustBotsWorkerName('tagballs-room') });

interface SpareWorker {
  w: Worker;
  ready: boolean;
  failed: boolean;
}
let spare: SpareWorker | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
/* rooms running here now (InTab counts them), so a page with one running doesn't start another */
let live = 0;
export const roomOpened = () => void live++;
export const roomClosed = () => void (live = Math.max(0, live - 1));

export function warmRoomWorker() {
  if (!ROOM_WORKER_EARLY_LIVE || spare || live || !roomWorkers()) return;
  let w: Worker;
  try {
    w = spawnRoomWorker();
  } catch {
    return;
  }
  const s: SpareWorker = { w, ready: false, failed: false };
  w.onmessage = (e: MessageEvent<{ t?: string }>) => void (e.data?.t === 'ready' && (s.ready = true));
  w.onerror = (e) => {
    e.preventDefault();
    s.failed = true;
  };
  spare = s;
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (spare !== s) return;
    spare = null;
    w.terminate();
  }, 60_000);
}

/* the spare, for the game starting now (its handlers are the caller's from here on) */
export function takeRoomWorker(): SpareWorker | null {
  const s = spare;
  spare = null;
  clearTimeout(timer);
  if (s) s.w.onmessage = s.w.onerror = null;
  return s;
}
