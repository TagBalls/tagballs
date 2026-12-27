/* Boost's meter (shared/boost.ts): a bar low in the middle of the screen, 0 to 100, glowing while you boost and pulsing
   when a pad fills it. Only in games with Boost on, while you have a ball. Read from prediction each frame. */
import { useEffect, useRef, useState } from 'react';
import { meterPct } from '../../shared/boost';
import type { GameClient } from '../game/client';
import { drawHeld, onDrawHold } from '../lib/drawHold';
import { keyLabel, useSettings } from '../lib/settings';
import './boostHud.css';

export function BoostHud({ client }: { client: GameClient }) {
  const s = useSettings();
  const [on, setOn] = useState(false);
  const fill = useRef<HTMLDivElement>(null);
  const num = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0, last = -1, shown = false;
    const loop = () => {
      /* (no frames while a covering lobby holds the game's, lib/drawHold.ts: back when it lets go) */
      if (drawHeld()) return void (raf = 0);
      raf = requestAnimationFrame(loop);
      const b = client.myBoost;
      if (!!b !== shown) {
        shown = !!b;
        setOn(shown);
      }
      if (!b) return;
      const pct = meterPct(b.m);
      if (fill.current) fill.current.style.width = `${pct}%`;
      /* (the number is written whenever it differs from what shows: on the first frame the box isn't drawn yet) */
      if (num.current && num.current.textContent !== String(pct)) num.current.textContent = String(pct);
      if (box.current) {
        box.current.classList.toggle('bh-firing', b.on);
        box.current.classList.toggle('bh-empty', pct === 0);
        if (last >= 0 && pct > last + 3) {
          box.current.classList.remove('bh-gain');
          void box.current.offsetWidth;
          box.current.classList.add('bh-gain');
        }
      }
      last = pct;
    };
    raf = requestAnimationFrame(loop);
    const unHold = onDrawHold(() => { if (!drawHeld() && !raf) raf = requestAnimationFrame(loop); });
    return () => {
      cancelAnimationFrame(raf);
      unHold();
    };
  }, [client]);
  if (!on) return null;
  const k = s.keys.boost?.[0];
  return (
    <div className="boost-hud" ref={box} data-testid="boost-hud" aria-label="Boost meter">
      <span className="boost-hud-key">{k ? keyLabel(k).replace(/^(Shift|Control|Alt|Meta)(Left|Right)$/, '$1') : 'Boost'}</span>
      <div className="boost-hud-bar"><div className="boost-hud-fill" ref={fill} /></div>
      <span className="boost-hud-num" ref={num}>0</span>
    </div>
  );
}
