import { RP_JOIN_HOLD_MS, rpJoinHold, rustPredict } from '../../shared/rustSimLive';
import { EARLY_SOCKET_LIVE } from '../../shared/loadingLive';
import { roomRsFailed, roomRsModule, roomRsReady } from '../../server/rsRoomSource';
import { instanceReady } from '../../server/wasmInstance';
import { openEarlySocket } from './earlySocket';
import type { JoinOpts } from './joinUrl';

let asked = false;
let wait: Promise<void> | null = null;

/* (tests: what the page's first join did: why it did not wait, or how long it waited and whether the module came) */
const joinHoldSeen = { why: '', at: -1, ms: -1 };

const seen = (why: string, at = -1, ms = 0) => {
  Object.assign(joinHoldSeen, { why, at, ms });
  if (import.meta.env?.DEV && typeof window !== 'undefined') (window as unknown as { __joinHold?: typeof joinHoldSeen }).__joinHold = joinHoldSeen;
};

/* the join of `url` waits for this, or null: join now */
export function joinHold(url: string, o: JoinOpts): Promise<void> | null {
  if (wait) return wait;
  if (asked) return null;
  const q = new URL(url, location.href).searchParams;
  const no = !rpJoinHold.wanted() || !rustPredict.wanted() ? 'off' : q.has('spectate') ? 'spectate' : q.has('code') || q.has('room') ? 'not quick play' : '';
  /* (the page's first Quick Play join spends it: watching first while the joiner waits, say, does not) */
  if (!no) asked = true;
  const m = no ? null : roomRsModule();
  const now = no || (m && instanceReady(m) ? 'in' : roomRsFailed() ? 'failed' : '');
  if (now) {
    seen(now, Math.round(performance.now()));
    return null;
  }
  const at = performance.now();
  /* (Play.tsx comes here once it has looked, waitsFirst, and joins) */
  if (EARLY_SOCKET_LIVE) openEarlySocket(o, true);
  let cap: ReturnType<typeof setTimeout> | undefined;
  wait = Promise.race([roomRsReady(), new Promise<null>((r) => (cap = setTimeout(() => r(null), RP_JOIN_HOLD_MS)))]).then(() => {
    clearTimeout(cap);
    const mm = roomRsModule();
    seen(mm && instanceReady(mm) ? 'waited' : roomRsFailed() ? 'failed while held' : 'cap', Math.round(at), Math.round(performance.now() - at));
    wait = null;
  });
  return wait;
}
