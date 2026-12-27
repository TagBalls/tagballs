/* The replay viewer's skip, speed and frame step (pages/ReplayView.tsx), as plain maths so scripts/replay-tools-test.ts
   can check them. A replay is recorded snapshots (game/replay.ts): the picture at a tick is a function of that tick
   alone, so a seek is a binary search and playback at any speed shows the same states as 1x. */
import { TICK_RATE } from '../../shared/constants';

export const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4, 8, 16, 32] as const;
/* above this the viewer skips one-shot effects and sounds (a frame passes up to 32 ticks, each event's burst would pile up);
   state (score, flags, ghosts, ground tags) is a function of the tick and is always right */
export const FX_MAX_SPEED = 4;
/* the skip buttons and keys: Left/Right 5 s, Shift with them 15 s */
export const SKIP_SHORT = 5 * TICK_RATE;
export const SKIP_LONG = 15 * TICK_RATE;

export const speedLabel = (v: number) => `${v === 0.25 ? '¼' : v === 0.5 ? '½' : v}×`;

/* the next speed up (dir 1) or down (-1), stopping at the ends; a speed not on the list moves to its neighbour */
export function nextSpeed(cur: number, dir: 1 | -1): number {
  if (dir > 0) return SPEEDS.find((v) => v > cur + 1e-9) ?? SPEEDS[SPEEDS.length - 1];
  for (let i = SPEEDS.length - 1; i >= 0; i--) if (SPEEDS[i] < cur - 1e-9) return SPEEDS[i];
  return SPEEDS[0];
}

/* a skip of `ticks` from t, kept inside the replay */
export const skipTo = (t: number, ticks: number, start: number, last: number) => Math.max(start, Math.min(last, t + ticks));

/* one recorded frame on (dir 1) or back (-1) from t: the next frame tick after t, or the frame tick before t (from
   between two frames, back lands on the one before) */
export function frameStep(frames: readonly { tick: number }[], t: number, dir: 1 | -1): number {
  let lo = 0, hi = frames.length - 1, at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].tick <= t) {
      at = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (dir > 0) return frames[Math.min(frames.length - 1, at + 1)].tick;
  const exact = at >= 0 && frames[at].tick === t;
  return frames[Math.max(0, exact ? at - 1 : at)].tick;
}

