import { useEffect, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { WALL_TEXTURES, WALL_TRIMS, parseStyle, styleStr, trimStr } from '../../shared/wallShapes';
import { isWallTile } from './shapeOps';

type P = [number, number];
export type WallKind = 'outer' | 'inner' | 'all';
const key = (x: number, y: number) => `${x},${y}`;

/* The wall cells of one kind, top row first. */
export function wallCells(def: Pick<MapDef, 'tiles'>, kind: WallKind): P[] {
  const h = def.tiles.length, w = Math.max(0, ...def.tiles.map((r) => r.length));
  const ch = (x: number, y: number) => def.tiles[y]?.[x];
  /* outside: background space joined to the map's edge (a map drawn inside a void has its outside there) */
  const out = new Uint8Array(w * h);
  const stack: P[] = [];
  for (let x = 0; x < w; x++) stack.push([x, 0], [x, h - 1]);
  for (let y = 0; y < h; y++) stack.push([0, y], [w - 1, y]);
  while (stack.length) {
    const [x, y] = stack.pop()!;
    if (x < 0 || y < 0 || x >= w || y >= h || out[y * w + x]) continue;
    const c = ch(x, y);
    if (c !== ' ' && c !== undefined) continue;
    out[y * w + x] = 1;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  const outside = (x: number, y: number) => x < 0 || y < 0 || x >= w || y >= h || ch(x, y) === undefined || out[y * w + x] === 1;
  const cells: P[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!isWallTile(ch(x, y))) continue;
    if (kind === 'all') { cells.push([x, y]); continue; }
    let touches = false;
    for (let dy = -1; dy <= 1 && !touches; dy++) for (let dx = -1; dx <= 1 && !touches; dx++) if ((dx || dy) && outside(x + dx, y + dy)) touches = true;
    if (touches === (kind === 'outer')) cells.push([x, y]);
  }
  return cells;
}
export const WALL_KIND_NAME: Record<WallKind, string> = { outer: 'outer walls', inner: 'inner walls', all: 'walls' };

/* Texture and trim on many wall cells: undefined leaves that half as it is, null clears it. A cell's own side trims
   and its trim's width and colour (when the trim stays) are kept. One new map, so one undo. */
export function setWallStyle(def: MapDef, cells: P[], patch: { tex?: string | null; trim?: string | null }): MapDef {
  const rec = { ...(def.wallStyle ?? {}) };
  let changed = false;
  for (const [x, y] of cells) {
    if (!isWallTile(def.tiles[y]?.[x])) continue;
    const k = key(x, y);
    const st = parseStyle(rec[k]);
    const tex = patch.tex === undefined ? st.tex : patch.tex ?? undefined;
    const trim = patch.trim === undefined ? trimStr(st.spec) : patch.trim === null ? undefined : st.spec?.id === patch.trim ? trimStr(st.spec) : patch.trim;
    const v = styleStr(tex, trim, st.edges);
    if (rec[k] === v || (!v && !(k in rec))) continue;
    if (v) rec[k] = v;
    else delete rec[k];
    changed = true;
  }
  return changed ? { ...def, wallStyle: Object.keys(rec).length ? rec : undefined } : def;
}

/* the texture and trim the wall cells share ('' none, null mixed), and how many walls there are */
export function styleSummary(def: MapDef, cells: P[]): { n: number; tex: string | null; trim: string | null } {
  let n = 0, tex: string | null | undefined, trim: string | null | undefined;
  for (const [x, y] of cells) {
    if (!isWallTile(def.tiles[y]?.[x])) continue;
    n++;
    const st = parseStyle(def.wallStyle?.[key(x, y)]);
    const t = st.tex ?? '', r = st.trim ?? '';
    tex = tex === undefined ? t : tex === t ? t : null;
    trim = trim === undefined ? r : trim === r ? r : null;
  }
  return { n, tex: tex ?? null, trim: trim ?? null };
}

/* The inspector's Wall style block for a selection with walls in it: texture and trim for all of them. */
export function WallStyleBlock({ def, cells, onChange }: { def: MapDef; cells: P[]; onChange(next: MapDef): void }) {
  const { n, tex, trim } = styleSummary(def, cells);
  if (!n) return null;
  return (
    <div className="tbe-insp-block tbe-insp-wallstyle" data-testid="insp-wallstyle">
      <h4>Wall style {(tex === null || trim === null) && <span className="muted small">Mixed</span>}</h4>
      <div className="tbe-insp-pair">
        <label>
          <span className="muted small">Texture</span>
          <select className="tbe-insp-select" value={tex ?? 'mixed'} aria-label="Texture" data-testid="bulk-tex" data-tip="Texture for every picked wall. Looks only." onChange={(e) => onChange(setWallStyle(def, cells, { tex: e.target.value || null }))}>
            {tex === null && <option value="mixed" disabled>Mixed</option>}
            <option value="">None</option>
            {WALL_TEXTURES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label>
          <span className="muted small">Trim</span>
          <select className="tbe-insp-select" value={trim ?? 'mixed'} aria-label="Trim" data-testid="bulk-trim" data-tip="A band along the edges of every picked wall. Looks only." onChange={(e) => onChange(setWallStyle(def, cells, { trim: e.target.value || null }))}>
            {trim === null && <option value="mixed" disabled>Mixed</option>}
            <option value="">None</option>
            {WALL_TRIMS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
      </div>
    </div>
  );
}

/* The quick selections, under a picked wall's (or a selection's) header: outer, inner, all walls, all like this. */
export function WallQuickSelect({ def, onSelect, onLike }: { def: MapDef; onSelect(kind: WallKind): void; onLike?(): void }) {
  const [counts, setCounts] = useState<Record<WallKind, number> | null>(null);
  /* (counted after paint, off the click: a big map is a few ms) */
  useEffect(() => {
    const t = setTimeout(() => setCounts({ outer: wallCells(def, 'outer').length, inner: wallCells(def, 'inner').length, all: wallCells(def, 'all').length }), 0);
    return () => clearTimeout(t);
  }, [def.tiles]); // eslint-disable-line react-hooks/exhaustive-deps
  const btn = (k: WallKind, label: string, tip: string) => (
    <button key={k} className="btn sm ghost" data-wallsel={k} disabled={counts?.[k] === 0} data-tip={tip} onClick={() => onSelect(k)}>
      {label}{counts && <em>{counts[k]}</em>}
    </button>
  );
  return (
    <div className="tbe-insp-block tbe-quicksel" data-testid="quick-select">
      <h4>Select</h4>
      <div className="tbe-quicksel-btns">
        {btn('outer', 'Outer walls', 'Every wall touching the outside of the map: its border, corners included')}
        {btn('inner', 'Inner walls', 'Every wall that isn’t on the outside')}
        {btn('all', 'All walls', 'Every wall cell on this floor')}
        {onLike && <button className="btn sm ghost" data-wallsel="like" data-tip="Every tile of this kind and material (Ctrl+Shift+A)" onClick={onLike}>All like this</button>}
      </div>
    </div>
  );
}
