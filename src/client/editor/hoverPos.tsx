/* The status bar's pointer cell ("12, 7 · Boost"). It has its own little store, so moving the mouse re-renders this
   and not the whole editor (on a big map a full editor render per cell made hovering lag). */
import { useSyncExternalStore } from 'react';
import { LEGEND, type MapDef } from '../../shared/map';

type Cell = readonly [number, number] | null;
export interface HoverStore { get(): Cell; set(p: Cell): void; sub(fn: () => void): () => void }

export function hoverStore(): HoverStore {
  let cur: Cell = null;
  const subs = new Set<() => void>();
  return {
    get: () => cur,
    set(p) {
      if (p === cur) return;
      cur = p;
      for (const fn of subs) fn();
    },
    sub(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}

export function HoverPos({ store, def }: { store: HoverStore; def: MapDef; w: number; h: number }) {
  const hover = useSyncExternalStore(store.sub, store.get);
  /* (not hovering: the size chip beside it says the size) */
  /* (one text: the parts as separate texts moved along the line as the numbers changed width, a layout shift) */
  return <span className="tbe-pos">{hover ? `${hover[0]}, ${hover[1]} · ${LEGEND[def.tiles[hover[1]]?.[hover[0]]]?.name ?? 'Wall'}` : null}</span>;
}
