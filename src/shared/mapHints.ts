import { ART_LAYERS_MAX, ART_Q, decPts, encPts, type ArtItem, type ArtLayer, type MapArt, type Pt } from './mapArt';

export const HINT_LAYER = 'hints';
export const HINT_ARROWS_MAX = 60, HINT_MARKS_MAX = 40, HINT_LINES_MAX = 20, HINT_LINE_PTS = 40;
/* pieces that bob at most (the first ones; the rest are drawn still): each is drawn every frame on Medium and High */
const HINT_BOB_MAX = 16;
/* sizes: an arrow's length, a mark's height and a line's width, in tiles (small, medium, large) */
export const HINT_SIZES = [0.8, 1.3, 2] as const;
export const HINT_LINE_W = [0.1, 0.16, 0.24] as const;
/* plain colours that read on light and dark floors with the dark outline; none is a team colour */
export const HINT_COLORS = ['#f4f6fa', '#ffd23f', '#ff9a3c', '#5fd27a', '#b48cff'] as const;
export const HINT_OUTLINE = '#141824';
export const HINT_MARKS = ['!', '?', 'x', 'ok', 'dot', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
export type HintMark = (typeof HINT_MARKS)[number];
export type HintSize = 0 | 1 | 2;
export type HintDash = 'dash' | 'dots';

/* a hint as the drawing and the editor use it; x, y in tiles */
export interface HintPiece { k: 'arrow' | 'mark'; s: string; x: number; y: number; dir: number; size: HintSize; col: number; bob: boolean }
export interface HintLine { k: 'line'; pts: Pt[]; dash: HintDash; head: boolean; size: HintSize; col: number }
export type Hint = HintPiece | HintLine;
export interface Hints { pieces: HintPiece[]; lines: HintLine[] }

const isMark = (s: unknown): s is HintMark => (HINT_MARKS as readonly unknown[]).includes(s);
const colOf = (c: unknown) => Math.max(0, (HINT_COLORS as readonly unknown[]).indexOf(typeof c === 'string' ? c.toLowerCase() : c));
const sizeOf = (z: unknown): HintSize => (z === 1 ? 0 : z === 3 ? 2 : 1);
export const hintLayerOf = (art: { layers?: unknown } | null | undefined): ArtLayer | undefined =>
  Array.isArray(art?.layers) ? (art!.layers as ArtLayer[]).find((L) => L && L.id === HINT_LAYER) : undefined;
/* what kind of hint an art item is, or null when it isn't one */
function hintKind(it: Pick<ArtItem, 'txt'> | null | undefined): 'arrow' | 'mark' | 'line' | null {
  const t = it?.txt;
  if (!t || t.f !== 'hint') return null;
  return t.s === 'arrow' ? 'arrow' : t.s === 'dash' || t.s === 'dots' ? 'line' : isMark(t.s) ? 'mark' : null;
}
/* one art item as a hint, or null */
function hintOf(it: ArtItem): Hint | null {
  const k = hintKind(it);
  if (!k || !Array.isArray(it.p)) return null;
  const size = sizeOf(it.txt!.z), col = colOf(it.c);
  if (k === 'line') {
    const pts = decPts(it.p).map(([x, y]) => [x + it.x / ART_Q, y + it.y / ART_Q] as Pt);
    return pts.length >= 2 ? { k, pts, dash: it.txt!.s as HintDash, head: it.ah === 1, size, col } : null;
  }
  const dir = k === 'arrow' ? ((Math.round((it.r ?? 0) / 45) % 8) + 8) % 8 : 0;
  return { k, s: it.txt!.s, x: it.x / ART_Q, y: it.y / ART_Q, dir, size, col, bob: it.sm === 1 };
}
/* a hint as the art item it is stored as (keys in the order mapArt.ts cleanItem writes them, so the server's cleaning
   gives the same bytes back) */
function hintItem(h: Hint): ArtItem {
  const c = HINT_COLORS[h.col] ?? HINT_COLORS[0];
  if (h.k === 'line') {
    const pts = h.pts.slice(0, HINT_LINE_PTS), x0 = Math.round(pts[0][0] * ART_Q), y0 = Math.round(pts[0][1] * ART_Q);
    return { k: 'path', x: x0, y: y0, p: encPts(pts.map(([x, y]) => [x - x0 / ART_Q, y - y0 / ART_Q] as Pt)), ...(h.head ? { ah: 1 as const } : {}), c, txt: { s: h.dash, f: 'hint', z: h.size + 1 } };
  }
  return {
    k: 'path', x: Math.round(h.x * ART_Q), y: Math.round(h.y * ART_Q), p: [0, 0],
    ...(h.k === 'arrow' && h.dir % 8 ? { r: (h.dir % 8) * 45 } : {}), ...(h.bob ? { sm: 1 as const } : {}),
    c, txt: { s: h.k === 'arrow' ? 'arrow' : h.s, f: 'hint', z: h.size + 1 },
  };
}
/* the map's hints, within the caps (the first ones of each kind); null when it has none */
export function hintsOf(art: { layers?: unknown } | null | undefined): Hints | null {
  const L = hintLayerOf(art);
  if (!L || !Array.isArray(L.items) || !L.items.length) return null;
  const pieces: HintPiece[] = [], lines: HintLine[] = [];
  let arrows = 0, marks = 0, bobs = 0;
  for (const it of L.items) {
    const h = it && hintOf(it);
    if (!h) continue;
    if (h.k === 'line') { if (lines.length < HINT_LINES_MAX) lines.push(h); }
    else if (h.k === 'arrow' ? arrows++ < HINT_ARROWS_MAX : marks++ < HINT_MARKS_MAX) pieces.push(h.bob && bobs++ >= HINT_BOB_MAX ? { ...h, bob: false } : h);
  }
  return pieces.length || lines.length ? { pieces, lines } : null;
}
function hintCounts(art: { layers?: unknown } | null | undefined) {
  const n = { arrows: 0, marks: 0, lines: 0, longest: 0 };
  for (const it of hintLayerOf(art)?.items ?? []) {
    const k = hintKind(it);
    if (k === 'arrow') n.arrows++;
    else if (k === 'mark') n.marks++;
    else if (k === 'line') { n.lines++; n.longest = Math.max(n.longest, Math.floor((it.p?.length ?? 0) / 2)); }
  }
  return n;
}
/* why a map's hints can't be published (the editor's Check tab, the server's publish), or null */
export function hintsProblem(art: unknown): string | null {
  if (!art || typeof art !== 'object') return null;
  const n = hintCounts(art as MapArt);
  if (n.arrows > HINT_ARROWS_MAX) return `A map can have ${HINT_ARROWS_MAX} hint arrows at most.`;
  if (n.marks > HINT_MARKS_MAX) return `A map can have ${HINT_MARKS_MAX} hint marks at most.`;
  if (n.lines > HINT_LINES_MAX) return `A map can have ${HINT_LINES_MAX} guide lines at most.`;
  if (n.longest > HINT_LINE_PTS) return `A guide line can have ${HINT_LINE_PTS} points at most.`;
  return null;
}
/* the art with these hints (in the hint layer, last; made when needed, dropped when empty). null: no room for the
   layer (the map's art already has ART_LAYERS_MAX layers). Everything else in the art is kept as it is. */
export function withHints(art: MapArt | undefined, list: readonly Hint[]): MapArt | undefined | null {
  const layers = (art?.layers ?? []).filter((L) => L.id !== HINT_LAYER);
  const old = hintLayerOf(art);
  if (list.length && !old && layers.length >= ART_LAYERS_MAX) return null;
  const items = list.map(hintItem);
  const next: ArtLayer[] = items.length ? [...layers, { id: HINT_LAYER, name: 'Hints', at: 'over', items, hide: 1, lock: 1 }] : layers;
  const out: MapArt = { ...(art ?? {}), layers: next };
  return out.layers.length || out.decor ? out : undefined;
}
/* every hint in order (pieces first, then lines), as the editor edits them */
export function hintList(art: MapArt | undefined): Hint[] {
  const out: Hint[] = [];
  for (const it of hintLayerOf(art)?.items ?? []) { const h = hintOf(it); if (h) out.push(h); }
  return out;
}
/* a hint's box on the map (tiles), for picking and the editor's selection */
export function hintBox(h: Hint): [number, number, number, number] {
  if (h.k === 'line') {
    const w = HINT_LINE_W[h.size] * (h.head ? 3 : 1);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of h.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return [x0 - w, y0 - w, x1 + w, y1 + w];
  }
  const r = HINT_SIZES[h.size] / 2 + 0.06;
  return [h.x - r, h.y - r, h.x + r, h.y + r];
}
/* is a map point (tiles) on the hint, within pad tiles */
export function hintHit(h: Hint, x: number, y: number, pad = 0): boolean {
  if (h.k !== 'line') {
    const b = hintBox(h);
    return x >= b[0] - pad && x <= b[2] + pad && y >= b[1] - pad && y <= b[3] + pad;
  }
  const r = HINT_LINE_W[h.size] / 2 + pad + 0.15;
  for (let i = 1; i < h.pts.length; i++) {
    const [ax, ay] = h.pts[i - 1], [bx, by] = h.pts[i], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const u = L2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0;
    if (Math.hypot(x - ax - u * dx, y - ay - u * dy) <= r) return true;
  }
  return false;
}
/* a hint moved by (dx, dy) tiles */
export const moveHint = (h: Hint, dx: number, dy: number): Hint => (h.k === 'line' ? { ...h, pts: h.pts.map(([x, y]) => [x + dx, y + dy] as Pt) } : { ...h, x: h.x + dx, y: h.y + dy });
/* the eight directions' unit steps (0 up, clockwise) */
export const HINT_DIRS: readonly Pt[] = Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; return [Math.round(Math.sin(a) * 1e6) / 1e6, Math.round(-Math.cos(a) * 1e6) / 1e6] as Pt; });
