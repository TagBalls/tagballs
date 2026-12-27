import { askLookPanel } from './cornerPanel';
import { WENT_KEY, inCasual, leaveGameTo, startLook, waitState } from './waitLine';
import { api } from './api';
import { guestId } from './guestId';
import { TEAM_SPEC, type Team } from '../../shared/constants';
import { isJoinerRoom } from '../../shared/joinerRules';
import type { GameClient } from '../game/client';

/* this tab was sent to this joiner room by the pool */
export const cameViaJoiner = (room: string | null | undefined) => {
  try {
    return !!room && sessionStorage.getItem(WENT_KEY) === room;
  } catch {
    return false;
  }
};
export function joinerRefused(room: string | null): boolean {
  if (!cameViaJoiner(room)) return false;
  if (!inCasual() && !waitState().ready) void startLook('any', { j2: true });
  leaveGameTo('/games');
  askLookPanel('/games');
  return true;
}
let asked = '';
export function joinerTeamAsk(client: GameClient, team: Team): boolean {
  const room = client.room?.id;
  if (!room || !isJoinerRoom(room) || team === TEAM_SPEC || client.me?.team !== TEAM_SPEC) return false;
  if (asked === room) return (asked = ''), false;
  void api<{ ok?: boolean }>('/wait/seat', { method: 'POST', body: { gid: guestId(), room } }).then(
    () => {
      asked = room;
      client.send({ t: 'team', team });
    },
    (e: Error) => client.sayError(e.message),
  );
  return true;
}
