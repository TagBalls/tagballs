/* What the joiner page says and offers (pages/Joiner.tsx, shared/joinerPageLive.ts), from the lines' own stores: the
   Casual pool (lib/waitLine.ts, World's GET /api/wait answer) and the ranked line (lib/rankedLine.ts, its rk status on
   the same poll). Only what World sends: players found is World's `with` of `min` in its region `at` (the people who
   could play with you now, you included), never a count of our own; no count from World, no count line. Pure, so
   scripts/joiner-page-test.ts checks every state in Node. */
import type { WaitView } from '../../shared/waiting';
import type { RankedNeed } from '../../shared/ranked';
import { JOINER_PATH, joinerHref, type JoinerQ } from '../../shared/joinerPageLive';
import { waitClock } from './playCounts';
import { capLine } from './lookAlive';
import { gameByOf } from './joinerCard';
import { rkBlock, rkView, clock, type RkState } from './rankedRules';

export { JOINER_PATH, joinerHref, type JoinerQ };
export const joinerQ = (search: string): JoinerQ => (new URLSearchParams(search).get('q') === 'ranked' ? 'ranked' : 'casual');

/* queued: in line; found: a game or match made (Casual goes straight in; ranked's ready check is the corner's card);
   starting: on the way into it; failed: World said no or the line could not be reached (the reason, Retry);
   cancelled: out of line after being in it, not by this page's Cancel (another tab, the corner, a game with people);
   signedout and blocked: ranked's rules; ingame: already in a game this page would take you out of */
type JoinerState = 'joining' | 'queued' | 'found' | 'starting' | 'failed' | 'cancelled' | 'signedout' | 'blocked' | 'ingame';
export type JoinerPrimary = 'retry' | 'game' | 'signin' | 'casual' | 'bots';
export interface JoinerOut {
  state: JoinerState;
  head: string;
  /* World's numbers and words, one a line */
  lines: string[];
  /* the failure's reason, as World or the browser said it */
  err?: string;
  /* the time waited counts from here (ms, the page's clock against World's times, as the cards do) */
  since?: number;
  primary?: JoinerPrimary;
  /* the one way out: Cancel while waiting (leaves the line), Back otherwise */
  out: 'cancel' | 'back';
}

const players = (n: number) => `${n} ${n === 1 ? 'player' : 'players'}`;

interface CasualIn {
  want: boolean;
  look: boolean;
  busy: boolean;
  ready: { look?: boolean; n: number } | null;
  view: Pick<WaitView, 'you' | 'min'> | null;
  lookErr: string;
  lost?: boolean;
  /* this page asked for a game (its join, or the line it found on arrival) */
  started: boolean;
  /* in a game the look would end or never pull you from: a joiner game, a game with people, a cup or scrim match */
  inGame: boolean;
  /* the region World last named, kept for Game found */
  where?: string;
  region: (id: string) => string;
}

const OVER_FRESH_MS = 5_000;
export function gameOver(g: { phase?: string; endedSeen?: boolean; heardAt?: number }, now: number): boolean {
  if (typeof g.heardAt !== 'number' || now - g.heardAt > OVER_FRESH_MS) return false;
  return g.phase === 'ended' || (g.phase === 'countdown' && g.endedSeen === true);
}

export function casualOf(c: CasualIn, snow: number): JoinerOut {
  if (c.ready?.look) return { state: 'found', head: 'Game found', lines: [[c.ready.n > 0 ? players(c.ready.n) : '', c.where ?? ''].filter(Boolean).join(' · ')].filter(Boolean), out: 'back' };
  if (c.want && c.look) {
    const you = c.view?.you;
    if (!you) return { state: 'joining', head: 'Finding a game', lines: [c.lost ? 'Reconnecting…' : c.lookErr || 'Joining the line'], out: 'cancel' };
    const cap = !c.lookErr && !c.lost ? capLine(you.cap, snow) : null;
    const lines: string[] = [];
    if (c.lost) lines.push('Reconnecting…');
    else if (c.lookErr) lines.push(c.lookErr);
    else if (cap) lines.push(cap);
    else {
      const min = c.view?.min;
      const where = you.at ? ` · ${c.region(you.at)}` : '';
      if (you.j2 && typeof you.with === 'number' && you.with > 0) lines.push(`${you.with === 1 ? 'Just you' : players(you.with)}${where}`);
      else if (typeof you.with === 'number' && typeof min === 'number' && min > 0) lines.push(`${you.with} of ${min} players${where}`);
      else if (you.at) lines.push(c.region(you.at));
      const g = gameByOf(you, snow);
      if (g.by !== null) lines.push(`Game by ${waitClock(g.by)}`);
      if (g.why) lines.push(g.why);
    }
    return { state: 'queued', head: 'Finding a game', lines, since: you.since, out: 'cancel', ...(cap ? { primary: 'bots' as const } : {}) };
  }
  if (c.inGame) return { state: 'ingame', head: 'You are in a game', lines: ['Finish it or leave it first.'], primary: 'game', out: 'back' };
  if (c.lookErr) return { state: 'failed', head: 'Couldn’t join', lines: [], err: c.lookErr, primary: 'retry', out: 'back' };
  if (c.busy || !c.started) return { state: 'joining', head: 'Finding a game', lines: ['Joining the line'], out: 'cancel' };
  return { state: 'cancelled', head: 'Search stopped', lines: ['You are out of the line.'], primary: 'retry', out: 'back' };
}

interface RankedIn {
  on: boolean;
  /* /api/me: undefined while loading, null signed out */
  me: { created: number } | null | undefined;
  rk: RkState;
  need?: RankedNeed | null;
  /* what the next bigger match needs, World's summary ("1 more for a 2 v 2"), when it says */
  more?: string | null;
  started: boolean;
  /* the room the line sends you to has been entered already from this page (rkWent) */
  went?: boolean;
}

const WHY: Record<string, string> = { dodge: 'Missed a ready check.', left: 'Left a ranked game.', gone: 'Lost touch with the server.' };

export function rankedOf(r: RankedIn, now: number): JoinerOut {
  if (!r.on) return { state: 'failed', head: 'Ranked is closed', lines: [], err: 'Ranked is not open right now.', primary: 'casual', out: 'back' };
  const v = rkView(r.rk, now);
  const inLine = v.k === 'line' || v.k === 'check' || v.k === 'sub' || v.k === 'play';
  if (!inLine) {
    const block = rkBlock(r.me, r.need ?? r.rk.need, now);
    if (block?.k === 'guest') return { state: 'signedout', head: 'Ranked needs an account', lines: ['Sign in to play for rating.'], primary: 'signin', out: 'back' };
    if (block) {
      const left = block.of - block.n;
      return { state: 'blocked', head: block.k === 'age' ? `Ranked opens in ${left} ${left === 1 ? 'day' : 'days'}` : `Ranked opens after ${left} more ${left === 1 ? 'game' : 'games'}`, lines: ['Casual games count toward it.'], primary: 'casual', out: 'back' };
    }
  }
  switch (v.k) {
    case 'line': {
      const lines = [v.n <= 1 ? 'Just you in line' : `You and ${v.n - 1} ${v.n - 1 === 1 ? 'other' : 'others'} in line`];
      if (v.rest > 0) lines.push(`Short break · ${clock(v.rest)}`);
      else if (r.more) lines.push(r.more);
      if (v.wide) lines.push('Wider ping range now');
      const hold = (r.rk.rk as { hold?: number } | null)?.hold;
      if (typeof hold === 'number' && hold > now) lines.push(`Waiting for a ranked game to end, for closer teams. Up to ${clock(Math.ceil((hold - now) / 1000))}.`);
      const at = r.rk.rk?.s === 'line' ? r.rk.rk.at : undefined;
      return { state: 'queued', head: 'Finding a match', lines, since: at, out: 'cancel' };
    }
    case 'check': {
      /* (the ranked queue's refills, `rq`, same contract: seats refilled so far, and you in one of them) */
      const rq = (r.rk.rk as { rq?: { rep?: number; nu?: true } } | null)?.rq;
      const lines = [`${v.ready} of ${v.of} ready`];
      if (rq?.nu) lines.push('You took an open seat');
      else if (rq?.rep) lines.push(`${rq.rep} ${rq.rep === 1 ? 'player' : 'players'} replaced`);
      return { state: 'found', head: 'Match found', lines, out: 'back' };
    }
    case 'sub':
      return { state: 'found', head: 'A seat opened', lines: ['A ranked game needs a player.'], out: 'back' };
    case 'play':
      return r.went ? { state: 'ingame', head: 'Your ranked game is on', lines: [], primary: 'game', out: 'back' } : { state: 'starting', head: 'Starting', lines: ['Joining the match'], out: 'back' };
    case 'out':
      if (v.lock > now) return { state: 'failed', head: 'Out of ranked', lines: [`Back in ${clock(Math.ceil((v.lock - now) / 1000))}`], err: WHY[v.why] ?? undefined, primary: 'casual', out: 'back' };
      if (v.why === 'gone') return { state: 'failed', head: 'Lost the line', lines: [], err: WHY.gone, primary: 'retry', out: 'back' };
      break;
  }
  if (r.rk.err) return { state: 'failed', head: 'Couldn’t join', lines: [], err: r.rk.err, primary: 'retry', out: 'back' };
  if (r.rk.busy || !r.started) return { state: 'joining', head: 'Finding a match', lines: ['Joining the line'], out: 'cancel' };
  return { state: 'cancelled', head: 'Search stopped', lines: ['You are out of the line.'], primary: 'retry', out: 'back' };
}
