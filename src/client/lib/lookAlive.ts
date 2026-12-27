import { useEffect, useState } from 'react';
import { serverNow } from './serverClock';
import type { WaitCap } from '../../shared/waiting';

type Alive = 'live' | 'lost' | 'off';
export function aliveOf(o: { looking: boolean; found: boolean; lost?: boolean }): Alive {
  if (!o.looking || o.found) return 'off';
  return o.lost ? 'lost' : 'live';
}

/* 0:07, 1:42, 12:05 */
export function lookClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export function capLine(cap: WaitCap | undefined, now = serverNow()): string | null {
  if (!cap) return null;
  if (cap.at !== undefined && cap.at > now) return `Next game with people · about ${lookClock(cap.at - now)}`;
  if (cap.by !== undefined && cap.by > now) return `Next game with people · or bots in ${lookClock(cap.by - now)}`;
  return 'Next game with people · soon';
}

/* the circle's words (its tooltip and label), naming the game looked for: "Looking for Eggball · 0:42 · 1 of 4" */
export function lookWords(o: { alive: Alive; elapsedMs: number; n: number; min: number; where?: string; game?: string }): string {
  const rest = `${o.n} of ${o.min}${o.where ? ` · ${o.where}` : ''}`;
  return o.alive === 'lost' ? `Reconnecting… · ${rest}` : `Looking for ${o.game ?? 'Capture the flag'} · ${lookClock(o.elapsedMs)} · ${rest}`;
}

/* how long since `from` (ms), redrawn once a second while `on` and the tab is visible */
export function useElapsed(from: number | undefined, on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on || from === undefined) return;
    let t: ReturnType<typeof setInterval> | undefined;
    const run = () => {
      clearInterval(t);
      t = undefined;
      if (document.hidden) return;
      setNow(Date.now());
      t = setInterval(() => setNow(Date.now()), 1000);
    };
    run();
    document.addEventListener('visibilitychange', run);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', run);
    };
  }, [on, from]);
  return from === undefined ? 0 : Math.max(0, now - from);
}
