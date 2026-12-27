/* Your item (shared/items.ts) in the powerup bar: its key, icon, name and uses as pips (∞ for unlimited). Shown only
   while you hold one, read from prediction each frame so a use shows at once. */
import { useEffect, useRef, useState } from 'react';
import { ITEM_INFO, ITEM_UNLIMITED, itemOfCode } from '../../shared/simData/items';
import type { GameClient } from '../game/client';
import { drawHeld, onDrawHold } from '../lib/drawHold';
import { drawItemIcon } from '../game/itemArt';
import { keyLabel, useSettings } from '../lib/settings';
import './itemHud.css';

export function ItemChip({ client }: { client: GameClient }) {
  const s = useSettings();
  const [cur, setCur] = useState<{ k: number; n: number; m: number; ready: boolean } | null>(null);
  const icon = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let raf = 0, last = '';
    const loop = () => {
      /* (no frames while a covering lobby holds the game's, lib/drawHold.ts: back when it lets go) */
      if (drawHeld()) return void (raf = 0);
      raf = requestAnimationFrame(loop);
      const it = client.myItem;
      const key = it ? `${it.k}:${it.n}:${it.m}:${it.ready}` : '';
      if (key === last) return;
      last = key;
      setCur(it);
    };
    raf = requestAnimationFrame(loop);
    const unHold = onDrawHold(() => { if (!drawHeld() && !raf) raf = requestAnimationFrame(loop); });
    return () => {
      cancelAnimationFrame(raf);
      unHold();
    };
  }, [client]);
  const kind = cur ? itemOfCode(cur.k) : null;
  useEffect(() => {
    const c = icon.current;
    if (!c || !kind) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = c.height = Math.round(18 * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr * 18, 0, 0, dpr * 18, 0, 0);
    g.clearRect(0, 0, 1, 1);
    drawItemIcon(g, kind, 0.5, 0.5, 0.92);
  }, [kind]);
  if (!cur || !kind) return null;
  const info = ITEM_INFO[kind];
  const k = s.keys.item?.[0];
  const unl = cur.n >= ITEM_UNLIMITED;
  const max = unl ? 0 : Math.max(cur.n, Math.min(9, cur.m));
  return (
    <div className={`pu-chip item-chip${cur.ready ? '' : ' item-rest'}`} style={{ '--pu': info.color } as React.CSSProperties} data-testid="item-chip" aria-label={`${info.name}, ${unl ? 'unlimited' : cur.n} ${cur.n === 1 ? 'use' : 'uses'}`}>
      {k && <kbd className="pu-space">{keyLabel(k)}</kbd>}
      <canvas ref={icon} className="item-chip-icon" aria-hidden />
      {info.name}
      {unl ? <i className="item-pips item-unl">∞</i> : (
        <i className="item-pips" aria-hidden>
          {Array.from({ length: max }, (_, i) => <b key={i} className={i < cur.n ? 'on' : ''} />)}
        </i>
      )}
    </div>
  );
}
