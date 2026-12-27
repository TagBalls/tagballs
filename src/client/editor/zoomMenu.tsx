/* The zoom readout in the editor's status bar, as a button: fit, in and out, a few presets, or any number. */
import { useEffect, useRef, useState } from 'react';

const PRESETS = [25, 50, 100, 200, 400];

export function ZoomMenu({ pct, onFit, onZoom, onStep }: { pct: number; onFit(): void; onZoom(pct: number): void; onStep?(f: number): void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(String(pct));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setText(String(pct)), [pct, open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  const pick = (f: () => void) => {
    f();
    setOpen(false);
  };
  return (
    <div className="tbe-zoom" ref={ref}>
      <button className="tbe-zoom-btn" aria-haspopup="menu" aria-expanded={open} data-tip="Zoom: fit the map, zoom in or out, or type any percent. The wheel zooms too." onClick={() => setOpen(!open)}>{pct}%</button>
      {open && (
        <div className="tbe-zoom-menu" role="menu">
          <button role="menuitem" data-tip="Fit to screen: zooms so the whole map fits" onClick={() => pick(onFit)}>Fit to screen<kbd>0</kbd></button>
          {onStep && <button role="menuitem" data-testid="zoom-in" data-tip="Zoom in a step" onClick={() => onStep(1.25)}>Zoom in<kbd>+</kbd></button>}
          {onStep && <button role="menuitem" data-testid="zoom-out" data-tip="Zoom out a step" onClick={() => onStep(0.8)}>Zoom out<kbd>−</kbd></button>}
          {PRESETS.map((p) => (
            <button key={p} role="menuitem" className={p === pct ? 'on' : ''} data-tip={p === 100 ? '100%: the normal zoom' : `Zoom to ${p}%`} onClick={() => pick(() => onZoom(p))}>
              {p}%{p === 100 && <kbd>Ctrl 0</kbd>}
            </button>
          ))}
          <form
            className="tbe-zoom-num"
            onSubmit={(e) => {
              e.preventDefault();
              const v = Number(text);
              if (Number.isFinite(v) && v > 0) pick(() => onZoom(v));
            }}
          >
            <input type="number" inputMode="numeric" min={1} max={400} aria-label="Zoom percent" data-tip="Any zoom from 1 to 400%; Enter sets it" value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
            <span>%</span>
          </form>
        </div>
      )}
    </div>
  );
}
