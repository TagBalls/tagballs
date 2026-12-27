import { TEAM_BLUE, TEAM_RED, teamName, type Team } from '../../shared/constants';
import type { WatchWhy } from '../../shared/watchWhy';

/* (group: your group sent you to watch its game for want of a seat, lib/groupWait.ts) */
export type WatchReason = WatchWhy | 'round' | 'group';
type WatchAction = { kind: 'join'; team: Team; label: string } | { kind: 'queue'; on: boolean; label: string } | { kind: 'leave'; label: string };

const REASON: Record<WatchReason, string> = {
  away: 'You were away',
  full: 'Teams are full',
  seat: 'Your seat was given up',
  mod: 'A moderator moved you',
  admin: 'An admin moved you',
  rotate: 'You sit this one out',
  sub: 'A team member took your seat',
  ranked: 'A ranked game is on',
  round: 'You join next round',
  group: 'Not enough seats',
};

export function awayWhileGone(asked: { room: string; team: Team } | null, room: string, team: Team | undefined): Team | null {
  return asked && asked.team !== 0 && asked.room === room && team === 0 ? asked.team : null;
}

/* 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st */
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/* the line action's label: the room's own line, or World's seat line in a Casual joiner game (seat, shared/seatLine.ts:
   your place and, on your turn, the count) */
function queueLabel(queued: number, seat?: { count: number | null }): string {
  if (seat) return seat.count !== null ? `Joining in ${Math.max(1, seat.count)}` : queued === 1 ? 'Next for a seat' : queued > 1 ? `${ordinal(queued)} for a seat` : 'Play next open seat';
  return queued === 1 ? 'Next in line' : queued > 1 ? `${ordinal(queued)} in line` : 'Join when a spot opens';
}

/* free: the teams with a seat for a person now; queued: your place in the line for one (0: not in it); was: the team
   the room moved you from; seat: the line is World's seat line (S8), with your turn's count */
export function watchNotice(o: { why: WatchReason; free: Team[]; queued: number; teams?: number; was?: Team; seat?: { count: number | null } }): { title: string; reason: string; actions: WatchAction[] } {
  const actions: WatchAction[] = [];
  if (o.why === 'away') {
    /* (your seat line turn counting: the count, not Play) */
    const counting = !!o.seat && o.seat.count !== null;
    const free = counting ? [] : o.free.filter((t) => (o.teams ?? 2) > 2 || t === TEAM_RED || t === TEAM_BLUE);
    const team = o.was !== undefined && free.includes(o.was) ? o.was : free[0];
    if (team !== undefined) actions.push({ kind: 'join', team, label: 'Play' });
    else actions.push({ kind: 'queue', on: o.queued > 0, label: queueLabel(o.queued, o.seat) });
    return { title: 'You were moved to spectating', reason: '', actions };
  }
  /* your group sent you to watch for want of a seat: the line for the next seat, never a free one now (a friend World
     seated is on the way to it) */
  if (o.why === 'group') {
    actions.push({ kind: 'queue', on: o.queued > 0, label: queueLabel(o.queued) }, { kind: 'leave', label: 'Leave' });
    return { title: 'You’re watching', reason: REASON.group, actions };
  }
  /* the room seats you itself (the rotation's next game, the next round) or a ranked line does: only Leave */
  const seats = o.why !== 'rotate' && o.why !== 'ranked' && o.why !== 'round';
  if (seats) {
    const free = o.seat && o.seat.count !== null ? [] : o.free.filter((t) => (o.teams ?? 2) > 2 || t === TEAM_RED || t === TEAM_BLUE);
    for (const t of free) actions.push({ kind: 'join', team: t, label: `Join ${teamName(t).toLowerCase()}` });
    if (!free.length) actions.push({ kind: 'queue', on: o.queued > 0, label: queueLabel(o.queued, o.seat) });
  }
  actions.push({ kind: 'leave', label: 'Leave' });
  return { title: 'You’re watching', reason: REASON[o.why], actions };
}
