import { JOINER2_ON } from './joinerLive';

const g = globalThis as { __TB_SEAT_LINE?: boolean | string };
const SEAT_LINE_LIVE = true;
export const seatLineOn = () => JOINER2_ON && (g.__TB_SEAT_LINE === undefined ? SEAT_LINE_LIVE : g.__TB_SEAT_LINE === true || g.__TB_SEAT_LINE === '1' || g.__TB_SEAT_LINE === 'true');

export const SEAT_LINE = {
  /* a watcher not heard from this long is out of the line */
  seenMs: 10_000,
  /* the page asks this often while in line */
  pollMs: 3000,
  /* the seat held for the first in line (World's seat check admits them) */
  holdMs: 15_000,
  /* the page's count before it takes the seat (the room counts for everyone once it serves join-count: then none) */
  countMs: 3000,
  /* most watchers in one room's line */
  max: 20,
  tries: 2,
};
/* what World answers (POST /api/wait/line): your place (0: not in line), your turn (a seat is held for you), and rc when
   the room counts takeovers itself (FEATS join-count; nothing sets it today) */
export interface SeatLineView { place: number; n: number; go?: true; rc?: true }
