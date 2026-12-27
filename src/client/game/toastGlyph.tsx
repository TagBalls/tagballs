/* The icon at the front of a game toast: the game's toasts and
   the replay viewer's (game/replayParity.tsx) draw the same one. */
import { memo } from 'react';
import { HUD_MEMO } from '../../shared/clientPerfLive';

export type ToastIcon = 'grab' | 'cap' | 'return' | 'kiss' | 'pu';
/* the event's icon at the front of a toast, on its team's color: took a flag, scored, returned, kissed, powerup */
export const ToastGlyph = memo(function ToastGlyph({ icon }: { icon?: ToastIcon }) {
  const p = { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  const g =
    icon === 'grab' ? (
      /* a flag on its pole */
      <svg {...p}><path d="M6 21V4" /><path d="M6 4h11l-2.5 4L17 12H6" fill="currentColor" /></svg>
    ) : icon === 'cap' ? (
      /* a flag planted home, with a check */
      <svg {...p}><path d="M5 21V4" /><path d="M5 4h9l-2 3.5L14 11H5" fill="currentColor" /><path d="m13 17 3 3 5-6" /></svg>
    ) : icon === 'return' ? (
      /* a flag sent home: an arrow coming round */
      <svg {...p}><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v4.5h4.5" /></svg>
    ) : icon === 'kiss' ? (
      <svg {...p}><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" fill="currentColor" /></svg>
    ) : icon === 'pu' ? (
      <svg {...p}><path d="M13 2 5 14h6l-1 8 8-12h-6z" fill="currentColor" /></svg>
    ) : null;
  return <span className={`toast-ico${g ? '' : ' dot'}`}>{g}</span>;
}, (a, b) => HUD_MEMO && a.icon === b.icon);
