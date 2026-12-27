import { TEAM_SPEC } from '../../shared/constants';
import type { ChatLine, GameClient } from '../game/client';
import { chipState, lineVote } from './voteLine';
import './voteChip.css';

export { foldVotes, lineVote, voteText } from './voteLine';

export function VoteChip({ client, line }: { client: GameClient; line: Pick<ChatLine, 'system' | 'id' | 'whisper'> & { vote?: unknown } }) {
  const v = lineVote(line);
  if (!v) return null;
  const ended = client.chat.some((c) => {
    const o = lineVote(c);
    return !!o && o.r === v.r && !!o.end;
  });
  const st = chipState(v, ended, client.state.bots, client.you, client.me?.team ?? TEAM_SPEC);
  if (!st) return null;
  return st === 'voted' ? (
    <span className="vote-chip done" data-testid="vote-chip-voted">Voted</span>
  ) : (
    /* (a press doesn't leave the focus on it: the game keeps its keys) */
    <button type="button" className="vote-chip" data-testid="vote-chip" data-tip="Vote too" aria-label="Vote too" onMouseDown={(e) => e.preventDefault()} onClick={() => client.send({ t: 'bots', on: true })}>
      /bots
    </button>
  );
}
