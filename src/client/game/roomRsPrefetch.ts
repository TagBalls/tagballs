/* The Rust room's module (room_rs.wasm, server/rsRoomSource.ts) fetched ahead on intent: the pointer over, or focus
   on, what starts a local game on it (the editor's Play here and Test, its bot playtest, the Fitting room), or the
   address changing to a page that runs one (the Sandbox, the tutorial: App.tsx). Only its bytes, into the browser's
   cache (immutable for a year, public/_headers): the room's worker then compiles them with compileStreaming
   (client/lib/wasmSources.ts) without waiting on the network, and after one game the browser keeps the compiled code
   with the bytes. Once per page, low priority; nothing when the fetch fails (the worker fetches as before). Where the
   page's predictor compiles it too, that compile starts here instead. */
import { rustPredict } from '../../shared/rustSimLive';
import { prefetchRoomRs as roomRsHere } from '../lib/physicsReady';

const URL_ = new URL('../../server/room_rs.wasm', import.meta.url).href;
let asked = false;

/* (every local game is on the Rust room: which one asked tells the bot playtest, worker only, from the rest) */
type RoomRsUse = 'plain' | 'editor' | 'playtest' | 'fitting' | 'sandbox' | 'tutorial';

export function prefetchRoomRs(use: RoomRsUse) {
  if (asked || typeof fetch === 'undefined') return;
  asked = true;
  /* A game played on this page compiles the module on this thread too (client.ts: the predictor, RUST_PREDICT): that
     fetch and compile start now, and the game takes them. Before, this fetch was one request and the game's own a
     second, from the cache, 0.1 to 0.3 s later. The bot playtest plays only in its worker: bytes, as below. */
  if (use !== 'playtest' && rustPredict.wanted()) return roomRsHere();
  /* (read to the end: a body left unread may not be kept) */
  void fetch(URL_, { priority: 'low' } as RequestInit)
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .catch(() => null);
}
