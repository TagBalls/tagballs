/* What the Play page's Casual card says and does with the Casual joiner on (JOINER2_LIVE; ui/playCards.tsx JoinerCard),
   from the wait line's state (lib/waitLine.ts): a game found counts down (Go now), in line it shows the wait (Leave),
   otherwise Play. A join that failed (not World's 429, which keeps you in line and says "Busy. Trying again in N s.")
   leaves you out of line with the error: the card shows it in the line's place and its press is Play again, as the
   corner circle's error card did (hidden on this page). Held for a game with people after two with bots (World's
   you.cap, JOINER_SITOUT_CAP): "Next game with people · about 1:40" and a second press, Play with bots (`bots`). Pure,
   so scripts/joiner-card-test.ts checks it in Node. */
import type { WaitView } from '../../shared/waiting';
import { waitClock } from './playCounts';
import { capLine } from './lookAlive';
import { serverNow } from './serverClock';

interface JoinerCardIn {
  want: boolean;
  look: boolean;
  ready: { look?: boolean; at: number } | null;
  view: WaitView | null;
  lookErr: string;
  lost?: boolean;
}
type JoinerCardState = 'found' | 'line' | 'error' | 'off';
interface JoinerCardOut {
  state: JoinerCardState;
  line: string;
  /* the press: Go now (a game found), Leave (in line), Play (anything else, the error included) */
  act: 'go' | 'leave' | 'play';
  /* held for a game with people: Play with bots is offered too */
  bots?: true;
}

export { ALONE_LINE } from '../../shared/joinerLive';

const LATE_LINE: Record<'busy' | 'start' | 'wait', string> = { busy: 'Servers are busy', start: 'Starting', wait: 'Still looking' };
const LATER_LINE: Record<'near' | 'fewer', string> = { near: 'Waiting for others online', fewer: 'Fewer players now' };
export function gameByOf(you: Pick<NonNullable<WaitView['you']>, 'by' | 'since' | 'late' | 'later'> | null | undefined, snow: number): { by: number | null; why: string | null } {
  if (!you?.by || !you.since || you.by < you.since) return { by: null, why: null };
  if (you.late) return { by: null, why: LATE_LINE[you.late] ?? LATE_LINE.wait };
  if (you.by <= snow) return { by: null, why: LATE_LINE.wait };
  return { by: you.by - you.since, why: you.later ? (LATER_LINE[you.later] ?? null) : null };
}

export function joinerCardOf(w: JoinerCardIn, now: number, snow = serverNow()): JoinerCardOut {
  const r = w.ready?.look ? w.ready : null;
  if (r) {
    const left = r.at ? Math.max(1, Math.ceil((r.at - now) / 1000)) : null;
    return { state: 'found', line: `Game found${left !== null ? ` · ${left}` : ''}`, act: 'go' };
  }
  if (w.want && w.look) {
    const you = w.view?.you;
    const cap = !w.lookErr && !w.lost ? capLine(you?.cap, snow) : null;
    if (cap) return { state: 'line', line: cap, act: 'leave', bots: true };
    const g = gameByOf(you, snow);
    const line = w.lookErr || (w.lost ? 'Reconnecting…' : `In line · ${waitClock(now - (you?.since ?? now))}${g.by !== null ? ` · game by ${waitClock(g.by)}` : ''}${g.why ? ` · ${g.why}` : ''}`);
    return { state: 'line', line, act: 'leave' };
  }
  if (w.lookErr) return { state: 'error', line: w.lookErr, act: 'play' };
  return { state: 'off', line: 'Jump into a game', act: 'play' };
}
