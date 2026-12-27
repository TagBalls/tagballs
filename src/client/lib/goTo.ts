/* go-to (ASKS-29NOV row 8: "teleport to players in Hangouts or the Sandbox"): the player menu's Go to. Offered only
   where the room says gt (server-rs hang.rs go_to_ball: a Hangout or the Sandbox), to someone else on a team while you
   are on one; in the Sandbox only with its tools (on for everyone, or you host). The room checks every rule again
   (same floor, blocks, not carrying, 2 s apart) and does nothing otherwise. */
import { TEAM_SPEC } from '../../shared/constants';
import type { ClientMsg, PlayerInfo, RoomInfo } from '../../shared/protocol';

type Who = Pick<PlayerInfo, 'id' | 'team' | 'spare'> & { host?: boolean };

export function goToMsg(room: Pick<RoomInfo, 'gt' | 'sandbox'> | null | undefined, you: Who | undefined, p: Who): ClientMsg | null {
  if (!room?.gt || !you || p.id === you.id || p.spare || p.team === TEAM_SPEC || you.team === TEAM_SPEC || you.spare) return null;
  if (!room.sandbox) return { t: 'goTo', id: p.id };
  return room.sandbox.tools || you.host ? { t: 'sandbox', a: 'goTo', id: p.id } : null;
}
