/* The editor's wall tools: the Shapes and Wall style palette sections and the shape and style brushes, with their
   overlay on the map. Editor.tsx wires them in; the edits themselves are pure functions in shapeOps.ts. The Draw wall
   tool is cadTool.tsx. */
import { memo } from 'react';
import type { MapDef } from '../../shared/map';
import { PIECE_LIST, WALL_TEXTURES, WALL_TRIMS, normRot, pieceGeom, pieceSize } from '../../shared/wallShapes';
import { texBase } from '../game/wallDeco';
import { mirrorShape, paintStyle, pieceAtCell, placeShape, removeShapesAt, wallArea } from './shapeOps';
import { findPresets } from '../../shared/cadPresets';
import { PresetIcon } from './presetIcon';

type P = [number, number];
type Sym = 'none' | 'mirror' | 'rotate';

/* what the brush tools put down instead of a tile: a curved piece (turned), or a wall style */
/* (a style brush with edge on puts its trim on one side of a wall: the side you click nearest) */
export type WallBrush = { k: 'shape'; id: string; rot: number } | { k: 'style'; tex?: string; trim?: string; edge?: boolean };

/* ---------- previews ---------- */

/* a piece drawn small, as an icon */
export const ShapeIcon = memo(function ShapeIcon({ id, rot = 0, size = 24 }: { id: string; rot?: number; size?: number }) {
  const { w, h } = pieceSize(id, rot);
  const s = Math.max(w, h);
  const d = pieceGeom(id, rot).map((poly) => `M${poly.map((p) => `${p[0].toFixed(3)} ${p[1].toFixed(3)}`).join('L')}Z`).join('');
  return (
    <svg width={size} height={size} style={{ maxWidth: '100%', height: 'auto' }} viewBox={`${(w - s) / 2 - 0.15} ${(h - s) / 2 - 0.15} ${s + 0.3} ${s + 0.3}`} aria-hidden="true">
      <rect x={0} y={0} width={w} height={h} fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.18)" strokeWidth={0.04} />
      <path d={d} fill="#6a7aa0" stroke="#c8d3ef" strokeWidth={0.06} strokeLinejoin="round" />
    </svg>
  );
});

/* ---------- palette ---------- */

export function WallPalette(p: { brush: WallBrush | null; setBrush: (b: WallBrush | null) => void; drawing: boolean; onDraw: () => void; filter?: string; onPreset?: (id: string) => void }) {
  const q = (p.filter ?? '').trim().toLowerCase();
  const presets = findPresets(q);
  const pieces = PIECE_LIST.filter((d) => !q || d.name.toLowerCase().includes(q) || 'shapes curved round wall'.includes(q));
  const style = p.brush?.k === 'style' ? p.brush : null;
  const setStyle = (tex?: string, trim?: string, edge = style?.edge) => p.setBrush({ k: 'style', tex, trim, ...(edge ? { edge: true } : {}) });
  const showStyle = !q || 'wall style texture trim border'.includes(q) || WALL_TEXTURES.some((t) => t.name.toLowerCase().includes(q));
  return (
    <>
      {(pieces.length > 0 || !q) && (
        <div className="tbe-group tbe-shapes">
          <h3>Shapes</h3>
          <div className="tbe-shapegrid">
            {pieces.map((d) => {
              const on = p.brush?.k === 'shape' && p.brush.id === d.id;
              const rot = on && p.brush?.k === 'shape' ? p.brush.rot : 0;
              return (
                <button
                  key={d.id}
                  className={`tbe-shape${on ? ' on' : ''}`}
                  aria-pressed={on}
                  data-tip={`${d.name} (${pieceSize(d.id, rot).w}×${pieceSize(d.id, rot).h} tiles). ${d.tip}${d.rots > 1 ? ' R turns it.' : ''} Click the map to put it down; right-click removes one.`}
                  aria-label={d.name}
                  data-shape={d.id}
                  onClick={() => p.setBrush(on ? null : { k: 'shape', id: d.id, rot: 0 })}
                >
                  <ShapeIcon id={d.id} rot={rot} />
                </button>
              );
            })}
            <button className={`tbe-shape tbe-drawbtn${p.drawing ? ' on' : ''}`} aria-pressed={p.drawing} data-tip="Draw wall: walls of any shape, off the grid. Pen, curves, shapes, text, booleans and modifiers · D" aria-label="Draw wall" data-shape="draw" onClick={p.onDraw}>
              <IDraw size={22} />
            </button>
          </div>
        </div>
      )}
      {showStyle && (
        <div className="tbe-group tbe-wallstyle">
          <h3>Wall style</h3>
          <div className="tbe-swatches" role="group" aria-label="Wall texture">
            <button className={style && !style.tex ? 'on' : ''} data-tip="Paint walls with no texture: their plain colour. Click or drag over walls." aria-label="No texture" onClick={() => setStyle(undefined, style?.trim)}>
              <span className="tbe-sw tbe-sw-none" />
            </button>
            {WALL_TEXTURES.map((t) => (
              <button key={t.id} className={style?.tex === t.id ? 'on' : ''} data-tip={`${t.name} texture: click or drag over walls to paint it${'big' in t ? '; the pattern runs across big walls' : ''}. Looks only: walls play the same.`} aria-label={t.name} data-tex={t.id} onClick={() => setStyle(t.id, style?.trim)}>
                <span className="tbe-sw" style={{ background: texBase(t.id) }} />
              </button>
            ))}
          </div>
          <div className="tbe-insp-seg tbe-trims" role="group" aria-label="Wall trim">
            <button className={style && !style.trim ? 'on' : ''} data-tip="Paint walls with no trim along their edges." onClick={() => setStyle(style?.tex, undefined)}>No trim</button>
            {WALL_TRIMS.map((t) => (
              <button key={t.id} className={style?.trim?.split(':')[0] === t.id ? 'on' : ''} data-trim={t.id} data-tip={`${t.name}: a band along the edges of the walls you paint. Looks only.`} onClick={() => setStyle(style?.tex, t.id)}>{t.name}</button>
            ))}
          </div>
          <label className="small tbe-edgeonly" data-tip="Click near one side of a wall to give just that side this trim. Right-click puts that side back to the wall's own.">
            <input type="checkbox" checked={!!style?.edge} onChange={(e) => setStyle(style?.tex, style?.trim, e.target.checked)} data-testid="trim-edge" /> One side at a time
          </label>
        </div>
      )}
      {p.onPreset && presets.length > 0 && (
        <div className="tbe-group tbe-shapes">
          <h3>Wall pieces</h3>
          <div className="tbe-shapegrid">
            {presets.map((d) => (
              <button key={d.id} className="tbe-shape" data-tip={`${d.name}: a ready-made wall piece. Click it to switch to Draw wall with it, then click or drag a box on the map; its settings stay editable.`} aria-label={d.name} data-preset={d.id} onClick={() => p.onPreset!(d.id)}>
                <PresetIcon id={d.id} />
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

export function IDraw({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 17c3-6 6 2 9-4s5-6 9-4" />
      <circle cx="3" cy="17" r="1.6" fill="currentColor" />
      <circle cx="21" cy="9" r="1.6" fill="currentColor" />
    </svg>
  );
}

/* ---------- brushes on the map ---------- */

/* A click or drag with a wall brush. Returns the new map (or the old one when nothing changes). */
export function brushAt(def: MapDef, b: WallBrush, cells: P[], erase: boolean, sym: Sym, mat: string): MapDef {
  const mw = Math.max(0, ...def.tiles.map((r) => r.length)), mh = def.tiles.length;
  if (b.k === 'shape') {
    const at = cells[0];
    if (!at) return def;
    if (erase) {
      const pc = pieceAtCell(def, at);
      return pc ? removeShapesAt(def, [at]) : def;
    }
    let next = placeShape(def, at, b.id, b.rot, mat) ?? def;
    if (sym !== 'none') {
      const mm = mirrorShape(sym, mw, mh, at, b.id, normRot(b.id, b.rot));
      if (mm.at[0] !== at[0] || mm.at[1] !== at[1] || mm.rot !== normRot(b.id, b.rot)) next = placeShape(next, mm.at, b.id, mm.rot, mat) ?? next;
    }
    return next;
  }
  const all = [...cells];
  if (sym === 'mirror') for (const [x, y] of cells) all.push([mw - 1 - x, y]);
  if (sym === 'rotate') for (const [x, y] of cells) all.push([mw - 1 - x, mh - 1 - y]);
  return erase ? paintStyle(def, all) : paintStyle(def, all, b.tex, b.trim);
}
/* a style fill: the whole connected wall */
export const brushFill = (def: MapDef, b: WallBrush, at: P, erase: boolean, sym: Sym, mat: string) => brushAt(def, b, b.k === 'style' ? wallArea(def, at) : [at], erase, sym, mat);

/* The brush's ghost over the map (tile units). The Draw wall tool draws its own (cadTool.tsx). */
export function drawWallOverlay(g: CanvasRenderingContext2D, px: number, o: { def: MapDef; brush: WallBrush | null; hover: P | null; draw?: null }) {
  const { def, brush, hover } = o;
  g.save();
  g.setLineDash([]);
  if (brush?.k === 'shape' && hover) {
    const { w, h } = pieceSize(brush.id, brush.rot);
    const mw = Math.max(0, ...def.tiles.map((r) => r.length)), mh = def.tiles.length;
    const fits = hover[0] + w <= mw && hover[1] + h <= mh;
    g.fillStyle = fits ? 'rgba(200,220,255,0.45)' : 'rgba(255,90,90,0.4)';
    g.strokeStyle = fits ? 'rgba(255,255,255,0.95)' : 'rgba(255,120,120,0.95)';
    g.lineWidth = 2 * px;
    g.beginPath();
    for (const poly of pieceGeom(brush.id, brush.rot)) {
      g.moveTo(hover[0] + poly[0][0], hover[1] + poly[0][1]);
      for (const q of poly.slice(1)) g.lineTo(hover[0] + q[0], hover[1] + q[1]);
      g.closePath();
    }
    g.fill();
    g.stroke();
    g.setLineDash([4 * px, 3 * px]);
    g.lineWidth = px;
    g.strokeRect(hover[0], hover[1], w, h);
  }
  g.restore();
}
