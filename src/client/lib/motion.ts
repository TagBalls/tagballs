import { getSettings, onSettings, type Settings } from './settings';
import { MOTION_CACHE } from '../../shared/clientPerfLive';

let mq: MediaQueryList | null = null;
const query = () => {
  if (!mq && typeof matchMedia !== 'undefined') mq = matchMedia('(prefers-reduced-motion: reduce)');
  return mq;
};
/* the device asks for less motion */
let sysOn: boolean | null = null;
export const systemReducedMotion = () => {
  if (!MOTION_CACHE) return !!query()?.matches;
  if (sysOn === null) {
    const q = query();
    sysOn = !!q?.matches;
    q?.addEventListener?.('change', () => {
      sysOn = !!q.matches;
    });
  }
  return sysOn;
};
/* less motion here: your switch, else the device's */
export const motionReduced = (s: Pick<Settings, 'reduceMotion'> = getSettings()) => s.reduceMotion ?? systemReducedMotion();

let applied: boolean | null = null;
function applyMotionCss(on = motionReduced()) {
  if (typeof document === 'undefined' || on === applied) return;
  applied = on;
  if (on) document.documentElement.dataset.motion = 'reduce';
  else delete document.documentElement.dataset.motion;
}

let started = false;
/* keeps <html data-motion> in step with the setting and the device (main.tsx) */
export function startMotion() {
  if (started) return;
  started = true;
  applyMotionCss();
  onSettings(() => applyMotionCss());
  query()?.addEventListener?.('change', () => applyMotionCss());
}
