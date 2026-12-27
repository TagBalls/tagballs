import { setSettings, useSettings } from '../lib/settings';
import type { GameClient } from '../game/client';
import { VIEW_LABEL, VIEW_ORDER, VIEW_SHORT, VIEW_TINY, webglAvailable, type ViewSetting } from '../game/view3d/host';
import { bestView, viewFor, viewPatch } from '../game/view3d/modeView';
import { viewLow } from '../game/view3d/viewLow';
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/t/game';
import { doorHopped } from '../lib/playWindow';
import './viewSwitch.css';

let gl: boolean | undefined;
const canDo3d = () => (gl ??= webglAvailable());

export function ViewSwitch({ client }: { client: GameClient }) {
  const s = useSettings();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  /* a click outside or Esc closes the list (Esc before the game's own: the menu stays shut) */
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setOpen(false);
    };
    addEventListener('pointerdown', out, true);
    addEventListener('keydown', key, true);
    return () => {
      removeEventListener('pointerdown', out, true);
      removeEventListener('keydown', key, true);
    };
  }, [open]);
  const map = client.map;
  if (!map || map.gravity || client.end || !canDo3d()) return null;
  const def = map.def;
  const v = viewFor(s, def, viewLow(s, def.id));
  const pick = (to: ViewSetting) => {
    if (to !== v) setSettings({ ...viewPatch(def, to, s), viewHintSeen: true });
    setOpen(false);
  };
  const toggle = () => {
    if (!s.viewHintSeen) setSettings({ viewHintSeen: true });
    setOpen((o) => !o);
  };
  return (
    /* (a press doesn't leave the focus on it: Space stays the game's) */
    <div className={`view-sw${open ? ' open' : ''}`} ref={wrap} data-testid="view-switch" data-view={v} onMouseDown={(e) => e.preventDefault()}>
      <button type="button" className="view-sw-btn" data-testid="view-sw-btn" aria-haspopup="true" aria-expanded={open} aria-label={`View: ${VIEW_LABEL[v]}`} data-tip={open ? undefined : `View: ${VIEW_LABEL[v]}`} onClick={() => toggle()}>
        {v === '2d' ? <I2D /> : <I3D />}
        <span className="view-sw-now">{VIEW_TINY[v]}</span>
        <svg className="view-sw-chev" width={10} height={10} viewBox="0 0 10 10" aria-hidden><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="view-sw-list" role="radiogroup" aria-label="View" data-testid="view-sw-list">
          {VIEW_ORDER.map((m) => (
            <span key={m} className="view-sw-item">
              {m === 'top' && <span className="view-sw-k" aria-hidden>3D</span>}
              <button type="button" role="radio" aria-checked={v === m} className={v === m ? 'on' : ''} data-testid={`view-sw-${m}`} aria-label={VIEW_LABEL[m]} onClick={() => pick(m)}>
                {VIEW_SHORT[m]}
              </button>
            </span>
          ))}
        </div>
      )}
      {!s.viewHintSeen && !open && !doorHopped() && <ViewHint key={def.id} best={!!bestView(def) && v === '2d'} />}
    </div>
  );
}

function ViewHint({ best }: { best: boolean }) {
  const [on, setOn] = useState(true);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    /* (in sight: its 10 s run, stamped in data-up on the page's clock; out of sight again, as the loading cover comes up
       after the hint mounted, they start over next time) */
    let hide = 0, shown = false;
    const seen = (yes: boolean) => {
      const el = ref.current;
      if (!el) return;
      if (yes && !hide) {
        el.dataset.up = String(performance.now());
        hide = window.setTimeout(() => setOn(false), 10_000);
      } else if (!yes && hide) {
        clearTimeout(hide);
        hide = 0;
        delete el.dataset.up;
      }
    };
    const look = () => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const top = r.width && !document.hidden && !document.querySelector('.load-wait') ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
      seen(!!top && el.contains(top));
    };
    const io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((es) => {
      shown = !!es[es.length - 1]?.isIntersecting;
      if (!shown) seen(false);
    });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
    if (ref.current) io?.observe(ref.current);
    const tick = window.setInterval(() => {
      const el = ref.current;
      if (!el || document.hidden || (io && !shown)) return seen(false);
      if (!ro) return look();
      ro.unobserve(el);
      ro.observe(el);
    }, 250);
    return () => {
      clearInterval(tick);
      clearTimeout(hide);
      io?.disconnect();
      ro?.disconnect();
    };
  }, []);
  if (!on) return null;
  return (
    <button type="button" ref={ref} className="view-hint" data-testid="view-hint" onClick={() => setSettings({ viewHintSeen: true })}>
      {best ? t('game.viewHint.best') : t('game.viewHint.pick')}
    </button>
  );
}

/* the editor's 2D and 3D icons (editor/edit3d.tsx I3D and its 2D | 3D switch's I2D), drawn here so the game page doesn't
   load the editor's code and stylesheet for two icons */
const I2D = () => (
  <svg className="ico" width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="4" y="4" width="16" height="16" rx="1.5" />
    <path d="M4 12h16M12 4v16" />
  </svg>
);
const I3D = () => (
  <svg className="ico" width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" />
    <path d="M4 7.5 12 12l8-4.5M12 12v9" />
  </svg>
);
