/* The editor's layer switcher (multi-layer maps, editor/layerOps.ts): one tab per layer, the one you edit lit, a +
   to add a floor or a plane, and a menu on the active layer to rename it, make it a floor or a plane, move it or
   delete it. The ground is always first and stays. */
import { useEffect, useRef, useState } from 'react';
import type { MapLayer } from '../../shared/map';

type Kind = MapLayer['kind'];
interface LayerItem { i: number; kind: Kind; label: string }

function Svg({ size = 16, children }: { size?: number; children: React.ReactNode }) {
  return (
    <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}
/* stacked sheets: a floor; two side by side: a plane */
export const IFloor = ({ size }: { size?: number }) => <Svg size={size}><path d="m12 4 8.5 4.5L12 13 3.5 8.5z" /><path d="m3.5 12.5 8.5 4.5 8.5-4.5" opacity=".55" /><path d="m3.5 16.5 8.5 4.5 8.5-4.5" opacity=".3" /></Svg>;
const IPlane = ({ size }: { size?: number }) => <Svg size={size}><path d="M6.5 5.5h11l-3 13h-11z" /><path d="M10 5.5 9 10M17 9.5h3.5l-3 13H9" opacity=".5" /></Svg>;
const IMoreH = () => <Svg><circle cx="5.5" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="18.5" cy="12" r="1.2" fill="currentColor" /></Svg>;
const IPlus = () => <Svg><path d="M12 5v14M5 12h14" /></Svg>;

/* closes on a click elsewhere or Esc */
function useAway(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open, close]);
  return ref;
}

export function LayerBar(props: {
  layers: LayerItem[];
  /* each layer's own name as typed ('' for the default one) */
  names: string[];
  active: number;
  editable: boolean;
  canAdd: boolean;
  onPick(i: number): void;
  onAdd(kind: Kind): void;
  onRename(i: number, name: string): void;
  onKind(i: number, kind: Kind): void;
  onMove(i: number, dir: 1 | -1): void;
  onDelete(i: number): void;
}) {
  const { layers, active, editable } = props;
  const [menu, setMenu] = useState<'add' | 'layer' | null>(null);
  const close = () => setMenu(null);
  const ref = useAway(menu !== null, close);
  const cur = layers.find((l) => l.i === active);
  const one = layers.length === 1;
  /* a map with one layer you can't edit: nothing to switch */
  if (one && !editable) return null;
  return (
    <div className={`tbe-layers${one ? ' one' : ''}`} ref={ref} data-testid="layer-bar">
      {!one && layers.map((l) => (
        <button
          key={l.i}
          className={`tbe-layer${l.i === active ? ' on' : ''}${l.kind === 'plane' ? ' plane' : ''}`}
          aria-pressed={l.i === active}
          onClick={() => (l.i === active && l.i && editable ? setMenu(menu === 'layer' ? null : 'layer') : (props.onPick(l.i), close()))}
          data-tip={l.i === active ? (l.i && editable ? `${l.label}: the layer you're editing. Click to rename, move or delete it.` : `${l.label}: the layer you're editing`) : `${l.label}: click to edit this ${l.kind === 'plane' ? 'plane' : 'floor'}`}
          data-testid={`layer-${l.i}`}
        >
          {l.kind === 'plane' ? <IPlane /> : <IFloor />}
          <span>{l.label}</span>
          {l.i === active && l.i > 0 && editable && <i className="tbe-layer-more"><IMoreH /></i>}
        </button>
      ))}
      {editable && (
        <button
          className={`tbe-layer add${one ? ' solo' : ''}`}
          aria-label="Add a layer"
          aria-expanded={menu === 'add'}
          disabled={!props.canAdd}
          data-tip={props.canAdd ? 'Add a layer: a floor stacked above (stairs lead up to it) or a plane, a parallel arena (portals lead to it)' : 'A map has 4 layers at most'}
          onClick={() => setMenu(menu === 'add' ? null : 'add')}
          data-testid="layer-add"
        >
          {one ? <><IFloor /><span>Layers</span><IPlus /></> : <IPlus />}
        </button>
      )}
      {menu === 'add' && (
        <div className="tbe-layer-menu" role="menu">
          <button role="menuitem" data-tip="Floor: stacked over the one below, for bridges, tunnels and more stories. Stairs lead up to it." onClick={() => { props.onAdd('floor'); close(); }}>
            <IFloor /><span><b>Floor</b><small>Stacked over the one below: bridges, tunnels, more stories</small></span>
          </button>
          <button role="menuitem" data-tip="Plane: a parallel arena you only see from inside, blank to start. Portals lead to it." onClick={() => { props.onAdd('plane'); close(); }}>
            <IPlane /><span><b>Plane</b><small>A parallel arena, reached by portals</small></span>
          </button>
        </div>
      )}
      {menu === 'layer' && cur && cur.i > 0 && (
        <div className="tbe-layer-menu" role="menu">
          <label className="tbe-layer-name" data-tip="Name: what this layer is called in the tabs">
            <span>Name</span>
            <input
              autoFocus
              maxLength={24}
              placeholder={cur.label}
              value={props.names[cur.i] ?? ''}
              onChange={(e) => props.onRename(cur.i, e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') close(); }}
            />
          </label>
          <div className="tbe-layer-kind" role="group" aria-label="Kind">
            <button className={cur.kind === 'floor' ? 'on' : ''} data-tip="Floor: stacked over the layer below; other floors show faded" onClick={() => props.onKind(cur.i, 'floor')}><IFloor />Floor</button>
            <button className={cur.kind === 'plane' ? 'on' : ''} data-tip="Plane: a parallel arena, seen only from inside" onClick={() => props.onKind(cur.i, 'plane')}><IPlane />Plane</button>
          </div>
          <button role="menuitem" disabled={cur.i <= 1} data-tip="Move down: swaps this layer with the one below it" onClick={() => props.onMove(cur.i, -1)}>Move down</button>
          <button role="menuitem" disabled={cur.i >= layers.length - 1} data-tip="Move up: swaps this layer with the one above it" onClick={() => props.onMove(cur.i, 1)}>Move up</button>
          <button role="menuitem" className="danger" data-tip="Delete layer: removes this layer and everything on it" onClick={() => { props.onDelete(cur.i); close(); }}>Delete layer</button>
        </div>
      )}
    </div>
  );
}
