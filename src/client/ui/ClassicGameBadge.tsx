import { useEffect, useMemo, useRef, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { classicgameCompat } from '../../shared/classicgameCompat';
import { IconCheck } from './icons';
import './classicgameBadge.css';

export function ClassicGameBadge({ def, word = 'ClassicGame' }: { def: Pick<MapDef, 'tiles' | 'mode' | 'gravity' | 'scoreIn'>; word?: string }) {
  const c = useMemo(() => classicgameCompat(def as MapDef), [def.tiles, def.mode, def.gravity, def.scoreIn]);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', off);
    return () => window.removeEventListener('pointerdown', off);
  }, [open]);
  if (c.ok) return <span className="pill green tp-badge" data-testid="classicgame-badge"><IconCheck size={12} />{word} compatible</span>;
  const list = c.issues.map((i) => i.label).join(', ');
  return (
    <span className="tp-badge-wrap" ref={ref}>
      <button type="button" className="pill gray pill-btn tp-badge" data-testid="classicgame-badge" title={list} aria-expanded={open} onClick={() => setOpen(!open)}>
        Not {word} compatible
      </button>
      {open && <span className="tp-badge-pop" role="tooltip">{list}</span>}
    </span>
  );
}
