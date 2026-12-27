const RESUME_BEATS = 3;
const BEAT_MS = 500;
export interface PauseState {
  s: 'play' | 'paused' | 'count';
  /* when the pause began (ms), when the count ends */
  at: number;
  goAt: number;
  /* pauses so far, and their time (ms) */
  n: number;
  ms: number;
  /* held by the tab going hidden, not by the player; and the ball was moving then */
  auto?: boolean;
  move?: boolean;
}
export const pauseStart = (): PauseState => ({ s: 'play', at: 0, goAt: 0, n: 0, ms: 0 });
/* paused now (from play: a new pause; during the count: back to paused, the same pause) */
function pauseOn(p: PauseState, now: number): PauseState {
  if (p.s === 'paused') return p;
  if (p.s === 'count') return { ...p, s: 'paused' };
  return { ...p, s: 'paused', at: now, n: p.n + 1, auto: false };
}
/* the tab hidden: held. From play, a new pause; during the count, the same pause, its 3-2-1 again on the way back;
   the player's own pause stays theirs (Resume) */
export function pauseAway(p: PauseState, now: number, moving: boolean): PauseState {
  if (p.s === 'play') return { ...pauseOn(p, now), auto: true, move: moving };
  if (p.s === 'count') return { ...p, s: 'paused', auto: true, move: true };
  return p;
}
/* the tab shown again: a hold the tab made goes on by itself, through the 3-2-1 for a moving ball */
export function pauseBack(p: PauseState, now: number): PauseState {
  if (p.s !== 'paused' || !p.auto) return p;
  if (p.move) return { ...pauseResume(p, now), auto: false };
  return { ...p, s: 'play', ms: p.ms + Math.max(0, now - p.at), auto: false, move: false };
}
/* Resume: the count starts */
export function pauseResume(p: PauseState, now: number): PauseState {
  return p.s === 'paused' ? { ...p, s: 'count', goAt: now + RESUME_BEATS * BEAT_MS } : p;
}
/* the count over: play, the pause's time added */
export function pauseTick(p: PauseState, now: number): PauseState {
  return p.s === 'count' && now >= p.goAt ? { ...p, s: 'play', ms: p.ms + Math.max(0, now - p.at) } : p;
}
/* P and the buttons: playing or counting, pause; paused, resume */
export const pauseToggle = (p: PauseState, now: number) => (p.s === 'paused' ? pauseResume(p, now) : pauseOn(p, now));
/* the room and the field held */
export const pauseHeld = (p: PauseState) => p.s !== 'play';
/* the count's number now (3, 2, 1), 0 when not counting */
export const pauseBeat = (p: PauseState, now: number) => (p.s === 'count' ? Math.max(1, Math.ceil((p.goAt - now) / BEAT_MS)) : 0);
