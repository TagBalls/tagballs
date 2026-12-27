/* The worker that runs a hosted game's room (game/hostCore.ts). A hidden tab's timers fire about once a second, a
 dedicated worker's keep their pace, so the room's 60 Hz loop lives here; the page (game/hosted.ts HostedHost) is
 the UI, the host's own client and the desktop app's LAN bridge. Messages: see HostIn / HostOut in hosted.ts. */
/* (first: the page's Rust bots choice, before the room's code loads) */
import '../../shared/rustBotsWorker';
import { HostCore } from './hostCore';
/* (where the Rust room's module comes from: no Box2D here) */
import '../lib/wasmSources';
import type { ConnHandlers } from '../../server/hostTypes';
import type { HostIn, HostOut } from './hosted';
import { setRustBots } from '../../shared/rustBotsLive';

const ctx = self as unknown as { postMessage(m: HostOut, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<HostIn>) => void) | null };
const post = (m: HostOut, transfer?: Transferable[]) => ctx.postMessage(m, transfer ?? []);
/* binary goes as its own ArrayBuffer, handed over rather than copied twice */
const out = (data: string | Uint8Array): { data: string | ArrayBuffer; transfer?: Transferable[] } => {
  if (typeof data === 'string') return { data };
  const b = data.slice().buffer as ArrayBuffer;
  return { data: b, transfer: [b] };
};

let core: HostCore | null = null;
const selves = new Map<number, ConnHandlers>();

const handle = (m: HostIn) => {
  if (m.t === 'init') {
    setRustBots(m.rustBots);
    core = new HostCore(m.o, {
      onStatus: (s) => post({ t: 'status', s }),
      lanSend: (id, data) => {
        const o = out(data);
        post({ t: 'lan-send', id, data: o.data }, o.transfer);
      },
      lanKick: (id) => post({ t: 'lan-kick', id }),
    });
    return;
  }
  if (!core) return;
  if (m.t === 'start') core.start();
  else if (m.t === 'self-open') {
    const sid = m.sid;
    selves.set(
      sid,
      core.connectSelf({
        deliver: (data) => {
          const o = out(data);
          post({ t: 'self-msg', sid, data: o.data }, o.transfer);
        },
        drop: () => {
          selves.delete(sid);
          post({ t: 'self-drop', sid });
        },
      }),
    );
  } else if (m.t === 'self-msg') selves.get(m.sid)?.onMessage(m.data);
  else if (m.t === 'self-close') {
    selves.get(m.sid)?.onClose();
    selves.delete(m.sid);
  } else if (m.t === 'lan') void core.lanEvent(m.e);
  else if (m.t === 'lan-up') core.setLan(m.r);
  else if (m.t === 'pass') core.passTo(m.id);
  else if (m.t === 'stop') {
    core.stop(m.msg, m.pass);
    post({ t: 'stopped' });
  }
};

/* (the Rust room's module is fetched when the game is made, from the source client/lib/wasmSources.ts sets) */
ctx.onmessage = (e) => handle(e.data);
