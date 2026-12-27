/* The bots vote's chat lines, as data (ui/voteChip.tsx draws them): which lines carry a vote (the room's own system
 lines only, never a player's text), one line per vote, the words with every voter, and your button's state. */
import type { ChatVote } from '../../shared/protocol';
import { TEAM_SPEC } from '../../shared/constants';
import type { ChatLine } from '../game/client';
import { serverText } from '../lib/serverText';

/* the vote a line carries: the room's own system lines only (sender 0, not a whisper) */
export const lineVote = (c: Pick<ChatLine, 'system' | 'id' | 'whisper'> & { vote?: unknown }): ChatVote | null => {
  const v = c.vote as ChatVote | undefined;
  return c.system && c.id === 0 && !c.whisper && v && v.k === 'bots' && typeof v.r === 'number' ? v : null;
};

/* one line per vote: the newest line of a round stands for its earlier ones (its count and voters are the latest) */
export function foldVotes<T extends Pick<ChatLine, 'system' | 'id' | 'whisper'> & { vote?: unknown }>(lines: T[]): T[] {
  const last = new Map<number, number>();
  lines.forEach((c, i) => {
    const v = lineVote(c);
    if (v && !v.end) last.set(v.r, i);
  });
  return lines.filter((c, i) => {
    const v = lineVote(c);
    return !v || !!v.end || last.get(v.r) === i;
  });
}

const listNames = (n: string[]) => (n.length <= 3 ? `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}` : `${n.slice(0, 2).join(', ')} and ${n.length - 2} others`);
/* the line's words: with more than one voter, all of them ("Ann and Bo voted to turn bots off (2 of 4).") */
export function voteText(c: Pick<ChatLine, 'system' | 'id' | 'whisper' | 'text'> & { vote?: unknown }): string {
  const v = lineVote(c);
  /* (a line by code in the page's language: lib/serverText.ts) */
  if (!v || v.end || !v.names || v.names.length < 2) return serverText(c);
  return `${listNames(v.names)} voted to turn bots ${v.to} (${v.n} of ${v.need}).`;
}

/* the button's state for you: 'vote' (click to vote too), 'voted', or none (the vote is over, it isn't one you can
   vote in: a custom game, watching) */
export function chipState(v: ChatVote, ended: boolean, bots: { mode: 'backfill' | 'fill'; votes: number[] } | undefined, you: number, myTeam: number): 'vote' | 'voted' | null {
  if (v.end || ended || !bots || myTeam === TEAM_SPEC) return null;
  /* (still the same vote: bots are still what its voters want changed) */
  if ((v.to === 'off') !== (bots.mode === 'fill')) return null;
  return bots.votes.includes(you) ? 'voted' : 'vote';
}
