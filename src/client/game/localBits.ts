/* The light half of game/local.ts: the in-page socket, delivery in batches and who you are in a game in this tab.
 Apart from LocalGame (game/local.ts) so a game page whose room runs in a worker (game/inTab.ts) doesn't load the
 server's room and bots with it. */
import { FFA_PALETTE, ffaFree, ffaIndex } from '../../shared/ffaColors';
import { getSettings } from '../lib/settings';
import type { ConnHandlers, UserLite } from '../../server/hostTypes';
import { api, type Me } from '../lib/api';
import type { ClientSocket } from './client';

const OPEN = 1, CLOSED = 3;

/* Copies a frame into its own ArrayBuffer, as a socket would: the sender may reuse its buffer. */
function own(data: Uint8Array | ArrayBuffer) {
  const u = data instanceof Uint8Array ? data : new Uint8Array(data);
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
}

/* Hands a batch of messages to a client in order, as a socket would. A busy tab (or worker) runs several room ticks
   back to back (host.ts catches up), and each tick's snapshot made the client replay its prediction from there, only
   for the next one to throw that away. A snapshot with a newer one behind it in the same batch is marked `stale`: the
   client keeps what it carries but replays only from the newest. A tick at a time (the usual case), nothing is marked
   and the client does what it always did. */
export function deliverBatch(q: (string | ArrayBuffer)[], sock: { readyState: number; onmessage: ((e: MessageEvent) => void) | null }) {
  let last = -1;
  for (let i = q.length - 1; i >= 0; i--) if (typeof q[i] !== 'string') { last = i; break; }
  for (let i = 0; i < q.length; i++) {
    if (sock.readyState !== OPEN) return;
    try {
      sock.onmessage?.({ data: q[i], stale: i < last && typeof q[i] !== 'string' } as MessageEvent & { stale: boolean });
    } catch (e) {
      /* (one message's error doesn't lose the rest; it's still reported) */
      queueMicrotask(() => { throw e; });
    }
  }
}

/* The browser end of the pair. Delivery is async (a microtask), like a socket, so nothing runs inside the sender. */
export class LocalSocket implements ClientSocket {
  readyState = 0;
  binaryType: BinaryType = 'arraybuffer';
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onopen: ((e: Event) => void) | null = null;
  /* the server's handlers, once the host has seated us; messages sent before that wait here */
  server: ConnHandlers | null = null;
  private early: (string | ArrayBuffer)[] = [];

  send(data: string | ArrayBuffer) {
    if (this.readyState !== OPEN) return;
    const msg = typeof data === 'string' ? data : own(data);
    queueMicrotask(() => {
      if (this.readyState !== OPEN) return;
      if (this.server) this.server.onMessage(msg);
      else this.early.push(msg);
    });
  }

  seated(h: ConnHandlers) {
    this.server = h;
    for (const m of this.early.splice(0)) h.onMessage(m);
  }

  /* the client hung up */
  close() {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    queueMicrotask(() => this.server?.onClose());
  }

  /* the server hung up */
  drop() {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    queueMicrotask(() => {
      this.server?.onClose();
      this.onclose?.({} as CloseEvent);
    });
  }

  /* what the room sent since the last delivery, handed over in one go (in order, as a socket would) */
  private inbox: (string | ArrayBuffer)[] = [];
  deliver(data: string | Uint8Array) {
    if (this.readyState !== OPEN) return;
    this.inbox.push(typeof data === 'string' ? data : own(data));
    if (this.inbox.length === 1) queueMicrotask(() => this.flush());
  }
  private flush() {
    const q = this.inbox;
    this.inbox = [];
    deliverBatch(q, this);
  }
}

/* You in a local game: your account's name, level and look when signed in, otherwise just "You". */
export function localUser(me: Me | null | undefined): UserLite {
  /* your color in games without teams (shared/ffaColors.ts): a free pick here; a Ball color once owned (localUserOwned) */
  const want = ffaIndex(getSettings().ffaColor);
  if (!me) return { id: 0, name: 'You', xp: 0, flair: null, ...(ffaFree(want) ? { ffaWant: want } : {}) };
  /* staff keep their in-game controls in practice (they act on this game only; nothing is logged) */
  const can = (me as Me & { staff?: { can?: string[] } }).staff?.can ?? [];
  return { id: me.id, name: me.name, display: me.displayName, xp: me.xp, flair: me.flair, cosmetics: me.cosmetics, plus: !!me.plus, admin: !!me.admin || undefined, mod: !!me.admin || can.includes('moderate') || undefined, ...(ffaFree(want) ? { ffaWant: want } : {}) };
}

export async function localUserOwned(user: () => UserLite): Promise<UserLite> {
  const u = user();
  if (u.id && !u.owned) u.owned = await api<{ owned?: string[] }>('/store').then((r) => r.owned ?? []).catch(() => []);
  /* a Ball color you own counts as your pick, as a server room's would */
  if (u.id && u.owned) {
    const ok = FFA_PALETTE.map((c, i) => (c.store && u.owned!.includes(`ballcolor.${c.key}`) ? i : -1)).filter((i) => i >= 0);
    const want = ffaIndex(getSettings().ffaColor);
    if (ok.length) u.ffaOk = ok;
    if (want >= 0 && (ffaFree(want) || ok.includes(want))) u.ffaWant = want;
  }
  return u;
}

