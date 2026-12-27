/* The View panel (Alt+V): editing filters over the map's kinds of content, as design tools' layers. Each kind can be
   hidden (the editor's view only), locked (nothing picks or paints it) or solo'd (edit only it: the rest dimmed and
   locked). Shapes open into the map's drawn shapes and groups, each with its own hide and lock. Off by default; the
   state is remembered on this device (viewFilters.ts). Not the map's floors: those are the Layers bar. */
import { useState } from 'react';
import type { CadNode } from '../../shared/cad';
import { labelOf } from './cadEdit';
import { VIEW_KINDS, type ViewKind, type ViewState } from './viewFilters';
import './viewPanel.css';

const EYE = 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 .01 0z';
const EYE_OFF = 'M3 3l18 18M10.6 6.1A9 9 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3 3.6M6.6 6.6C3.8 8.4 2 12 2 12s4 7 10 7a9 9 0 0 0 4.4-1.1';
const LOCK = 'M6 11h12v9H6zM8 11V7a4 4 0 0 1 8 0v4';
const UNLOCK = 'M6 11h12v9H6zM8 11V7a4 4 0 0 1 7.5-2';
/* a kind's tip after its name: "Shapes: drawn walls ..." */
const lc = (t: string) => t[0].toLowerCase() + t.slice(1);
const Ico = ({ d }: { d: string }) => (
  <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

export function ViewPanel(p: {
  view: ViewState;
  setView: (v: ViewState) => void;
  drawn: CadNode[];
  onShape: (i: number, key: 'hide' | 'lock') => void;
  onClose: () => void;
  floorName?: string;
  /* the Draw wall toolbar is beside it */
  rail?: boolean;
}) {
  const { view: v, setView } = p;
  const [openShapes, setOpenShapes] = useState(false);
  const toggle = (list: 'hide' | 'lock', k: ViewKind) => setView({ ...v, [list]: v[list].includes(k) ? v[list].filter((x) => x !== k) : [...v[list], k] });
  const solo = (k: ViewKind) => setView({ ...v, solo: v.solo === k ? null : k });
  const busy = v.hide.length || v.lock.length || v.solo;
  return (
    <div className={`tbe-view${p.rail ? ' with-rail' : ''}`} role="dialog" aria-label="View filters" onPointerDown={(e) => e.stopPropagation()} data-testid="view-panel">
      <div className="tbe-view-h">
        <b>View</b>
        <span className="muted small">{p.floorName ? `On ${p.floorName}` : 'Editing filters'}</span>
        <button className="tbe-view-x" aria-label="Close View" data-tip="Close the view filters; what you hid or locked stays so · Alt+V" onClick={p.onClose}>×</button>
      </div>
      <ul className="tbe-view-list">
        {VIEW_KINDS.map((k) => {
          const hid = v.hide.includes(k.id), lk = v.lock.includes(k.id), so = v.solo === k.id, dim = !!v.solo && !so;
          return (
            <li key={k.id} className={`${so ? 'solo' : ''}${dim ? ' dim' : ''}`} data-kind={k.id}>
              {k.id === 'shapes'
                ? <button className="tbe-view-name" data-tip={`${k.name}: ${lc(k.tip)}. Click to list each shape.`} aria-expanded={openShapes} onClick={() => setOpenShapes(!openShapes)}>{openShapes ? '▾' : '▸'} {k.name} <span className="muted small">{p.drawn.length}</span></button>
                : <span className="tbe-view-name" data-tip={`${k.name}: ${lc(k.tip)}`}>{k.name}</span>}
              <button className={`tbe-view-b${hid ? ' on' : ''}`} aria-pressed={hid} aria-label={`${hid ? 'Show' : 'Hide'} ${k.name}`} data-tip={hid ? `Show ${k.name.toLowerCase()} again` : `Hide ${k.name.toLowerCase()} while you edit. Only in the editor; the game still has them.`} onClick={() => toggle('hide', k.id)}><Ico d={hid ? EYE_OFF : EYE} /></button>
              <button className={`tbe-view-b${lk ? ' on' : ''}`} aria-pressed={lk} aria-label={`${lk ? 'Unlock' : 'Lock'} ${k.name}`} data-tip={lk ? `Unlock ${k.name.toLowerCase()}, so tools can pick and paint them again` : `Lock ${k.name.toLowerCase()}: no tool picks, paints or erases them`} onClick={() => toggle('lock', k.id)}><Ico d={lk ? LOCK : UNLOCK} /></button>
              <button className={`tbe-view-b tbe-view-solo${so ? ' on' : ''}`} aria-pressed={so} aria-label={`Solo ${k.name}`} data-tip={`Solo: edit only ${k.name.toLowerCase()}; everything else is dimmed and locked. Alt+S over the map solos what's under the pointer.`} onClick={() => solo(k.id)}>S</button>
              {k.id === 'shapes' && openShapes && (
                <ul className="tbe-view-sub">
                  {p.drawn.length === 0 && <li className="muted small">No shapes yet.</li>}
                  {p.drawn.map((n, i) => ({ n, i })).reverse().map(({ n, i }) => (
                    <li key={i}>
                      <span className="tbe-view-name">{labelOf(n)}{n.kids ? <span className="muted"> · {n.kids.length}</span> : null}</span>
                      <button className={`tbe-view-b${n.hide ? ' on' : ''}`} aria-label={`${n.hide ? 'Show' : 'Hide'} ${labelOf(n)}`} data-tip={n.hide ? 'Show this shape again' : 'Hide this shape while you edit. Only in the editor.'} onClick={() => p.onShape(i, 'hide')}><Ico d={n.hide ? EYE_OFF : EYE} /></button>
                      <button className={`tbe-view-b${n.lock ? ' on' : ''}`} aria-label={`${n.lock ? 'Unlock' : 'Lock'} ${labelOf(n)}`} data-tip={n.lock ? 'Unlock this shape' : 'Lock this shape: no tool picks or changes it'} onClick={() => p.onShape(i, 'lock')}><Ico d={n.lock ? LOCK : UNLOCK} /></button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      <div className="tbe-view-foot">
        <label className="small" data-tip="While a kind is solo'd, the palette lists only pieces of that kind"><input type="checkbox" checked={v.palette} onChange={(e) => setView({ ...v, palette: e.target.checked })} /> Palette shows only the solo'd kind</label>
        <button className="btn sm ghost" disabled={!busy} data-tip="Show and unlock all: clears every hide, lock and solo" onClick={() => setView({ ...v, hide: [], lock: [], solo: null })}>Show and unlock all</button>
      </div>
    </div>
  );
}
