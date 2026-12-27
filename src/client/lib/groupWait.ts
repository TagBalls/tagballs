/* Watching your group's game for want of a seat (server/groups.ts waits, shared/groupSeats.ts; group-third): the group
   sent you to watch it, so this page puts you in the room's line for the next seat ({t:'queue', on}, the line the
   "Join when a spot opens" button joins: a team with a free seat takes the first in line), once per game start, and
   the watching banner says the teams are full (Play.tsx WatchNotice). Leaving the line yourself is kept. */
import { groupState, subscribeGroup } from './group';
import { TEAM_SPEC } from '../../shared/constants';
import type { GameClient } from '../game/client';
import { groupWaitHere } from '../../shared/groupSeats';
import { stateTeams } from '../../shared/fourTeams';

/* the room this client is in, as the group knows it (Play.tsx roomKey) */
const roomOf = (c: GameClient) => (c.room ? (c.room.private ? c.room.code ?? c.room.id : c.room.id) : '');

/* is this page watching its group's game for want of a seat now (WatchNotice's reason) */
export function groupWaiting(c: GameClient): boolean {
  return !!c.me && c.me.team === TEAM_SPEC && !!groupWaitHere(groupState().view, roomOf(c));
}

/* every team full of people (2 or more teams; the room's own size a side) */
function teamsFull(c: GameClient): boolean {
  const size = c.room?.settings.teamSize ?? 0;
  if (!size) return false;
  const on = new Map<number, number>();
  for (const p of c.players.values()) if (!p.bot && !p.spare && p.team !== TEAM_SPEC) on.set(p.team, (on.get(p.team) ?? 0) + 1);
  const teams = stateTeams(c.state);
  for (let t = 1; t <= teams; t++) if ((on.get(t) ?? 0) < size) return false;
  return true;
}

/* the line, asked once per game start (`asked`: room and seq already asked here), once every team is full: a seat
   still free then is one World gave a member on the way (the room's line takes the first free seat, so asking at once
   took a friend's seat and left them watching instead), or after HOLD_MS whatever the teams */
const HOLD_MS = 30_000;
const asked = new Set<string>();
const since = new Map<string, number>();
export function startGroupWait(c: GameClient): () => void {
  const check = () => {
    const room = roomOf(c);
    const seq = groupWaitHere(groupState().view, room);
    if (!seq || !c.me || c.me.team !== TEAM_SPEC || c.end) return;
    const k = `${room}#${seq}`;
    if (asked.has(k)) return;
    if (!since.has(k)) since.set(k, performance.now());
    if (!teamsFull(c) && performance.now() - since.get(k)! < HOLD_MS) return;
    asked.add(k);
    c.send({ t: 'queue', on: true });
  };
  const a = c.subscribe(check);
  const b = subscribeGroup(check);
  /* (the hold's end with nothing else happening) */
  const t = setInterval(check, 5000);
  check();
  return () => {
    a();
    b();
    clearInterval(t);
  };
}
