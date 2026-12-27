import type { GameClient } from '../../game/client';
import { groupState } from '../../lib/group';
import { isHostedCode } from '../../../shared/hosted';

/* this room is the game your group started from its lobby: you came with ?group=<code> (server/groups.ts paths), you're
   still in that group, and the group's game is this room. Not a sandbox or a game on someone's computer: those keep their room's lobby. */
export function isGroupRoom(client: GameClient) {
  const room = client.room;
  const code = new URLSearchParams(location.search).get('group');
  const g = groupState();
  /* (only a game started straight from the lobby: a champion challenge or an older lobby room keeps its own) */
  const game = g.view?.game;
  return !!code && g.code === code && !!room?.private && !room.sandbox && !isHostedCode(room.code) && !!game?.straight && !!room.code && game.join.includes(`/g/${room.code}`);
}
