/* The quick start: four steps for a new map (walls, flags and spawns, a piece, a test), shown once, the first time
   the editor opens on a map with no flags yet. Each step moves on when the map shows it's done (or with Next); Skip
   ends it for good. It stands in for the tutorial's "New to the editor?" offer; the full tutorial stays in Help.
   Docked under the side panel like the tutorial (editor.css .tbe-coach), or over the map on smaller screens. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { LEGEND, type MapDef, type ParsedMap } from '../../shared/map';
import { Rings, dismissTutorialOffer, openTutorial } from './tutorial';
import * as I from './icons';

const KEY = 'tagballs.editorQuickStart';
type Store = { step: number; done: boolean };

function load(): Store {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (v && typeof v.step === 'number') return { step: Math.max(0, Math.min(3, v.step)), done: !!v.done };
  } catch {
    /* private mode: shows this visit */
  }
  return { step: -1, done: false };
}
let st: Store = load();
const subs = new Set<() => void>();
function put(next: Partial<Store>) {
  st = { ...st, ...next };
  try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* this visit */ }
  subs.forEach((f) => f());
}
const useStore = () => useSyncExternalStore((cb) => { subs.add(cb); return () => void subs.delete(cb); }, () => st);

/* the editor says when a test game started (Play here, Test with bots) */
export function markQuickStart(e: 'test') {
  if (e === 'test' && !st.done && st.step === 3) put({ done: true });
}

const SOLID = new Set(['#', '=', '~', '&', '$', '7', '9', '1', '3']);
const innerWalls = (def: MapDef) => {
  let n = 0;
  for (let y = 1; y < def.tiles.length - 1; y++) {
    const row = def.tiles[y];
    for (let x = 1; x < row.length - 1; x++) if (SOLID.has(row[x])) n++;
  }
  return n + (def.drawn?.length ?? 0);
};
/* anything past walls, floor, flags and spawns: a boost, a gate, a laser, a free object, a contraption */
const PLAIN_GROUPS = new Set(['Basics', 'Flags', 'Teams']);
const pieces = (def: MapDef) => {
  let n = (def.objects?.length ?? 0) + (def.contraptions?.length ?? 0) + (def.tracks?.length ?? 0);
  for (const row of def.tiles) for (const c of row) if (c !== '.' && c !== ' ' && !PLAIN_GROUPS.has(LEGEND[c]?.group ?? 'Basics')) n++;
  return n;
};

interface Step { text: string; hint: string; touchHint?: string; targets: string[]; done?: (d: MapDef, p: ParsedMap | null, base: { walls: number; pieces: number }) => boolean }
const STEPS: Step[] = [
  { text: 'Draw some walls.', hint: 'Pick Wall, then paint or drag a box. Right-click erases.', touchHint: 'Pick Wall in Pieces, then drag on the map. Two fingers move and zoom.', targets: ['tool-paint', 'tile-#', 'pieces'], done: (d, _p, b) => innerWalls(d) >= b.walls + 4 },
  {
    text: 'Place both flags and spawns.', hint: 'Flag and Spawn, Red then Blue (picked above the list). Each spawn near its flag.', targets: ['tile-R', 'tile-B', 'tile-r', 'tile-b', 'pieces'],
    done: (_d, p) => !!p && p.flags.some((f) => f.team === 1) && p.flags.some((f) => f.team === 2) && p.spawns[1].length > 0 && p.spawns[2].length > 0,
  },
  { text: 'Add a piece.', hint: 'Search the palette: try boost, laser or crate.', targets: ['pal-search', 'pieces'], done: (d, _p, b) => pieces(d) > b.pieces },
  { text: 'Test play it.', hint: 'Play, then Play here or Test with bots.', touchHint: 'Playing needs a keyboard: test it on a computer.', targets: ['test'] },
];

export function QuickStart({ def, parsed, show, touch }: { def: MapDef; parsed: ParsedMap | null; show: boolean; touch: boolean }) {
  const s = useStore();
  /* first time on a map with no flags yet: start */
  useEffect(() => {
    if (show && !s.done && s.step < 0 && parsed && parsed.flags.length === 0) {
      put({ step: 0 });
      dismissTutorialOffer();
    }
  }, [show, s.done, s.step, parsed]);
  /* what the map had when each step began, so drawing more counts and the old doesn't */
  /* (another map opened meanwhile starts the count again) */
  /* (counted only when a step starts or the map changes, not on every render: a whole-map count per render made
     hovering a big map lag) */
  const base = useRef<{ walls: number; pieces: number; step: number; id: string } | null>(null);
  if (!base.current || base.current.step !== s.step || base.current.id !== def.id) base.current = { walls: innerWalls(def), pieces: pieces(def), step: s.step, id: def.id };
  const step = s.step >= 0 ? STEPS[s.step] : null;
  const met = !!step?.done?.(def, parsed, base.current);
  const [flash, setFlash] = useState(-1);
  useEffect(() => {
    if (!met) return setFlash(-1);
    setFlash(s.step);
    const at = s.step;
    const t = window.setTimeout(() => { if (st.step === at && !st.done) put(at >= 3 ? { done: true } : { step: at + 1 }); }, 900);
    return () => clearTimeout(t);
  }, [met, s.step]);
  if (!show || s.done || !step) return null;
  const next = () => put(s.step >= 3 ? { done: true } : { step: s.step + 1 });
  const ok = flash === s.step;
  return (
    <>
      <section className={`tbe-coach tbe-quick${ok ? ' met' : ''}`} aria-label="Quick start" data-testid="quick-start" onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); }} onPointerDown={(e) => e.stopPropagation()}>
        <div className="tbe-coach-top">
          <span className="tbe-coach-tag"><I.ITour size={15} />Quick start</span>
          <span className="tbe-coach-count">{s.step + 1} of 4</span>
        </div>
        <div className="tbe-coach-bar" aria-hidden><i style={{ width: `${((s.step + (ok ? 1 : 0)) / 4) * 100}%` }} /></div>
        <div className="tbe-coach-body" key={s.step} aria-live="polite">
          <p className="tbe-coach-text">{ok && <I.ICheck size={17} />}{step.text}</p>
          <p className="tbe-coach-hint">{touch && step.touchHint ? step.touchHint : step.hint}</p>
        </div>
        <div className="tbe-coach-foot">
          <button className="btn sm primary" data-testid="quick-next" data-tip={s.step >= 3 ? 'Done: closes the quick start' : 'Next: skips to the next step'} onClick={next}>{s.step >= 3 ? 'Done' : 'Next'}</button>
          <span className="tbe-coach-grow" />
          <button className="tbe-coach-link" data-tip="Full tutorial: build a small capture the flag map step by step" onClick={() => { put({ done: true }); openTutorial(); }}>Full tutorial</button>
          <button className="tbe-coach-link" data-testid="quick-skip" data-tip="Skip: closes the quick start for good. Help, Tutorial has the full one." onClick={() => put({ done: true })}>Skip</button>
        </div>
      </section>
      <Rings ids={ok ? [] : step.targets} />
    </>
  );
}
