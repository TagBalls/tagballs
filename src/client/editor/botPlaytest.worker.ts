/* The bot playtest's worker: plays the game off the main thread so the editor never freezes (botPlaytestCore.ts).
   In:  { t: 'run', def, opts }
   Out: { t: 'progress', p } now and then, then { t: 'done', result } or { t: 'error', msg }.
   Cancel by terminating the worker. The game is the Rust room's (room_rs.wasm, its bots in the brain in the same
   instance), so this worker loads that one module and nothing else. */
/* (first: where the room's module is) */
import '../lib/roomRsBrowser';
import type { MapDef } from '../../shared/map';
import { runPlaytest, type PlaytestOptions } from './botPlaytestCore';
import { roomRsFailed, roomRsReady, roomRsRetry } from '../../server/rsRoomSource';

const ctx = self as unknown as { postMessage(m: unknown): void; onmessage: ((e: MessageEvent) => void) | null };

type Run = { t: 'run'; def: MapDef; opts?: PlaytestOptions };
/* (the Rust room's module first, since the game runs at once: a failed fetch tried once more; still not in, runPlaytest
   says the game couldn't load) */
const ready = () => roomRsReady().then((m) => (m || !roomRsFailed() || !roomRsRetry() ? m : roomRsReady()));
ctx.onmessage = (e: MessageEvent<Run>) => void ready().then(() => run(e.data), () => run(e.data));
const run = (data: Run) => {
  if (data?.t !== 'run') return;
  try {
    const result = runPlaytest(data.def, data.opts, (p) => ctx.postMessage({ t: 'progress', p }));
    ctx.postMessage({ t: 'done', result });
  } catch (err) {
    ctx.postMessage({ t: 'error', msg: (err as Error)?.message || 'The game could not run.' });
  }
};
