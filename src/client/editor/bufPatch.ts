/* Redrawing only what an edit changed. Painting a few cells on a big map used to redraw the editor's whole map picture
   (and the minimap's) on every pointer move; instead the box of changed cells, with a margin for walls, outlines and
   art that reach into their neighbours, is drawn again on its own and pasted over the old picture. Anything else
   changing (shapes, objects, layers, settings) or a cell kind whose look reaches far (water, sand, pits, fields and
   the like: FAR) redraws everything, as before. */
import { PHYS } from '../../shared/constants';
import { LEGEND, blankMap, parseMap, type MapDef, type ParsedMap } from '../../shared/map';
import { drawStatic, type TileRegion } from '../game/render';

/* how far (tiles) an edited cell can change the look of the cells around it */
const PATCH_MARGIN = 3;
/* Cells whose look depends on cells further away than PATCH_MARGIN: any edit touching one redraws the whole picture.
   Every kind that makes a piece when parsed (flags, boosts, portals, lasers, tracks...) is one, since a piece added or
   taken away renumbers the rest and some draw by their number or reach far (a laser's beam, a portal's pair); and
   the kinds below, whose art looks at a wider area (found with scripts/editor-patch-test.mjs). */
const FAR_EXTRA = '';
let far: Set<string> | null = null;
function farSet() {
  if (far) return far;
  far = new Set(FAR_EXTRA);
  for (const c of Object.keys(LEGEND)) {
    try {
      const m = parseMap({ ...blankMap(5, 5), tiles: ['#####', '#...#', `#.${c}.#`, '#...#', '#####'] });
      if (m.features.length || m.wallPieces?.length || m.objFeats || m.cover?.some((v) => v)) far.add(c);
    } catch {
      far.add(c);
    }
  }
  return far;
}

/* The box of tiles that differ between two versions of a map; 'same' when nothing drawn changed; null when something
   other than the tiles and wall materials changed (or a FAR cell did), so the whole picture is redrawn. */
export function changedBox(a: MapDef, b: MapDef): TileRegion | 'same' | null {
  if (a === b) return 'same';
  const FAR = farSet();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x + 1 > x1) x1 = x + 1;
    if (y + 1 > y1) y1 = y + 1;
  };
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof MapDef>;
  for (const k of keys) {
    if (a[k] === b[k]) continue;
    if (k === 'tiles') {
      const ta = a.tiles, tb = b.tiles;
      if (ta.length !== tb.length) return null;
      for (let y = 0; y < ta.length; y++) {
        const ra = ta[y], rb = tb[y];
        if (ra === rb) continue;
        if (ra.length !== rb.length) return null;
        for (let x = 0; x < ra.length; x++) {
          if (ra.charCodeAt(x) === rb.charCodeAt(x)) continue;
          if (FAR.has(ra[x]) || FAR.has(rb[x])) return null;
          add(x, y);
        }
      }
    } else if (k === 'wallMat') {
      const ma = a.wallMat ?? {}, mb = b.wallMat ?? {};
      for (const c of new Set([...Object.keys(ma), ...Object.keys(mb)])) {
        if (ma[c] === mb[c]) continue;
        const [x, y] = c.split(',').map(Number);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        add(x, y);
      }
    } else if (!sameValue(a[k], b[k])) return null;
  }
  return x1 < 0 ? 'same' : { x0, y0, x1, y1 };
}

/* whether a piece drawn over the map art (a flag, a gate, a black hole's reach) can show inside region r, so a patch
   draws it again over the fresh art */
export function featNear(f: ParsedMap['features'][number], r: TileRegion) {
  const reach = f.hole || f.type === 'whitehole' ? (f.holeR ?? PHYS.holeRadius) + 1 : 2;
  return f.cx > r.x0 - reach && f.cx < r.x1 + reach && f.cy > r.y0 - reach && f.cy < r.y1 + reach;
}

/* the same settings by value (an edit tidies links, portals and the like into fresh but equal lists); an empty list or
   object is the same as none */
function sameValue(a: unknown, b: unknown) {
  const empty = (v: unknown) => v === undefined || v === null || (Array.isArray(v) ? !v.length : typeof v === 'object' && !Object.keys(v as object).length);
  if (empty(a) && empty(b)) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

let scratch: HTMLCanvasElement | null = null;
const SCRATCH_MIN = 512;
/* Redraws `box` (grown by PATCH_MARGIN - 1, kept inside the picture's tiles `pic`) of map `m` into canvas `c`, which holds
   tiles pic.x0..pic.x1 × pic.y0..pic.y1 at P px each; `extra` draws more over the static art (tile units). */
export function patchPicture(c: HTMLCanvasElement, pic: TileRegion, P: number, m: ParsedMap, box: TileRegion, clearVoid: boolean, extra?: (g: CanvasRenderingContext2D, r: TileRegion) => void) {
  const r = {
    x0: Math.max(pic.x0, box.x0 - PATCH_MARGIN), y0: Math.max(pic.y0, box.y0 - PATCH_MARGIN),
    x1: Math.min(pic.x1, box.x1 + PATCH_MARGIN), y1: Math.min(pic.y1, box.y1 + PATCH_MARGIN),
  };
  if (r.x1 <= r.x0 || r.y1 <= r.y0) return;
  const t = (scratch ??= document.createElement('canvas'));
  const w = (r.x1 - r.x0) * P, h = (r.y1 - r.y0) * P;
  /* (kept at least as big as a typical map picture, so the browser draws it the same way, on the GPU, and its edges
     come out the same as a full redraw's) */
  if (t.width < w || t.height < h || t.width < SCRATCH_MIN || t.height < SCRATCH_MIN) {
    t.width = Math.max(w, SCRATCH_MIN, t.width);
    t.height = Math.max(h, SCRATCH_MIN, t.height);
  }
  const tg = t.getContext('2d')!;
  tg.setTransform(1, 0, 0, 1, 0, 0);
  tg.clearRect(0, 0, w, h);
  drawStatic(tg, m, P, clearVoid, r);
  if (extra) {
    tg.setTransform(P, 0, 0, P, -r.x0 * P, -r.y0 * P);
    extra(tg, r);
  }
  /* pasted without its outer tile (unless that's the picture's edge): art reaching in from beyond the drawn region is
     missing there */
  const q = { x0: r.x0 > pic.x0 ? r.x0 + 1 : r.x0, y0: r.y0 > pic.y0 ? r.y0 + 1 : r.y0, x1: r.x1 < pic.x1 ? r.x1 - 1 : r.x1, y1: r.y1 < pic.y1 ? r.y1 - 1 : r.y1 };
  const sx = (q.x0 - r.x0) * P, sy = (q.y0 - r.y0) * P, qw = (q.x1 - q.x0) * P, qh = (q.y1 - q.y0) * P;
  const dx = (q.x0 - pic.x0) * P, dy = (q.y0 - pic.y0) * P;
  const g = c.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(dx, dy, qw, qh);
  g.drawImage(t, sx, sy, qw, qh, dx, dy, qw, qh);
}
