/* Which transport a game starts on (shared/adaptiveLive.ts): one value, from one place. In order: the player's own
   choice (setForced: 'ws' or 'wt'; 'auto' or nothing leaves it to the rest), the account's default from the site
   (setAccountStart; nothing sets it yet), what this device remembers of its last game ('wt' after loss was seen, 'ws'
   after a clean game on WebTransport), else the WebSocket. Remembered per device, in this browser: the link is the
   device's, not the account's. A device whose session never opened (UDP blocked) is not asked to dial again for
   UDP_RETRY_MS unless the player forced WebTransport. */
import { CLEAN_LOSS, CLEAN_MIN_MS, KEEP_MS, LOSSY_MIN_MISSING, STRETCH_MS, UDP_RETRY_MS } from '../../shared/adaptiveLive';
import { CONN_DEFAULT } from '../../shared/connChoiceLive';
import { SeqLoss } from '../game/lossDetect';

export type NetPath = 'ws' | 'wt';
/* a stretch on WebTransport (game/lossDetect.ts SeqLoss): measured ms, snapshots that came, snapshots that never came */
export type Tally = { ms: number; got: number; miss: number };
/* p: where the next game starts; clean: the clean time since the last lossy stretch (games on WebTransport in a row);
   cur: the stretch in progress, so a tab closed mid-game still counts (judged at the next start); back: the verdict went
   from WebTransport to the WebSocket and no game has started on the WebSocket since (its notice, takeBack) */
type Mem = { p?: NetPath; at?: number; udp?: number; clean?: Tally; cur?: Tally; back?: 1 };
const KEY = 'tb:net-path';

let forced: NetPath | 'auto' = 'auto';
let accountStart: NetPath | undefined;
export const setForced = (v: NetPath | 'auto' | undefined) => void (forced = v ?? 'auto');
export const forcedPath = () => forced;
/* the Connection setting as the page applies it: WebTransport always is Plus only, checked here in the page; a stored
   'wt' without Plus (lapsed) reads as Automatic and works again on renewal */
export const forcedFor = (choice: 'auto' | NetPath | undefined, plus: boolean): NetPath | 'auto' =>
  choice === 'ws' ? 'ws' : choice === 'wt' && plus ? 'wt' : 'auto';

export const choiceFor = (choice: 'auto' | NetPath | undefined, plus: boolean): NetPath => {
  const c = choice === 'ws' || choice === 'wt' ? choice : CONN_DEFAULT;
  return c === 'wt' ? 'wt' : 'ws';
};
let chosen: NetPath = CONN_DEFAULT;
export const setChoice = (v: NetPath) => void (chosen = v);
export const chosenPath = () => chosen;

function read(): Mem {
  try {
    const m = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Mem;
    return m && typeof m === 'object' ? m : {};
  } catch {
    return {};
  }
}
function write(m: Mem) {
  try {
    localStorage.setItem(KEY, JSON.stringify(m));
  } catch {
    /* private mode or a full store: the next game starts on the WebSocket */
  }
}
const sum = (a: Tally | undefined, b: Tally): Tally => ({ ms: (a?.ms ?? 0) + b.ms, got: (a?.got ?? 0) + b.got, miss: (a?.miss ?? 0) + b.miss });
const over = (t: Tally) => t.miss > 0 && t.miss >= CLEAN_LOSS * (t.got + t.miss);
/* a stretch that showed loss: CLEAN_LOSS or more missing, and at least LOSSY_MIN_MISSING (one lone missing snapshot in a
   short game is not a lossy link) */
const lossy = (t: Tally) => t.miss >= LOSSY_MIN_MISSING && over(t);
const at = (m: Mem, p: NetPath, now: number): Mem => {
  const { back, ...r } = m;
  const n: Mem = m.p === p ? { ...r, p } : { ...r, p, at: now };
  return p === 'ws' && (m.p === 'wt' || back) ? { ...n, back: 1 } : n;
};
/* a stretch judged: lossy, the device stays on WebTransport and its clean time starts again; else its time adds to the
   clean time, and once that reaches CLEAN_MIN_MS with under CLEAN_LOSS missing the next game starts on the WebSocket */
function judge(m: Mem, t: Tally, now: number): Mem {
  const { cur: _cur, ...rest } = m;
  if (!t.got && !t.miss) return rest;
  if (lossy(t)) return { ...at(rest, 'wt', now), clean: undefined };
  const clean = sum(rest.clean, t);
  if (clean.ms < CLEAN_MIN_MS) return { ...rest, clean };
  return { ...at(rest, over(clean) ? 'wt' : 'ws', now), clean: undefined };
}
/* loss seen on the WebSocket ('wt'), or the player's own reset: the clean time starts again */
export function remember(p: NetPath, now = Date.now()) {
  const { cur: _cur, clean: _clean, ...m } = read();
  write(at(m, p, now));
}
/* a stretch on WebTransport ended (the game's end, leaving, STRETCH_MS measured) */
function endStretch(t: Tally, now = Date.now()) {
  write(judge(read(), t, now));
}
/* the stretch in progress (every KEEP_MS measured): kept on the device; where the next game would start if it ended now
   is written at once, so a closed tab never loses a verdict */
function keepStretch(t: Tally, now = Date.now()) {
  const m = read();
  const { p, at: when, back } = judge(m, t, now);
  write({ ...m, p, at: when, back, cur: t });
}
/* a stretch a closed tab left behind, judged as if its game had ended there */
function settle(now = Date.now()) {
  const m = read();
  if (m.cur) write(judge(m, m.cur, now));
}
/* a game began on the WebSocket: true once after the verdict came back from WebTransport (the first game back) */
export function takeBack(): boolean {
  const { back, ...m } = read();
  if (back) write(m);
  return !!back;
}

/* A game's snapshots on WebTransport (game/client.ts): counted in stretches; the stretch in progress is kept on the
   device every KEEP_MS measured, and a stay with no game end is cut every STRETCH_MS. */
export class WtMeter {
  private seq = new SeqLoss();
  private kept = 0;
  /* (the lab reads these: the last stretches judged, newest last) */
  log: (Tally & { why: string })[] = [];
  get rate() {
    return this.seq.rate;
  }
  get ms() {
    return this.seq.ms;
  }
  /* a session opened: this page's stretch from before a redial, or one a closed tab left behind, is judged first */
  begin(now = Date.now()) {
    if (this.seq.got) this.end('redial', now);
    else settle(now);
  }
  snap(tick: number, at: number, now = Date.now()) {
    this.seq.snap(tick, at);
    if (this.seq.ms >= STRETCH_MS) this.end('stretch', now);
    else if (this.seq.ms - this.kept >= KEEP_MS) {
      this.kept = this.seq.ms;
      keepStretch(this.seq.tally, now);
    }
  }
  /* the game's end, leaving, a redial, or STRETCH_MS measured */
  end(why: string, now = Date.now()) {
    const t = this.seq.tally;
    endStretch(t, now);
    if (t.got) this.log = [...this.log.slice(-9), { ...t, why }];
    this.seq.reset();
    this.kept = 0;
  }
}
/* a session that never opened, and one that did */
export function udpFailed(now = Date.now()) {
  write({ ...read(), udp: now });
}
export function udpWorked() {
  const { udp, ...m } = read();
  if (udp) write(m);
}
const udpBlocked = (now = Date.now()) => {
  const u = read().udp;
  return forced !== 'wt' && !!u && now - u < UDP_RETRY_MS;
};
export function startPath(now = Date.now()): NetPath {
  settle(now);
  if (forced !== 'auto') return forced;
  if (accountStart) return accountStart === 'wt' && udpBlocked(now) ? 'ws' : accountStart;
  return read().p === 'wt' && !udpBlocked(now) ? 'wt' : 'ws';
}
/* whether Auto may move a game up when its detector fires */
export const mayMoveUp = (now = Date.now()) => forced === 'auto' && !udpBlocked(now);

export type PathNote = 'moving' | 'moved' | 'failed' | 'blocked' | 'back' | 'movedWs' | 'couldnt';
export const PATH_NOTE: Record<PathNote, string> = {
  moving: 'Lagging. Switching to WebTransport.',
  moved: 'Switched to WebTransport.',
  failed: 'Couldn’t switch. Staying on WebSocket.',
  blocked: 'WebTransport blocked on this network. Staying on WebSocket.',
  back: 'No more lag. Switched back to WebSocket.',
  /* (the Connection choice, shared/connChoiceLive.ts: a move by hand done or not) */
  movedWs: 'Switched to WebSocket.',
  couldnt: 'Couldn’t switch.',
};
/* after an automatic move, the notice's one-tap way back (Play's toast) */
export const PATH_BACK_ACT = 'Switch back';
/* each notice stays at least this long before the next replaces it */
export const PATH_NOTE_MIN_MS = 1500;
let blockedSaid = false;
/* true the first time in this page load */
export function firstBlocked() {
  const first = !blockedSaid;
  blockedSaid = true;
  return first;
}
