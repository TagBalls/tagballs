import { useLayoutEffect, useRef } from 'react';
import { parseMap, type ParsedMap } from '../../shared/map';
import { BF_RED_FLAG } from '../../shared/protocol';
import { COLORS, drawBall, drawFeatureIdle, drawFlag, drawPowerup, drawStatic, withPack } from '../game/render';

/* A small arena with a bit of everything, drawn with the game's own code in any pack. */
const SNIPPET = [
  '######################',
  '#7...o..uuu.....*...9#',
  '#..R...##=..%..m..iii#',
  '#..((..##=.......iiii#',
  '#..h..x.....p....iiii#',
  '#1..@....*..o.....ii3#',
  '######################',
];
let snippet: ParsedMap | null = null;

export function PackPreview({ pack, className = 'pack-preview' }: { pack: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = ref.current;
    if (!c) return;
    const draw = () => {
      const w = c.clientWidth, h = c.clientHeight;
      if (!w || !h) return false;
      const m = (snippet ??= parseMap({ id: 'pack-preview', name: '', author: '', mode: 'ctf', tiles: SNIPPET }));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      /* fill the frame: crop the snippet's edges rather than leave bars */
      const px = Math.max(c.width / (m.w - 1), c.height / (m.h - 1));
      const ox = (c.width - m.w * px) / 2, oy = (c.height - m.h * px) / 2;
      const g = c.getContext('2d')!;
      withPack(pack, () => {
        const bg = g.createLinearGradient(0, 0, 0, c.height);
        bg.addColorStop(0, COLORS.voidHi);
        bg.addColorStop(1, COLORS.void);
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.fillStyle = bg;
        g.fillRect(0, 0, c.width, c.height);
        const layer = document.createElement('canvas');
        layer.width = Math.ceil(m.w * px);
        layer.height = Math.ceil(m.h * px);
        drawStatic(layer.getContext('2d')!, m, px, true);
        g.drawImage(layer, ox, oy);
        g.setTransform(px, 0, 0, px, ox, oy);
        for (const f of m.features) {
          if (f.type === 'powerup') drawPowerup(g, f.cx, f.cy, 2, 0, 0.6);
          else if (f.type === 'flag') drawFlag(g, f.cx, f.cy, f.team, 1, 1);
          else drawFeatureIdle(g, f);
        }
        drawBall(g, 8.4, 4.6, 1, false, 0, 0, { phase: 0.6, ux: 1, uy: 0 });
        drawBall(g, 13.9, 3.4, 2, false, BF_RED_FLAG, 0, { phase: 2.2, ux: 0.6, uy: 0.8 });
      });
      return true;
    };
    if (draw()) return;
    /* not laid out yet: try again once it is */
    const ro = new ResizeObserver(() => draw() && ro.disconnect());
    ro.observe(c);
    return () => ro.disconnect();
  }, [pack]);
  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
