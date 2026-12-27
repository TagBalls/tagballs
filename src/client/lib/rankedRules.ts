import { RANKED, type RankedFamily, type RankedLobby, type RankedNeed, type RankedSizes, type RankedStatus, type RankedState, type RankedSummary } from '../../shared/ranked';
import { RANKED_GATE } from '../../shared/rankedGate';

export interface RkState {
  on: boolean;
  /* the last status from World; null before the first */
  rk: RankedStatus | null;
  /* when World last answered (ms), and when this stay in line began on the page */
  heard: number;
  /* a join, leave, ready or decline on its way */
  busy: boolean;
  /* the server's refusal, as sent (shown as is) */
  err: string;
  /* the check or offer already answered here (the card shows "Ready" while World counts) */
  answered: string;
  /* the ranked room already gone into */
  went: string;
  /* the last room played, for the result after it */
  played: string;
  /* dropped by the page's own 45 s rule */
  gone: boolean;
  /* World's last note (sent once) and when: shown for NOTE_MS */
  note: string;
  noteAt: number;
  /* why World last refused a join, with how far along (games so far): the button's explainer says it */
  need?: RankedNeed | null;
}
export const NOTE_MS = 8000;

export const rkStart = (on: boolean): RkState => ({ on, rk: null, heard: 0, busy: false, err: '', answered: '', went: '', played: '', gone: false, note: '', noteAt: 0 });

/* in the line in any way World counts: waiting, in a ready check, playing a ranked game, or offered a seat */
export const rkIn = (s: RkState) => s.on && !s.gone && !!s.rk && s.rk.s !== 'out';
/* the 3 s poll runs for ranked while in line (a casual game included) */
export const rkPolls = (s: RkState) => rkIn(s);

/* where the page is, for ?rk= */
export function rkWhere(o: { busy: boolean; phase: string | null }): RankedState {
  if (o.phase === 'ended') return 'end';
  return o.busy ? 'playing' : 'free';
}
/* the poll's extra params: the state and the measured pings ('' while off or out) */
/* (brk: the ranked pull's moment, idle time and Casual joiner room, shared/rankedBreak.ts breakParams; '' when off) */
export const rkParams = (s: RkState, where: RankedState, pings: string, brk = '') => (rkPolls(s) ? `&rk=${where}${pings ? `&rp=${encodeURIComponent(pings)}` : ''}${brk}` : '');

/* ---------- events ---------- */

/* World answered (a poll, a join, a press); null rk: that poll failed */
export function rkHeard(s: RkState, rk: RankedStatus | null | undefined, now: number): RkState {
  if (!s.on) return s;
  if (!rk) return rkTick(s, now);
  const next: RkState = { ...s, rk, heard: now, gone: false };
  /* a new check or offer: not answered yet */
  if ((rk.s === 'check' || rk.s === 'sub') && rk.id !== s.answered) next.answered = rk.s === 'check' && rk.me ? rk.id : '';
  /* (a lobby: World's word on who joined, always, so a refused Join or vote never shows as joined and then dodges) */
  else if (rk.s === 'check' && rk.lobby) next.answered = rk.me ? rk.id : '';
  if (rk.s === 'play') next.played = rk.room;
  if (rk.s === 'line' && rk.note) {
    next.note = rk.note;
    next.noteAt = now;
  }
  if (rk.s === 'out' || rk.s === 'line') next.answered = '';
  return next;
}
/* the clock moved: 45 s without World while in line is out (as World counts it) */
export function rkTick(s: RkState, now: number): RkState {
  if (!rkIn(s) || now - s.heard < RANKED.goneMs) return s;
  return { ...s, gone: true, answered: '' };
}
export const rkErr = (s: RkState, err: string): RkState => ({ ...s, busy: false, err });
export const rkPressed = (s: RkState, id: string): RkState => ({ ...s, answered: id });

/* ---------- what to do ---------- */

/* the ranked room to go into now: once per room, when World says play (a substitute's seat: once accepted) */
export function rkGoTo(s: RkState): string | null {
  if (!rkIn(s) || !s.rk || s.rk.s !== 'play' || s.went === s.rk.room) return null;
  return s.rk.room;
}
export const rkWent = (s: RkState, room: string): RkState => ({ ...s, went: room });
/* several tabs of one browser (lib/rankedLine.ts): the tab that answered the match (offer: the last check or offer World
   showed it) goes into the room. Another tab stays and shows Go back when the match was answered elsewhere, and
   always when the play came in another tab's answer (shared): a tab opened during a ranked game never joins it on its
   own. A tab's own answer with nothing answered anywhere (back in a held seat after a reload) goes, as before. */
export const rkGoesHere = (offer: string, here: ReadonlySet<string>, elsewhere: ReadonlySet<string>, shared = false) =>
  (!!offer && here.has(offer)) || (!shared && (!offer || !elsewhere.has(offer)));

/* what the dock draws */
export type RkView =
  | { k: 'none' }
  | { k: 'out'; lock: number; why: 'dodge' | 'left' | 'gone' | '' }
  /* (rest: seconds left of the break after a ranked game, 0 for none: World's ms left, counted from the answer's arrival) */
  | { k: 'line'; n: number; waited: number; wide: boolean; note: string; alone: boolean; rest: number }
  /* (waited: seconds from joining the line to this check, World's times; null for a back-to-back check or an older World) */
  /* (bots: bot seats a side, 0 for none or an older World; flag: the flag map's kind when World says) */
  /* (lobby: the pre-game lobby as World sends it; go: seconds to the game once everyone joined and voted, else null) */
  | { k: 'check'; id: string; left: number; side: number; map: string; ready: number; of: number; me: boolean; game: number; waited: number | null; kind?: RankedFamily; bots: number; flag?: 'ctf' | 'nf'; lobby?: RankedLobby; go?: number | null; carry?: number }
  | { k: 'sub'; id: string; left: number; side: number; room: string; answered: boolean; bot: boolean }
  /* (pull, wait: the ranked pull, shared/rankedBreak.ts, as World sends them) */
  | { k: 'play'; room: string; game: number; join: boolean; pull?: { sub?: true; look?: true }; wait?: { name: string; s: number; ot?: true }[] };

export function rkView(s: RkState, now: number): RkView {
  if (!s.on) return { k: 'none' };
  if (s.gone) return { k: 'out', lock: 0, why: 'gone' };
  const rk = s.rk;
  if (!rk) return { k: 'none' };
  /* (World's clock and the page's differ a little: the times shown are World's, counted from the answer's arrival) */
  const left = (ends: number) => Math.max(0, Math.ceil((ends - now) / 1000));
  switch (rk.s) {
    case 'out':
      return rk.lock && rk.lock > now ? { k: 'out', lock: rk.lock, why: rk.why ?? '' } : { k: 'none' };
    case 'line':
      return { k: 'line', n: rk.n, waited: Math.max(0, Math.floor((now - rk.at) / 1000)), wide: !!rk.wide, note: s.note && now - s.noteAt < NOTE_MS ? s.note : '', alone: !!rk.alone, rest: rk.rest ? Math.max(0, Math.ceil((rk.rest - (now - s.heard)) / 1000)) : 0 };
    case 'check':
      return { k: 'check', id: rk.id, left: left(rk.ends), side: rk.side, map: rk.map, ready: rk.ready, of: rk.of, me: rk.me || s.answered === rk.id, game: rk.game, waited: rk.game === 1 && typeof rk.at === 'number' ? Math.max(0, Math.floor(((rk.made ?? now) - rk.at) / 1000)) : null, ...(rk.kind ? { kind: rk.kind } : {}), bots: rk.bots ?? 0, ...(rk.flag ? { flag: rk.flag } : {}), ...(rk.lobby ? { lobby: rk.lobby, go: rk.lobby.go ? left(rk.lobby.go) : null } : {}), ...(rk.carry && left(rk.carry) > 0 ? { carry: left(rk.carry) } : {}) };
    case 'sub':
      return { k: 'sub', id: rk.id, left: left(rk.ends), side: rk.side, room: rk.room, answered: s.answered === rk.id, bot: !!rk.bot };
    case 'play':
      return { k: 'play', room: rk.room, game: rk.game, join: !!rk.join, ...(rk.pull ? { pull: rk.pull } : {}), ...(rk.wait?.length ? { wait: rk.wait } : {}) };
  }
}

/* The lobby chat lines this viewer sees (ui/rankedLobby.tsx), as a game's chat would show them: "In-game chat you see"
   (settings.chatShow) off, only your own lines; team, yours and your teammates'; and never a line from someone you
   block or ignore, from the moment you do (`hidden`: by account name, lib/ignore.ts), before World's own filter
   catches up at the next lobby. */
export function lobbyLinesShown(L: Pick<RankedLobby, 'chat' | 'you'>, show: 'all' | 'team' | 'off' | undefined, hidden: (user: string | undefined) => boolean): RankedLobby['chat'] {
  return L.chat.filter((l) => l.me || (show !== 'off' && (show !== 'team' || l.side === L.you) && !hidden(l.user)));
}
/* What Send feedback carries from an open lobby (lib/feedback.ts setFeedbackLobby), kept only in that report: the
   lobby's id and the last lines the sender saw, newest last, within one detail's 400 characters. Quick chat as its
   words (`quick`: id to text). */
export function lobbyFeedback(id: string, lines: RankedLobby['chat'], quick: (q: string) => string, max = 400): [string, string][] {
  const out: string[] = [];
  let n = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    const s = `${l.name || '?'}${l.side === 1 ? ' (red)' : ' (blue)'}: ${l.q ? quick(l.q) : l.text ?? ''}`;
    if (n + s.length + 1 > max) break;
    out.unshift(s);
    n += s.length + 1;
  }
  return [['Ranked lobby', id], ...(out.length ? [['Lobby chat seen', out.join('\n')] as [string, string]] : [])];
}

/* the ready card's key: the first of these the player's own keys leave free (never one the game uses) */
const READY_KEYS = ['KeyR', 'KeyN', 'KeyU', 'KeyL', 'F2'] as const;
export function readyKey(bound: Iterable<string>): string {
  const used = new Set(bound);
  return READY_KEYS.find((k) => !used.has(k)) ?? 'F2';
}
export const keyLabel = (code: string) => (code.startsWith('Key') ? code.slice(3) : code);

/* m:ss for the time waited, and the lock's time left */
export const clock = (secs: number) => `${Math.floor(secs / 60)}:${String(Math.max(0, secs % 60)).padStart(2, '0')}`;

/* ---------- the held seat (decision 8): the page closed in a ranked game, opened again within the hold ---------- */
/* the room holds a ranked player's seat this long, a bot driving it */
const HOLD_MS = 2 * 60_000;
interface RkHeld { room: string; until: number }
/* what to keep (localStorage, so a new tab sees it) while World says play: the room and the hold's end from now;
   null: nothing to keep (and anything kept goes) */
export function rkHeldKeep(s: RkState, now: number): RkHeld | null {
  return rkIn(s) && s.rk?.s === 'play' ? { room: s.rk.room, until: now + HOLD_MS } : null;
}
/* a page opening: a kept ranked room still inside its hold counts as in line until World answers (the next poll says
   play, and the page goes back into the room) */
export function rkHeldBack(h: unknown, now: number): RkHeld | null {
  const x = h as RkHeld | null;
  return x && typeof x.room === 'string' && /^[a-z0-9]{2,12}$/i.test(x.room) && typeof x.until === 'number' && x.until > now && x.until - now <= HOLD_MS ? x : null;
}
/* the room to go into: already on its page (a reload, or the link opened) is no move */
export const rkHere = (room: string, path: string) => path === `/g/${encodeURIComponent(room)}` || path === `/g/${room}`;

export type RkSummaryView = ({ k: 'seat' } | { k: 'form'; size: number; bots?: true } | { k: 'fill'; s: number } | { k: 'wait'; s: number } | { k: 'active' } | { k: 'need'; n: number } | { k: 'quiet' }) & { inLine?: number; more?: number; next?: number; of?: number };
export function rkNear(rs: Readonly<Record<string, RankedSummary>>, pings: Readonly<Record<string, number>> | null): string[] {
  const all = Object.keys(rs);
  const near = pings ? all.filter((r) => (pings[r] ?? Infinity) <= RANKED.pingMs) : [];
  return near.length ? near : all;
}
const viewOf = (x: RankedSummary, sizes: RankedSizes): RankedSummary => {
  const v = sizes === 'team' ? undefined : x[sizes];
  return v ? { ...x, ...v, fill: v.fill, of: v.of, ...(sizes === 'one' ? { seat: undefined } : {}) } : x;
};
export function rkSummary(rs: Readonly<Record<string, RankedSummary>> | null | undefined, near: readonly string[], sizes: RankedSizes = 'team'): RkSummaryView | null {
  if (!rs) return null;
  const xs = near.map((r) => rs[r]).filter((x): x is RankedSummary => !!x).map((x) => viewOf(x, sizes));
  if (!xs.length) return null;
  const best = xs.filter((x) => typeof x.n === 'number').sort((a, b) => (b.size ?? 0) - (a.size ?? 0) || b.n! - a.n! || (a.more ?? 0) - (b.more ?? 0))[0];
  const c = best ? { inLine: best.n!, ...(best.of ? { of: best.of } : best.next && best.more ? { more: best.more, next: best.next } : {}) } : {};
  if (xs.some((x) => x.seat)) return { k: 'seat', ...(best ? { inLine: best.n! } : {}) };
  if (best?.fill) return { k: 'fill', s: best.fill, inLine: best.n! };
  if (best?.size) return { k: 'form', size: best.size, ...(best.fill === 0 ? { bots: true as const } : {}), ...c };
  const act = xs.filter((x) => x.state === 'active');
  if (act.length) {
    const w = act.map((x) => x.wait).filter((x): x is number => typeof x === 'number');
    return w.length ? { k: 'wait', s: Math.min(...w), ...c } : { k: 'active', ...c };
  }
  const need = Math.min(...xs.map((x) => x.need));
  /* (a World that says what the next match needs: that line says it, so the lead is quiet) */
  return need >= 2 || best?.size !== undefined ? { k: 'quiet', ...c } : { k: 'need', n: need, ...c };
}

/* Why this player can't join yet, for the Ranked button (ui/rankedPanel.tsx): its press opens the explainer with this
   instead of asking World. Signed out; an account younger than the rule (its age from /api/me, no request); too few
   games (known only from World's last refusal, which says how many). null: nothing known against it (a press asks
   World), or the page is still loading who you are. */
export type RkBlock = { k: 'guest' } | { k: 'age'; n: number; of: number } | { k: 'games'; n: number; of: number };
const DAY = 864e5;
export function rkBlock(me: { created: number } | null | undefined, need: RankedNeed | null | undefined, now: number): RkBlock | null {
  if (me === undefined) return null;
  if (!me) return { k: 'guest' };
  const age = now - me.created;
  if (age < RANKED_GATE.minAccountMs) return { k: 'age', n: Math.floor(age / DAY), of: Math.round(RANKED_GATE.minAccountMs / DAY) };
  if (need?.k === 'games' && need.n < RANKED_GATE.minGames) return { k: 'games', n: need.n, of: RANKED_GATE.minGames };
  return null;
}
