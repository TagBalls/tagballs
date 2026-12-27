/* Where the Rust bot brain's WebAssembly module (brain_rs.wasm, built from brain-wasm/) comes from, and the one compile
   (switch shared/rustBotsLive.ts; the rooms' side is server/brainRsLocal.ts). Kept apart and small: the browser's
   loader (client/lib/wasmSources.ts) sets the source, and it is in every worker that runs bots.
   - The browser: fetched when a local room is made (brainRsLocal.ts rustBrainFor), never on page load.
   - Node (tests): read at once from brain_rs.wasm beside this file.
   Until it is in, and for good if it fails to load, the room's own TypeScript bots play. */
import { setPathRsBrainSource } from './pathRsSource';
import { warmInstances } from './wasmInstance';

let source: (() => Promise<WebAssembly.Module | BufferSource>) | null = null;
let mod: WebAssembly.Module | null = null;
let fetching: Promise<WebAssembly.Module | null> | null = null;
let failed = false;
let triedNode = false;

export function setBrainRsSource(src: () => Promise<WebAssembly.Module | BufferSource>) {
  source = src;
}

function loadNodeSync() {
  triedNode = true;
  const fs = (globalThis as { process?: { getBuiltinModule?: (n: string) => unknown } }).process?.getBuiltinModule?.('node:fs') as { readFileSync(p: URL): Uint8Array } | undefined;
  if (!fs) return;
  for (const p of ['./brain_rs.wasm', '../src/server/brain_rs.wasm']) {
    try {
      mod = new WebAssembly.Module(fs.readFileSync(new URL(p, (import.meta as { url: string }).url)) as Uint8Array<ArrayBuffer>);
      return;
    } catch { /* the next place */ }
  }
}

/* the compiled module, or null while it loads (the first call starts the fetch) or after it failed */
function brainRsModule(): WebAssembly.Module | null {
  if (mod || failed) return mod;
  if (!source && !triedNode) loadNodeSync();
  if (!mod && source && !fetching) {
    const src = source;
    fetching = Promise.resolve()
      .then(src)
      .then((m) => (m instanceof WebAssembly.Module ? m : WebAssembly.compile(m)))
      /* (a page's main thread: its instances made ahead, as Chrome makes none there at once over 8 MiB: wasmInstance.ts) */
      .then((m) => warmInstances(m).then(() => m))
      .then(
        (m) => (mod = m),
        (e) => {
          failed = true;
          console.warn('The Rust bots didn’t load: the bots think in TypeScript', e);
          return null;
        },
      );
  }
  return mod;
}

/* (it answers tb.pathTo too, pathTo.ts, where no Rust room's module was made) */
setPathRsBrainSource(brainRsModule);
