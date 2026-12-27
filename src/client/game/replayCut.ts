/* Clips cut from other things (CLIPS_MORE_LIVE): a stretch of a replay picked with in/out handles in the viewer
 (ReplayView), and a top play from the end screen (the server's play of the game, shared/protocol Clip). Both come
 out as ordinary .tbreplay clip files (replay.ts), the same as the Clip button makes (clipBuffer.ts), so saving,
 sharing, the home page and the server's checks take them as they are.

 The in/out rules live here too: a clip is 1 s to CLIP_SECONDS long and inside the replay; the default is the last
 CLIP_SECONDS before the playhead (or the first ones, near the start). */
import { CLIP_SECONDS } from '../../shared/clips';
import { TICK_RATE } from '../../shared/constants';

/* ---------- in and out ---------- */

/* the longest and shortest clip, ticks (longer clips, CLIPS_LIVE: up to CLIP_REC_MAX_S), and the default length */
export const CUT_DEFAULT = CLIP_SECONDS * TICK_RATE;
const CUT_MAX = CUT_DEFAULT;
export const CUT_MIN = TICK_RATE;

export interface CutRange {
  from: number;
  to: number;
}

/* the last CLIP_SECONDS before `at`; near the start, the first CLIP_SECONDS instead */
export function lastRange(at: number, start: number, last: number): CutRange {
  const to = Math.max(start, Math.min(last, at));
  let from = Math.max(start, to - CUT_DEFAULT);
  let end = to;
  if (end - from < CUT_MIN) end = Math.min(last, from + CUT_DEFAULT);
  if (end - from < CUT_MIN) from = Math.max(start, end - CUT_MIN);
  return { from, to: end };
}

/* one handle dragged to tick `tk`: it stays inside the replay, at least CUT_MIN from the other, at most CUT_MAX */
export function dragRange(r: CutRange, edge: 'from' | 'to', tk: number, start: number, last: number): CutRange {
  if (edge === 'from') {
    const from = Math.max(start, r.to - CUT_MAX, Math.min(tk, r.to - CUT_MIN));
    return { from, to: r.to };
  }
  const to = Math.min(last, r.from + CUT_MAX, Math.max(tk, r.from + CUT_MIN));
  return { from: r.from, to };
}

/* ---------- writing ---------- */

/* ---------- a stretch of a replay ---------- */

/* ---------- a top play ---------- */

