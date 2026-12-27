/* Where the Rust room's WebAssembly module (room_rs.wasm, built from room-wasm/: `node scripts/room-wasm.mjs wasm
   src/server/room_rs.wasm`) comes from, and the one compile (switch shared/rustSimLive.ts; the room is server/rsRoom.ts).
   Kept apart and small, as brainRsSource.ts: the browser's loader (client/lib/wasmSources.ts) sets the source.
   - The browser: fetched when a local room is made (rsRoom.ts rsRoomFor), never on page load.
   - Node (tests): read at once from room_rs.wasm beside this file.
   Until it is in, and for good if it fails to load, the TypeScript room plays.
   - Two builds (handover-01): the shipped one, and room_rs_space.wasm (cargo feature `space`: the Jump 3D engine,
     about 0.5 MB more brotli) fetched only for a room whose rules have jump3d on (roomRsWantSpace before the room or
     the predictor asks; every other visitor never fetches it). Each has its own slot: source, module, fetch, failure. */
import { warmInstances } from './wasmInstance';

/* where the load is: 'download' until the fetch has its answer, 'compile' while the module compiles and
   its spare instances are made, 'ready'; a failure keeps the step it threw in (a download problem, or a start problem).
   Each build's slot has its own; the readers below follow the build in use (cur). */
type RoomRsStage = 'idle' | 'download' | 'compile' | 'ready';
type Src = () => Promise<WebAssembly.Module | BufferSource>;
interface Slot {
  source: Src | null;
  mod: WebAssembly.Module | null;
  fetching: Promise<WebAssembly.Module | null> | null;
  failed: boolean;
  /* (loads that failed: a 3D room refuses after its retry failed too, roomRsGaveUp) */
  fails: number;
  triedNode: boolean;
  /* where the load is, see RoomRsStage */
  stage: RoomRsStage;
  failedAt: RoomRsStage;
  file: string;
}
const slot = (file: string): Slot => ({ source: null, mod: null, fetching: null, failed: false, fails: 0, triedNode: false, stage: 'idle', failedAt: 'idle', file });
const base = slot('room_rs.wasm');
const space = slot('room_rs_space.wasm');
let cur = base;
export const roomRsStage = () => cur.stage;
/* the step a load failed in: 'download' (the request) or 'start' (compile or making the instances); null: not failed */
export const roomRsFailKind = (): 'download' | 'start' | null => (!cur.failed ? null : cur.failedAt === 'download' || cur.failedAt === 'idle' ? 'download' : 'start');
/* a source says its download is done and the compile has begun (the page's loader, after the response is in) */
export const roomRsCompiling = () => {
  if (cur.stage === 'download') cur.stage = 'compile';
};

export function setRoomRsSource(src: Src) {
  base.source = src;
}
/* (handover-01) where the Jump 3D build comes from (client/lib/wasmSources.ts) */
export function setRoomRsSpaceSource(src: Src) {
  space.source = src;
}
/* (handover-01) which build roomRsModule and the rest give from here: the Jump 3D one for a room with jump3d on */
export function roomRsWantSpace(on: boolean) {
  cur = on ? space : base;
}
/* a game's rules ask for the Jump 3D build */
export const rulesWantSpace = (rules: unknown) => !!rules && typeof rules === 'object' && !!(rules as { jump3d?: unknown }).jump3d;

function loadNodeSync(s: Slot) {
  s.triedNode = true;
  const fs = (globalThis as { process?: { getBuiltinModule?: (n: string) => unknown } }).process?.getBuiltinModule?.('node:fs') as { readFileSync(p: URL): Uint8Array } | undefined;
  if (!fs) return;
  for (const p of [`./${s.file}`, `../src/server/${s.file}`]) {
    try {
      s.mod = new (WebAssembly.Module as unknown as new (b: Uint8Array) => WebAssembly.Module)(fs.readFileSync(new URL(p, (import.meta as { url: string }).url)));
      return;
    } catch { /* the next place */ }
  }
}

/* the compiled module, or null while it loads (the first call starts the fetch) or after it failed */
export function roomRsModule(): WebAssembly.Module | null {
  const s = cur;
  if (s.mod || s.failed) return s.mod;
  if (!s.source && !s.triedNode) loadNodeSync(s);
  if (!s.mod && s.source && !s.fetching) {
    const src = s.source;
    s.stage = 'download';
    s.fetching = Promise.resolve()
      .then(src)
      /* (the cast: the Workers' types have no compile; a Worker never fetches, dailyRs.ts gives it the module) */
      .then((m) => {
        s.stage = 'compile';
        return m instanceof WebAssembly.Module ? m : (WebAssembly as unknown as { compile(b: BufferSource): Promise<WebAssembly.Module> }).compile(m);
      })
      /* (a page's main thread: its instances made ahead, as Chrome makes none there at once over 8 MiB: wasmInstance.ts) */
      .then((m) => warmInstances(m).then(() => m))
      .then(
        (m) => {
          s.stage = 'ready';
          return (s.mod = m);
        },
        (e) => {
          s.failed = true;
          s.fails++;
          s.failedAt = s.stage;
          console.warn('The Rust room didn’t load: this game runs on the TypeScript room', e);
          return null;
        },
      );
  }
  return s.mod;
}

/* After a failed load, fetch it once more (a local game that waits for it, shared/rustLocalOnly.ts RUST_LOCAL_WAIT); true
   when a new fetch started */
export function roomRsRetry(): boolean {
  if (!cur.failed || !cur.source) return false;
  cur.failed = false;
  cur.stage = 'idle';
  cur.fetching = null;
  roomRsModule();
  return true;
}

/* (rapier-room) the module failed to load twice (its first fetch and the retry): a room that needs it (a 3D room) stops
   asking and refuses with its line, never following the server for good on a module that never comes */
export const roomRsGaveUp = () => cur.failed && cur.fails >= 2;
/* it won't come: it failed to load, or there is nothing to load it from (client.ts keeps no log for it then) */
export const roomRsFailed = () => cur.failed || (!cur.mod && !cur.source && cur.triedNode);

/* the module once loaded; null: it failed or there is no source */
export function roomRsReady(): Promise<WebAssembly.Module | null> {
  const m = roomRsModule();
  if (m || cur.failed || !cur.fetching) return Promise.resolve(m);
  return cur.fetching;
}
