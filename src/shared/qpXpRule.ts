/* The Quick Play XP bonus's rule, in one place: server/records.ts pays by it at the end, and the room (room.ts info,
 RoomInfo.qpXp) says by it during the game, so the note under the who's-here pill (ui/qpXpNote.tsx) shows exactly
 what will be paid. Public Quick Play only: never private, custom rules, a cup, a scrim, a map list, a Party round
 (xpOnly) or a ranked game. `people`: people playing on a team (bots and spectators don't count). With at least one
 other person it pays the most (QP_XP.unranked), alone a little (QP_XP.alone): playing with others pays more than an
 empty room, and someone on an empty site still gets something. */
import { QP_XP } from './progressRules';
import { QP_XP_ON } from './qpXpLive';

interface QpXpGame {
  isPrivate: boolean;
  custom?: boolean;
  cup?: unknown;
  teamMatch?: unknown;
  list?: string;
  xpOnly?: boolean;
  /* two people on one network or browser played (the room's ranked fact, room.ts rk.sameNet / RecordPayload.sameNet) */
  sameNet?: boolean;
}

/* alone for this bonus: at most one person, counting a game that saw two people on one network or browser as one
   person fewer (a second account isn't "others"; the room keeps no more than that one fact, so no finer count) */
const qpXpAlone = (g: Pick<QpXpGame, 'sameNet'>, people: number) => (g.sameNet ? people - 1 : people) <= 1;

/* the share of base XP paid on top (QP_XP; 0: none) */
function qpXpShareOf(g: QpXpGame, rated: boolean, people: number): number {
  if (!QP_XP_ON || g.isPrivate || g.custom || g.cup || g.teamMatch || g.list !== undefined || g.xpOnly || rated) return 0;
  return qpXpAlone(g, people) ? QP_XP.alone : QP_XP.unranked;
}

/* what the room sends while the bonus applies (absent: it doesn't) */
export interface QpXpView {
  share: number;
  alone: boolean;
}
export function qpXpView(g: QpXpGame, rated: boolean, people: number): QpXpView | undefined {
  const share = qpXpShareOf(g, rated, people);
  return share ? { share, alone: qpXpAlone(g, people) } : undefined;
}

export const qpXpNote = (v: QpXpView | undefined | null) => (v && v.share > 0 ? `+${Math.round(v.share * 100)}% XP: ${v.alone ? 'low player count' : 'playing with others'}` : '');
/* the end message's line (server/records.ts): "Low player count bonus (+10%)", "Playing with others bonus (+20%)" */
export const qpXpLine = (v: QpXpView) => `${v.alone ? 'Low player count' : 'Playing with others'} bonus (+${Math.round(v.share * 100)}%)`;
