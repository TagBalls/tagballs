/* The worker that runs a game in this tab (practice, the tutorial, the sandbox, the editor's Play here): the room and
 its bots (game/tabHost.ts), so the page's main thread only reads input, predicts and draws. Messages: TabIn / TabOut
 in tabHost.ts; the page side is game/inTab.ts. */
/* (first: the page's Rust bots choice, before the room's code loads) */
import '../../shared/rustBotsWorker';
import { TabHost, type TabIn, type TabOut } from './tabHost';
/* (where the Rust room's module comes from: no Box2D here) */
import '../lib/wasmSources';

const ctx = self as unknown as { postMessage(m: TabOut, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<TabIn>) => void) | null };
/* (bench, pred-spiral) a round trip held here: half before a player's message reaches the room, half before a batch
   leaves; the room's one-batch-at-a-time wait is answered here, as a socket's buffer would take the batch at once */
let half = 0;
const host: TabHost = new TabHost((m, transfer) => {
  if (half && m.t === 'msgs') {
    const sid = m.sid;
    setTimeout(() => ctx.postMessage(m, transfer ?? []), half);
    queueMicrotask(() => void host.onMessage({ t: 'ack', sid }));
  } else ctx.postMessage(m, transfer ?? []);
});
/* (the Rust room's module is fetched when the game is made, from the source client/lib/wasmSources.ts sets) */
ctx.onmessage = (e) => {
  const m = e.data as TabIn | { t: 'bench-lag'; half: number };
  if (m.t === 'bench-lag') half = m.half;
  else if (half && m.t === 'ack') return;
  else if (half && m.t === 'self-msg') setTimeout(() => void host.onMessage(m), half);
  else void host.onMessage(m);
};
ctx.postMessage({ t: 'ready' });
