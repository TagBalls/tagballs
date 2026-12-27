/* Live edit: change the map while you roll around on it (the editor's Play here, and group playtests). A compact
 overlay over the running game: paint and erase tiles, place and move free objects, and the inspector for what you
 pick, all with the editor's own state and ops (its tile, material, symmetry, eraser and undo history). Every change is
 an ordinary editor commit, so it is in the editor's map, undo and collab like any other; the page that hosts the game
 sends the new map to the room (Room.editInPlace keeps the balls where they are).
 The mouse edits on the field (clicks map through the game's camera: Renderer.toWorld, 3D views included); the keys
 keep driving the ball unless a text box has focus. Panel buttons never take focus, so Space never presses one. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LEGEND, type MapDef } from '../../shared/map';
import { lineCells, mapSize, type P, type Sym } from './ops';
import { ObjPanel, ObjTool, drawObjOverlay } from './objectTool';
import { PAL_SECTIONS, PAL_TAB_TIPS, sectionTiles } from './palette';
import * as I from './icons';
import './liveEdit.css';
import './itemPadEdit.css';

/* (the key that opens and closes it: editor/liveKey.ts) */
export { LIVE_KEY } from './liveKey';

export interface LiveHost {
  /* the map as the editor has it (the active layer's view) */
  def: MapDef;
  defNow(): MapDef;
  commit(next: MapDef, group?: string): void;
  /* a paint stroke's cells with the editor's tile, material, symmetry and Keep existing (erase: right button) */
  paint(cells: P[], erase: boolean, group: string, first: boolean): void;
  /* an eraser stroke's cells with the editor's eraser */
  erase(cells: P[], stroke: { group: string; done: Set<string> }): void;
  eraseSize: number;
  setEraseSize(n: number): void;
  undo(): void;
  redo(): void;
  canUndo: boolean;
  canRedo: boolean;
  tile: string;
  pickTile(ch: string): void;
  recent: string[];
  tileIcon(ch: string, big?: boolean): ReactNode;
  sym(): Sym;
  /* the editor's inspector for one cell; picking: it waits for a map click (a portal's exit, a button's link) */
  inspector(at: P, close: () => void): ReactNode;
  picking: boolean;
  finishPick(p: P): void;
  say(text: string, err?: boolean): void;
  /* the editor's layer name when the map has floors (edits go to the floor open in the editor) */
  layerName: string | null;
}

type LTool = 'paint' | 'erase' | 'obj' | 'pick';
type World = (clientX: number, clientY: number) => { x: number; y: number };
const TOOLS: [LTool, string, (p: { size?: number }) => ReactNode][] = [
  ['paint', 'Paint', I.IPaint],
  ['erase', 'Erase', I.IEraser],
  ['obj', 'Objects', ({ size }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><rect x="4" y="4" width="7" height="7" rx="1.5" /><circle cx="16.5" cy="16.5" r="3.5" /><path d="M14 4.5h6v6" /></svg>],
  ['pick', 'Pick', I.IPointer],
];
/* the palette sections live edit offers (mode pieces, contraptions and free objects have their own tools) */
const SECTIONS = PAL_SECTIONS.filter((s) => s.groups.length > 0);
const BY_GROUP: Record<string, string[]> = (() => {
  const out: Record<string, string[]> = {};
  for (const [ch, v] of Object.entries(LEGEND)) (out[v.group] ??= []).push(ch);
  return out;
})();
const SIZES = [1, 2, 3, 5];
/* hover tips (editorTips.tsx) */
const TOOL_TIPS: Record<LTool, string> = {
  paint: 'Paint: click or drag to lay the picked piece while you play. Right-click erases.', erase: 'Erase: click or drag to clear tiles back to floor.',
  obj: 'Objects: place and change free objects (bumpers, fans, springs...) while you play.', pick: 'Pick: click a tile or object to see and change its settings.',
};
const tileTip = (ch: string) => (LEGEND[ch] ? `${LEGEND[ch].name.split(';')[0]}: ${LEGEND[ch].tip.charAt(0).toLowerCase()}${LEGEND[ch].tip.slice(1)}` : '');
/* the tool and section last used, kept across a Restart (which makes a new game page) */
const last: { tool: LTool; sec: string | null } = { tool: 'paint', sec: null };
/* text boxes keep their keys */
const typingIn = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (el?.tagName === 'INPUT' && /^(checkbox|radio|range|color|button|submit|reset)$/.test((el as HTMLInputElement).type)) return false;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

export function LiveEdit({ host, world, onClose, problem }: { host: LiveHost; world: () => World | null; onClose: () => void; problem?: string }) {
  const hostRef = useRef(host);
  hostRef.current = host;
  const [tool, setTool] = useState<LTool>(last.tool);
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const [sec, setSec] = useState(() => last.sec ?? SECTIONS.find((s) => s.groups.includes(LEGEND[host.tile]?.group ?? ''))?.id ?? SECTIONS[0].id);
  last.tool = tool;
  last.sec = sec;
  const [picked, setPicked] = useState<P | null>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  /* CSS px per tile on the field now (the object tool's hit sizes), 0 in a 3D view */
  const scale = useRef(24);
  const objs = useMemo(
    () =>
      new ObjTool({
        def: () => hostRef.current.defNow(),
        commit: (n, g) => hostRef.current.commit(n, g),
        say: (t, e) => hostRef.current.say(t, e),
        redraw: () => {},
        sym: () => hostRef.current.sym(),
        scale: () => scale.current || 24,
      }),
    [],
  );
  const [, force] = useState(0);
  useEffect(() => objs.on(() => force((n) => n + 1)), [objs]);
  useEffect(() => {
    if (tool !== 'obj') objs.arm(null);
    if (tool !== 'pick') setPicked(null);
  }, [tool, objs]);

  /* ---------- the field: where the pointer is, and the strokes ---------- */
  const hover = useRef<{ x: number; y: number } | null>(null);
  const stroke = useRef<{ group: string; last: P; erase: boolean; done: Set<string> } | null>(null);
  const strokeN = useRef(0);
  const at = (e: { clientX: number; clientY: number }) => world()?.(e.clientX, e.clientY) ?? null;
  const cellOf = (q: { x: number; y: number }): P | null => {
    const { w, h } = mapSize(hostRef.current.defNow());
    const p: P = [Math.floor(q.x), Math.floor(q.y)];
    return p[0] >= 0 && p[1] >= 0 && p[0] < w && p[1] < h ? p : null;
  };
  const mods = (e: React.PointerEvent) => ({ shiftKey: e.shiftKey, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, button: e.button });
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const q = at(e);
    if (!q) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    const t = toolRef.current, h = hostRef.current;
    if (t === 'obj') return objs.onDown([q.x, q.y], mods(e));
    const p = cellOf(q);
    if (!p) return;
    if (t === 'pick') {
      if (h.picking) return h.finishPick(p);
      const o = objs.hit([q.x, q.y]);
      if (o) {
        setTool('obj');
        /* (after the tool switch disarms it) */
        queueMicrotask(() => objs.select([o.id]));
        return;
      }
      return setPicked(p);
    }
    const group = `live-${t}-${++strokeN.current}`;
    stroke.current = { group, last: p, erase: t === 'erase' || e.button === 2, done: new Set() };
    if (t === 'erase') h.erase([p], stroke.current);
    else h.paint([p], e.button === 2, group, true);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const q = at(e);
    hover.current = q;
    if (!q) return;
    if (toolRef.current === 'obj') return objs.onMove([q.x, q.y], mods(e));
    const s = stroke.current, p = cellOf(q);
    if (!s || !p || (p[0] === s.last[0] && p[1] === s.last[1])) return;
    const cells = lineCells(s.last, p).slice(1);
    s.last = p;
    if (toolRef.current === 'erase') hostRef.current.erase(cells, s);
    else hostRef.current.paint(cells, s.erase, s.group, false);
  };
  const up = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const q = at(e);
    if (toolRef.current === 'obj' && q) objs.onUp([q.x, q.y], mods(e));
    stroke.current = null;
  };

  /* ---------- the overlay drawing: in the game's camera, each frame ---------- */
  useLayoutEffect(() => {
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const c = cv.current, f = world();
      if (!c || !f) return;
      const r = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
      if (c.width !== W || c.height !== H) {
        c.width = W;
        c.height = H;
      }
      const g = c.getContext('2d')!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      /* the camera as an affine map, from three points (a 3D view isn't one: nothing drawn, clicks still map) */
      const o = f(r.left, r.top), a = f(r.left + 100, r.top), b = f(r.left, r.top + 100);
      const S = 100 / (a.x - o.x || 1);
      const flat = Math.abs(a.y - o.y) < 1e-3 && Math.abs(b.x - o.x) < 1e-3 && Math.abs(100 / (b.y - o.y || 1) - S) < S * 0.01;
      scale.current = flat ? S : 0;
      if (!flat || !(S > 0)) return;
      g.setTransform(S * dpr, 0, 0, S * dpr, -o.x * S * dpr, -o.y * S * dpr);
      const px = 1 / S, h = hostRef.current, d = h.defNow(), t = toolRef.current;
      const { w: mw, h: mh } = mapSize(d);
      /* the map's edge, faint */
      g.strokeStyle = 'rgba(255,255,255,0.18)';
      g.lineWidth = px;
      g.setLineDash([4 * px, 4 * px]);
      g.strokeRect(0, 0, mw, mh);
      g.setLineDash([]);
      if (t === 'obj') drawObjOverlay(g, px, d, objs);
      const box = (p: P, n: number, color: string, fill: string) => {
        const x0 = p[0] - Math.floor((n - 1) / 2), y0 = p[1] - Math.floor((n - 1) / 2);
        g.fillStyle = fill;
        g.fillRect(x0, y0, n, n);
        g.strokeStyle = color;
        g.lineWidth = 2 * px;
        g.strokeRect(x0 + px, y0 + px, n - 2 * px, n - 2 * px);
      };
      if (picked) box(picked, 1, 'rgba(255,210,63,1)', 'rgba(255,210,63,0.12)');
      const q = hover.current, p = q && cellOf(q);
      if (p && t !== 'obj') box(p, t === 'erase' ? h.eraseSize : 1, t === 'erase' ? 'rgba(255,107,129,0.95)' : 'rgba(255,255,255,0.9)', t === 'erase' ? 'rgba(255,107,129,0.14)' : 'rgba(255,255,255,0.08)');
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [picked, objs]);

  /* (scripts/live-edit-e2e.mjs: the CSS point on screen of a map point, 2D views) */
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { __liveEdit?: unknown };
    w.__liveEdit = {
      screen: (x: number, y: number) => {
        const f = world(), c = cv.current;
        if (!f || !c) return null;
        const r = c.getBoundingClientRect(), o = f(r.left, r.top), a = f(r.left + 100, r.top);
        const S = 100 / (a.x - o.x);
        return { x: r.left + (x - o.x) * S, y: r.top + (y - o.y) * S };
      },
    };
    return () => void delete w.__liveEdit;
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, []);

  /* ---------- keys while it's open: undo and redo, Delete for objects, Esc steps back ---------- */
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (typingIn(e.target)) return;
      const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
      const eat = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      if (mod && k === 'z') {
        eat();
        return e.shiftKey ? hostRef.current.redo() : hostRef.current.undo();
      }
      if (mod && k === 'y') {
        eat();
        return hostRef.current.redo();
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && toolRef.current === 'obj' && objs.sel.length) {
        eat();
        return objs.remove();
      }
      if (e.key === 'Escape') {
        if (toolRef.current === 'obj' && (objs.kind || objs.sel.length)) {
          eat();
          return objs.kind ? objs.arm(null) : objs.select([]);
        }
        if (picked) {
          eat();
          return setPicked(null);
        }
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [objs, picked]);

  const tiles = sectionTiles(sec, BY_GROUP);
  const d = host.def;
  return (
    <div className="le-root" data-testid="live-edit">
      <canvas
        ref={cv}
        className={`le-field le-${tool}`}
        data-testid="live-field"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={() => (hover.current = null)}
        onContextMenu={(e) => e.preventDefault()}
      />
      {/* (mousedown kept from buttons: they never take focus, so Space and the arrows stay the ball's) */}
      <aside className="le-panel" aria-label="Live edit" onMouseDown={(e) => !typingIn(e.target) && e.preventDefault()} onPointerDown={(e) => e.stopPropagation()}>
        <div className="le-head">
          <b>Live edit</b>
          {host.layerName && <span className="le-floor muted small">{host.layerName}</span>}
          <span className="le-grow" />
          <button className="le-ib" aria-label="Undo" data-tip="Undo · Ctrl+Z" data-testid="live-undo" disabled={!host.canUndo} onClick={host.undo}><I.IUndo size={17} /></button>
          <button className="le-ib" aria-label="Redo" data-tip="Redo · Ctrl+Shift+Z" data-testid="live-redo" disabled={!host.canRedo} onClick={host.redo}><I.IRedo size={17} /></button>
          <button className="le-ib" aria-label="Close live edit" data-tip="Close · L" data-testid="live-close" onClick={onClose}><I.IClose size={17} /></button>
        </div>
        <div className="le-tools" role="radiogroup" aria-label="Tool">
          {TOOLS.map(([t, label, Icon]) => (
            <button key={t} role="radio" aria-checked={tool === t} className={tool === t ? 'on' : ''} data-live-tool={t} data-tip={TOOL_TIPS[t]} onClick={() => setTool(t)}>
              <Icon size={17} />
              <span>{label}</span>
            </button>
          ))}
        </div>
        {problem && <p className="le-problem" role="status">{problem}</p>}
        <div className="le-body">
          {tool === 'paint' && (
            <>
              <div className="le-current">
                {host.tileIcon(host.tile, true)}
                <div>
                  <b>{(LEGEND[host.tile]?.name ?? 'Wall').split(';')[0]}</b>
                  <span className="muted small">Right-click erases</span>
                </div>
              </div>
              {host.recent.length > 1 && (
                <div className="le-tiles le-recent" aria-label="Recent pieces">
                  {host.recent.map((ch) => (
                    <button key={ch} className={host.tile === ch ? 'on' : ''} aria-label={LEGEND[ch]?.name} data-tip={tileTip(ch)} onClick={() => host.pickTile(ch)}>{host.tileIcon(ch)}</button>
                  ))}
                </div>
              )}
              <div className="le-secs" role="tablist" aria-label="Sections">
                {SECTIONS.map((s) => (
                  <button key={s.id} role="tab" aria-selected={sec === s.id} className={sec === s.id ? 'on' : ''} data-tip={PAL_TAB_TIPS[s.id] ?? `${s.name}: its pieces`} onClick={() => setSec(s.id)}>{s.name}</button>
                ))}
              </div>
              <div className="le-tiles" data-testid="live-tiles">
                {tiles.map((ch) => (
                  <button key={ch} className={host.tile === ch ? 'on' : ''} aria-label={LEGEND[ch]?.name} data-tip={tileTip(ch)} data-tile={ch} onClick={() => host.pickTile(ch)}>{host.tileIcon(ch)}</button>
                ))}
              </div>
            </>
          )}
          {tool === 'erase' && (
            <div className="le-current">
              <span className="le-ico"><I.IEraser size={24} /></span>
              <div>
                <b>Eraser</b>
                <div className="le-seg" role="group" aria-label="Brush size">
                  {SIZES.map((n) => (
                    <button key={n} className={host.eraseSize === n ? 'on' : ''} aria-pressed={host.eraseSize === n} data-tip={`Erases ${n} ${n === 1 ? 'tile' : 'tiles'} across, back to floor.`} onClick={() => host.setEraseSize(n)}>{n}</button>
                  ))}
                </div>
              </div>
            </div>
          )}
          {tool === 'obj' && <ObjPanel tool={objs} def={d} />}
          {tool === 'pick' && (picked ? <div className="le-insp">{host.inspector(picked, () => setPicked(null))}</div> : <p className="muted small le-hint">Click a tile or an object to see its settings.</p>)}
        </div>
        <p className="le-foot muted small">Keys drive the ball · <kbd>M</kbd> whole map</p>
      </aside>
    </div>
  );
}
