import { capLine, lookClock } from './lookAlive';
import { serverNow } from './serverClock';
import type { WaitCap } from '../../shared/waiting';

type HangSegState = 'off' | 'line' | 'found' | 'error';
export interface HangSeg {
  k: 'casual' | 'ranked';
  state: HangSegState;
  text: string;
  /* the press: get in the line, leave it, or none */
  act: 'join' | 'leave' | null;
}
interface HangCasualIn {
  on: boolean;
  want: boolean;
  look: boolean;
  /* World's start of this wait (its view's you.since) */
  since?: number;
  ready: { look?: boolean; at: number } | null;
  lookErr: string;
  lost?: boolean;
  /* World's you.cap: held for a game with people (lib/lookAlive.ts capLine) */
  cap?: WaitCap;
  /* the Casual line can't be joined here: seated in a game with people, or a cup or scrim match (lib/waitLine.ts) */
  block?: '' | 'people' | 'match';
}
interface HangRankedIn {
  on: boolean;
  /* may get in the line now (an account, old enough, games enough, no lockout) */
  may: boolean;
  inLine: boolean;
  /* World's start of this wait */
  at: number | null;
  /* a match found: the ready check or lobby, a seat offer, or the room made */
  found: boolean;
  err: string;
}

function hangCasualSeg(c: HangCasualIn, now: number, snow = serverNow()): HangSeg | null {
  if (!c.on) return null;
  const r = c.ready?.look ? c.ready : null;
  if (r) return { k: 'casual', state: 'found', text: `Game found${r.at ? ` · ${Math.max(1, Math.ceil((r.at - now) / 1000))}` : ''}`, act: null };
  if (c.want && c.look) return { k: 'casual', state: 'line', text: c.lookErr || (c.lost ? 'Casual · Reconnecting…' : (capLine(c.cap, snow) ?? `Casual ${lookClock(now - (c.since ?? now))}`)), act: 'leave' };
  if (c.lookErr) return { k: 'casual', state: 'error', text: c.lookErr, act: 'join' };
  return { k: 'casual', state: 'off', text: 'Casual', act: 'join' };
}

function hangRankedSeg(r: HangRankedIn, now: number): HangSeg | null {
  if (!r.on) return null;
  if (r.found) return { k: 'ranked', state: 'found', text: 'Ranked match found', act: null };
  if (r.inLine) return { k: 'ranked', state: 'line', text: `Ranked ${lookClock(r.at ? now - r.at : 0)}`, act: 'leave' };
  if (!r.may) return null;
  if (r.err) return { k: 'ranked', state: 'error', text: r.err, act: 'join' };
  return { k: 'ranked', state: 'off', text: 'Ranked', act: 'join' };
}

export function hangLineOf(c: HangCasualIn, r: HangRankedIn, now: number, snow = serverNow()): HangSeg[] {
  return [hangCasualSeg(c, now, snow), hangRankedSeg(r, now)].filter((s): s is HangSeg => !!s);
}

const ESC_CASUAL_BLOCK: Record<'people' | 'match' | 'ranked', string> = {
  people: 'Casual line opens after this game',
  match: 'Not during a cup or scrim match',
  ranked: 'Not during a ranked match',
};
interface EscPlay {
  segs: HangSeg[];
  /* why the Casual line can't be joined here, in its place */
  note: string | null;
  /* held for a game with people: Play with bots is offered */
  bots: boolean;
}
export function escPlayOf(c: HangCasualIn, r: HangRankedIn & { match?: boolean | 'ranked'; people?: boolean }, now: number, snow = serverNow()): EscPlay {
  let casual = hangCasualSeg(c, now, snow);
  let note: string | null = null;
  const block = c.block === 'match' && r.match === 'ranked' ? 'ranked' : c.block || (r.people ? 'people' : '');
  if (casual && block && (casual.state === 'off' || casual.state === 'error')) {
    note = ESC_CASUAL_BLOCK[block];
    casual = null;
  }
  const ranked = hangRankedSeg(r.match && !r.inLine && !r.found ? { ...r, may: false } : r, now);
  return { segs: [casual, ranked].filter((s): s is HangSeg => !!s), note, bots: casual?.state === 'line' && !!c.cap && !c.lookErr && !c.lost };
}
