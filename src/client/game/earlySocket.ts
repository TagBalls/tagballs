import { gameJoinUrl, waitsFirst, type JoinOpts } from './joinUrl';
import { EARLY_GOTO_LIVE } from '../../shared/loadingLive';
import { autoRejoinLoad, presses } from './tryAgain';

export interface EarlySocket {
  ws: WebSocket;
  url: string;
  /* what came before the client took it, in order */
  got: (string | ArrayBuffer)[];
  /* when it was made (Date.now), and whether it's open yet */
  at: number;
  open: boolean;
  /* refused at the door (worker.ts refuse: the reason, then closed): kept, so the game shows the reason instead of
     dialing again (#join-loop) */
  closed?: { code: number; reason: string };
  /* World's goto came on it (when, Date.now): its close is the hop ending, not a drop, and the goto is the game's to
     follow; `ended`, that close (the game is told it if it doesn't follow the goto) */
  gotoAt?: number;
  ended?: { code: number; reason: string };
  /* (JOIN_DIRECT) the goto is the found answer's, not World's hop: the server refusing it sends the game back through
     the hop at this address once (GameClient.gotoHost) */
  direct?: true;
}

/* how old a kept goto may be when the game takes it: a ticket is good for TICKET_MS (60 s, server/hostTicket.ts) from
   World's clock; 40 s leaves the dial and a clock apart by some seconds inside it */
const GOTO_FRESH_MS = 40_000;

/* when the game's drop screen loaded the page again to rejoin (ui/deployNotice.tsx GameDrop, sessionStorage: a list of
   Date.now); a load this soon after one is that rejoin */
export const REJOIN_KEY = 'tb:rejoins';
const REJOIN_LOAD_MS = 10_000;
/* (a player's press of Retry after it is a fresh attempt, as a refresh: it dials twice, game/tryAgain.ts) */
function rejoinLoad(): boolean {
  try {
    const list = JSON.parse(sessionStorage.getItem(REJOIN_KEY) ?? '[]') as unknown;
    return Array.isArray(list) && autoRejoinLoad(list.filter((t): t is number => typeof t === 'number'), presses(), Date.now(), REJOIN_LOAD_MS);
  } catch {
    return false;
  }
}
let early: EarlySocket | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

const drop = () => {
  clearTimeout(timer);
  const e = early;
  early = null;
  if (e) {
    e.ws.onopen = e.ws.onmessage = e.ws.onclose = null;
    e.ws.close();
  }
};

/* (`looked`: the page has looked already and joins, game/joinHold.ts) */
export function openEarlySocket(o: JoinOpts, looked = false) {
  /* (nor when the game looks for something to do while you wait first: it may not join at all) */
  if (early || typeof WebSocket === 'undefined' || (!looked && waitsFirst(o))) return;
  let e: EarlySocket;
  try {
    const url = gameJoinUrl(o);
    e = { ws: new WebSocket(url), url, got: [], at: Date.now(), open: false };
  } catch {
    return;
  }
  e.ws.binaryType = 'arraybuffer';
  e.ws.onopen = () => void (e.open = true);
  e.ws.onmessage = (m: MessageEvent<string | ArrayBuffer>) => {
    if (EARLY_GOTO_LIVE && e.gotoAt === undefined && typeof m.data === 'string' && m.data.startsWith('{"t":"goto"')) e.gotoAt = Date.now();
    e.got.push(m.data);
  };
  const rejoin = rejoinLoad();
  e.ws.onclose = (c: CloseEvent) => {
    if (early !== e) return;
    if (rejoin || e.got.some((m) => typeof m === 'string' && m.startsWith('{"t":"error"'))) e.closed = { code: c.code, reason: c.reason };
    else if (e.gotoAt !== undefined) e.ended = { code: c.code, reason: c.reason };
    else drop();
  };
  early = e;
  timer = setTimeout(drop, 20_000);
}

/* the early socket for this address (the caller sets its handlers), or null: none, another address, or closed */
export function takeEarlySocket(url: string): EarlySocket | null {
  const e = early;
  if (!e) return null;
  const goto = e.gotoAt !== undefined && Date.now() - e.gotoAt < GOTO_FRESH_MS;
  if (e.url !== url || (e.ws.readyState > 1 && !e.closed && !goto) || (e.gotoAt !== undefined && !goto)) {
    drop();
    return null;
  }
  clearTimeout(timer);
  early = null;
  e.ws.onopen = e.ws.onmessage = e.ws.onclose = null;
  return e;
}

/* the page left the game's address before the game took it */
export const dropEarlySocket = drop;
