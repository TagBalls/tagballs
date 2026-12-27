/* Where a browser context finds the Rust modules: the Rust bot brain (brain_rs.wasm, server/brainRsSource.ts), fetched
   only when a local game with bots starts and shared/rustBotsLive.ts is on, and the Rust room (room_rs.wasm,
   server/rsRoomSource.ts). (The TypeScript bots' kernels, bot_rs.wasm, went with the TypeScript bots at stage 10.)
   No engine file here or under it. */
import { setBrainRsSource } from '../../server/brainRsSource';
import { roomRsCompiling, setRoomRsSource, setRoomRsSpaceSource } from '../../server/rsRoomSource';
import { rustSimWanted } from '../../shared/rustSimLive';
import { devRoomRsUrl } from '../game/devRsTest';

const wasmFrom = (url: string, compiling?: () => void) => () => fetch(url).then((r) => {
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  /* (the answer is in: what follows is compiling, which a slow machine takes its time over, never a failure to load) */
  compiling?.();
  return r.headers.get('content-type')?.includes('application/wasm') ? WebAssembly.compileStreaming(r) : r.arrayBuffer();
});
/* (the brain's module is built by the deploy, not committed, scripts/brain-rs-wasm.mjs: a tree without it, a dev server
   say, answers this fetch with a 404 and the room's module serves the bots) */
const brainRs = wasmFrom(new URL('../../server/brain_rs.wasm', import.meta.url).href);
/* (the Rust room's module, room-wasm/ (server/rsRoomSource.ts), built by the deploy the same way and fetched only when
   a local game starts with shared/rustSimLive.ts on; then it serves that room's Rust bots too, a TypeScript room's
   included: one fetch, one compile) */
/* (development builds: a test's window.__TB_RS_TEST plays the module's test build instead, client/game/devRsTest.ts) */
const roomRsUrl = new URL('../../server/room_rs.wasm', import.meta.url).href;
const roomRsFetch = wasmFrom(devRoomRsUrl(roomRsUrl) ?? roomRsUrl, roomRsCompiling);
let roomRs: Promise<WebAssembly.Module> | null = null;
/* (a failed fetch is forgotten, so a retry fetches again: server/rsRoomSource.ts roomRsRetry) */
const roomRsOnce = () =>
  (roomRs ??= roomRsFetch()
    .then((m) => (m instanceof WebAssembly.Module ? m : WebAssembly.compile(m)))
    .catch((e) => {
      roomRs = null;
      throw e;
    }));
setRoomRsSource(roomRsOnce);
/* (handover-01: the Jump 3D build, fetched only for a room with jump3d on: rsRoomSource.ts roomRsWantSpace; a tree
   without it answers 404 and that room plays on the TypeScript side or follows the server) */
const roomRsSpaceUrl = new URL('../../server/room_rs_space.wasm', import.meta.url).href;
setRoomRsSpaceSource(wasmFrom(roomRsSpaceUrl, roomRsCompiling));
/* (with the switch on, brain_rs.wasm is fetched only when the room's module didn't load) */
setBrainRsSource(() => (rustSimWanted() ? roomRsOnce().catch(() => brainRs()) : brainRs()));
