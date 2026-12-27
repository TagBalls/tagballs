/* Players a side a game server's room of a Quick Play line plays (server-rs base.rs line_of: the mini-games line is 2 a
   side, where queueTeamSize says 4 until the room's first report), for a group's seats in a fresh room (server/worker.ts
   groupRoom, shared/groupSeats.ts; group-third) and the group lobby's line before Start. */
import { lineOf, queueTeamSize } from './maps';

export const lineTeamSize = (q: string) => (lineOf(q) === 'mini' ? 2 : queueTeamSize(lineOf(q)));
