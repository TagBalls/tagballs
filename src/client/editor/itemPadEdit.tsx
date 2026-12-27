/* The editor's settings for an item pad (shared/items.ts), in the free objects panel: which item, how many uses
   (1 to 9, or unlimited) and how long it takes to come back (Always: a reload station). */
import { ITEM, ITEM_INFO, ITEM_KINDS, padSettings } from '../../shared/simData/items';
import type { MapObject } from '../../shared/objects';
import { ARROWS_TILT_LIVE } from '../../shared/arrowsTiltLive';
/* (its styles, itemPadEdit.css, load with the pages that show it, pages/Editor.tsx and editor/liveEdit.tsx, as objects.css
   does for objectTool, so the tool stays loadable in Node tests: scripts/free-objects-test.ts) */

const BACKS = [0, 3, 5, 10, 20, 30] as const;

export function ItemPadFields({ o, setP }: { o: MapObject; setP: (k: string, v: number | string | undefined) => void }) {
  const s = padSettings(o.params);
  return (
    <div className="item-pad-fields">
      <span className="small">Item</span>
      <div className="seg cad-seg ip-kinds" role="group" aria-label="Item">
        {ITEM_KINDS.filter((k) => k !== 'tilt' || ARROWS_TILT_LIVE || s.it === 'tilt').map((k) => <button key={k} className={s.it === k ? 'on' : ''} data-tip={`${ITEM_INFO[k].name}: ${ITEM_INFO[k].tip}`} onClick={() => setP('it', k)}>{ITEM_INFO[k].name}</button>)}
      </div>
      <span className="small">Uses</span>
      <div className="seg cad-seg ip-uses" role="group" aria-label="Uses" data-tip="Uses: how many times a ball can use the item after taking it, one per press. ∞ never runs out.">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => <button key={n} className={s.n === n ? 'on' : ''} onClick={() => setP('n', n === ITEM.uses ? undefined : n)}>{n || '∞'}</button>)}
      </div>
      <span className="small">Comes back</span>
      <div className="seg cad-seg ip-back" role="group" aria-label="Comes back" data-tip="Comes back: seconds before the pad is back after a ball takes it. Always: a reload station, never taken away.">
        {BACKS.map((b) => <button key={b} className={s.re === b ? 'on' : ''} onClick={() => setP('re', b === ITEM.back ? undefined : b)}>{b ? `${b} s` : 'Always'}</button>)}
      </div>
    </div>
  );
}
