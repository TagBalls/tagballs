/* Folding the editor's panels that float over the map (tool panels, the inspector, the view filters): each one's
   header has a fold button; folded, it's a small tab at the edge that opens it again. Tab (or View > Hide panels)
   folds every one at once and brings them back, so the whole map shows. Remembered on this device per panel; the
   all-at-once switch lasts for the session. Panels docked in the side panel don't fold (the side panel hides
   with \ instead). */
import { createContext, useContext, useSyncExternalStore } from 'react';

const KEY = 'tb.panelFold';
let folds: Record<string, 1> = (() => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; }
})();
let allHidden = false;
let ver = 0;
const subs = new Set<() => void>();
const emit = () => { ver++; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => subs.delete(f); };

function setFolded(id: string, on: boolean) {
  if (on) folds = { ...folds, [id]: 1 };
  else { const { [id]: _drop, ...rest } = folds; folds = rest; }
  try { localStorage.setItem(KEY, JSON.stringify(folds)); } catch { /* private mode: this session only */ }
  emit();
}
const isFolded = (id: string) => allHidden || !!folds[id];
export function toggleAllPanels(on = !allHidden) {
  allHidden = on;
  emit();
}
export const panelsHidden = () => allHidden;
function usePanelFolds() {
  useSyncExternalStore(subscribe, () => ver);
  return { isFolded, allHidden };
}

/* the panel the fold button inside it belongs to (none: docked, no button) */
const FoldCtx = createContext<{ id: string; title: string } | null>(null);

/* The fold button for a floating panel's header: renders nothing when the panel isn't floating. */
export function FoldBtn({ className = '' }: { className?: string }) {
  const c = useContext(FoldCtx);
  if (!c) return null;
  return (
    <button type="button" className={`tbe-fold-btn ${className}`} aria-label={`Fold ${c.title}`} data-tip="Fold: shrinks this panel to a tab at the map's edge. Tab folds every panel at once." data-testid="panel-fold" onClick={(e) => { e.stopPropagation(); setFolded(c.id, true); }}>
      <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 15l6-6 6 6" /></svg>
    </button>
  );
}

/* A floating panel: shown with a fold button in its header, or folded to a tab at the map's top right (a tab clicked
   while all are hidden brings them all back). `slot` stacks tabs of several folded panels. */
export function Foldable({ id, title, slot = 0, children }: { id: string; title: string; slot?: number; children: React.ReactNode }) {
  usePanelFolds();
  if (isFolded(id)) {
    return (
      <button
        type="button" className="tbe-fold-tab" style={{ top: 12 + slot * 40 }} data-testid={`fold-tab-${id}`} data-tip={`Show ${title}: opens this panel again`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => { allHidden = false; setFolded(id, false); }}
      >
        <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
        <span>{title}</span>
      </button>
    );
  }
  return <FoldCtx.Provider value={{ id, title }}>{children}</FoldCtx.Provider>;
}
