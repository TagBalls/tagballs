/* Where a browser context that runs only the Rust room finds its module (room_rs.wasm, server/rsRoomSource.ts): the
   editor's bot playtest's worker (editor/botPlaytest.worker.ts), which needs no bot brain module, so it sets only the
   room's source (lib/wasmSources.ts sets both). The same fetch and compile as there: compileStreaming when the
   server says application/wasm, a failed fetch forgotten so a retry fetches again (rsRoomSource.ts roomRsRetry). */
import { roomRsCompiling, setRoomRsSource } from '../../server/rsRoomSource';

const url = new URL('../../server/room_rs.wasm', import.meta.url).href;
let roomRs: Promise<WebAssembly.Module> | null = null;
setRoomRsSource(
  () =>
    (roomRs ??= fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`${url}: ${r.status}`);
        roomRsCompiling();
        return r.headers.get('content-type')?.includes('application/wasm') ? WebAssembly.compileStreaming(r) : r.arrayBuffer().then((b) => WebAssembly.compile(b));
      })
      .catch((e) => {
        roomRs = null;
        throw e;
      })),
);
