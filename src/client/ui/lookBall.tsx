import { useEffect, useRef, useState } from 'react';
import { PHYS, type Team } from '../../shared/constants';
import { useRender } from '../game/renderLoad';

const R = PHYS.ballRadius;

/* a still ball in a skin, for the loadout cards */
export function LookBall({ skin, team = 1 as Team, size = 44 }: { skin?: string; team?: Team; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  /* the drawing code comes after the page shows (game/renderLoad.ts), asked for once the ball nears the screen (perf #8:
     Home's reward road and top bar loaded it as the page opened) */
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const c = ref.current;
    if (!c || near) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '200px' });
    io.observe(c);
    return () => io.disconnect();
  }, [near]);
  const r = useRender(true, near);
  useEffect(() => {
    const c = ref.current!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = c.height = Math.round(size * dpr);
    if (!r) return;
    const g = c.getContext('2d')!;
    const S = (size * dpr * 0.84) / (R * 2);
    g.setTransform(S, 0, 0, S, (size * dpr) / 2, (size * dpr) / 2);
    r.drawBall(g, 0, 0, team, false, 0, 0, { phase: 0.6, ux: 0.8, uy: 0.6 }, skin || 'classic');
  }, [skin, team, size, r]);
  return <canvas ref={ref} className="look-ball" style={{ width: size, height: size }} />;
}
