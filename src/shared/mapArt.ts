
import { MAP_IMG_BYTES, MAP_IMG_MAX, imageIdsOf, imgBytesOf, isImgId } from './mapImages';

/* the Map art tool and its showcase, Try new stuff row and Learn card (off keeps all of them out; maps that already
   have art still draw it) */
export const MAP_ART_ON = true;

export const ART_Q = 32;
export const ART_MAX_BYTES = 200_000;
export const ART_WARN_BYTES = 160_000;
export const ART_LAYERS_MAX = 8;
export const ART_ITEMS_MAX = 3000;
const ART_ITEM_PTS = 4000;
export const ART_ANIM_MAX = 40;
/* a sky layer's opacity at most, so the game under it stays readable; new sky layers start at ART_SKY_DEFAULT */
export const ART_SKY_MAX = 0.6;
const ART_SKY_DEFAULT = 0.35;

export const ART_BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'add'] as const;
export type ArtBlend = (typeof ART_BLENDS)[number];
export const ART_PLACES = ['under', 'over', 'sky'] as const;
export type ArtPlace = (typeof ART_PLACES)[number];
export const ART_ANIMS = ['pulse', 'scroll', 'cycle', 'sparkle'] as const;
export type ArtAnim = (typeof ART_ANIMS)[number];
export const ART_PATTERNS = ['stripes', 'dots', 'noise'] as const;
type ArtPattern = (typeof ART_PATTERNS)[number];
export const PLACE_LABEL: Record<ArtPlace, string> = { under: 'Floor', over: 'Over pieces', sky: 'Sky' };
export const PLACE_TIP: Record<ArtPlace, string> = {
  under: 'On the floor, under the pieces. Walls cut it off.',
  over: 'Over the pieces, under the balls.',
  sky: 'Over everything, kept faint.',
};
export const BLEND_LABEL: Record<ArtBlend, string> = { normal: 'Normal', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', add: 'Add' };
export const ANIM_LABEL: Record<ArtAnim, string> = { pulse: 'Pulse', scroll: 'Scroll', cycle: 'Color cycle', sparkle: 'Sparkle' };

/* glow, drop shadow and blur (lengths in 1/ART_Q tiles), and a slow animation at speed sp (1 to 5) */
export interface ArtFx { glow?: number; gc?: string; sh?: number; blur?: number; an?: ArtAnim; sp?: number }
/* a fill's gradient (to c2, linear at angle ga or radial) or pattern (in pc, tile size ps) */
export interface ArtPaint { g?: 'lin' | 'rad'; c2?: string; ga?: number; pat?: ArtPattern; pc?: string; ps?: number }
export interface ArtItem {
  k: 'path' | 'rect' | 'ell' | 'img';
  x: number;
  y: number;
  r?: number;
  sx?: number;
  sy?: number;
  p: number[];
  /* path: the point numbers where a new piece starts (after the first), closed pieces, a smooth curve through the
     points (freehand), arrowheads (1 at the end, 2 at the start, 3 both), nonzero fill (else even-odd) */
  s?: number[];
  z?: 1;
  sm?: 1;
  ah?: 1 | 2 | 3;
  nz?: 1;
  /* rect: corner radius */
  cr?: number;
  /* stroke colour and width, fill colour, opacity */
  c?: string;
  w?: number;
  f?: string;
  o?: number;
  fp?: ArtPaint;
  fx?: ArtFx;
  /* an eraser stroke: cuts what's under it in its own layer */
  er?: 1;
  /* text: what was typed, the font and the letter height (tiles), kept so the editor can rebuild it */
  txt?: { s: string; f: string; z: number };
  /* img: the picture's id (shared/mapImages.ts) */
  im?: string;
}
export interface ArtLayer {
  id: string;
  name: string;
  at: ArtPlace;
  fl?: number;
  hide?: 1;
  lock?: 1;
  op?: number;
  bl?: ArtBlend;
  fx?: ArtFx;
  items: ArtItem[];
}
export interface MapArt { layers: ArtLayer[]; decor?: DecorSetting }
export const DECOR_THEMES = ['city', 'garden', 'cave', 'works', 'hall'] as const;
export type DecorItem = [k: string, x: number, y: number, s: number, r: number, b: number, c: number, t?: string];
export const DECOR_ITEMS_MAX = 400, DECOR_Q = 8, DECOR_SCALE = [20, 400] as const, DECOR_TINTS = 6, DECOR_TEXT_MAX = 16;
const DECOR_MODES = ['off', 'mine'] as const;
export type DecorMode = (typeof DECOR_MODES)[number];
export interface DecorSetting { k?: 'auto' | 'off' | (typeof DECOR_THEMES)[number]; d?: number; n?: 1; a?: DecorMode; items?: DecorItem[] }
export const decorModeOf = (d: DecorSetting | undefined): DecorMode => (d?.a === 'mine' ? 'mine' : d?.a !== undefined ? 'off' : d?.items?.length ? 'mine' : 'off');
const dInt = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(lo, Math.min(hi, v))) : dflt);
/* a sign's words: one line, no control or direction characters, DECOR_TEXT_MAX long (the word filter runs on publish) */
export const cleanDecorText = (t: unknown) => (typeof t === 'string' ? t.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g, '').trim().slice(0, DECOR_TEXT_MAX) : '');
function cleanDecorItem(v: unknown, w = 1000, h = 1000): DecorItem | null {
  if (!Array.isArray(v) || typeof v[0] !== 'string' || !/^[a-z][a-z0-9]{1,11}$/.test(v[0])) return null;
  if (typeof v[1] !== 'number' || typeof v[2] !== 'number' || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) return null;
  const it: DecorItem = [v[0], dInt(v[1], 0, w * DECOR_Q, 0), dInt(v[2], 0, h * DECOR_Q, 0), dInt(v[3], DECOR_SCALE[0], DECOR_SCALE[1], 100), ((dInt(v[4], -720, 720, 0) % 360) + 360) % 360, dInt(v[5], 0, 3, 0), dInt(v[6], 0, DECOR_TINTS, 0)];
  const t = cleanDecorText(v[7]);
  if (t) it.push(t);
  return it;
}
export function cleanDecor(v: unknown, w?: number, h?: number): DecorSetting | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>, out: DecorSetting = {};
  if (o.k === 'off' || (DECOR_THEMES as readonly unknown[]).includes(o.k)) out.k = o.k as DecorSetting['k'];
  if (typeof o.d === 'number' && Number.isFinite(o.d) && o.d !== 1) out.d = Math.round(Math.max(0, Math.min(2, o.d)) * 4) / 4;
  if (o.n === 1 || o.n === true) out.n = 1;
  if (o.a !== undefined) out.a = o.a === 'mine' ? 'mine' : 'off';
  if (Array.isArray(o.items)) {
    const items: DecorItem[] = [];
    for (const r of o.items) {
      if (items.length >= DECOR_ITEMS_MAX) break;
      const it = cleanDecorItem(r, w, h);
      if (it) items.push(it);
    }
    if (items.length) out.items = items;
  }
  return Object.keys(out).length ? out : undefined;
}
export const decorItemsOf = (def: { art?: { decor?: DecorSetting } }): DecorItem[] => (Array.isArray(def.art?.decor?.items) ? def.art!.decor!.items! : []);
/* kinds whose shape could pass for a play piece (a painted arrow for a boost, a disc for a bomb or a pickup): never
   within a piece's keep-clear distance (map.ts decorClashes; publish refuses one). Their box in tiles at 100%, centred.
   No kind of the kit is spiked or shaped like a hazard. */
export const DECOR_LOOKALIKE: Record<string, [number, number]> = { arrow: [1.4, 0.9], disc: [1, 1], chevrons: [2, 0.9] };

export type Pt = [number, number];

/* ---------- points ---------- */

export const q = (v: number) => Math.round(v * ART_Q);
export const uq = (v: number) => v / ART_Q;
/* points in tiles (relative to the origin) as an item's p: quantized, steps after the first */
export function encPts(pts: readonly Pt[]): number[] {
  const out: number[] = [];
  let px = 0, py = 0;
  pts.forEach(([x, y], i) => {
    const ix = q(x), iy = q(y);
    if (i) out.push(ix - px, iy - py);
    else out.push(ix, iy);
    px = ix;
    py = iy;
  });
  return out;
}
/* an item's points, in tiles relative to its origin */
export function decPts(p: readonly number[]): Pt[] {
  const out: Pt[] = [];
  let x = 0, y = 0;
  for (let i = 0; i + 1 < p.length; i += 2) {
    x = i ? x + p[i] : p[i];
    y = i ? y + p[i + 1] : p[i + 1];
    out.push([uq(x), uq(y)]);
  }
  return out;
}
/* a path's pieces (each a list of points in tiles, relative to the origin) */
export function pathPieces(it: Pick<ArtItem, 'p' | 's'>): Pt[][] {
  const pts = decPts(it.p);
  const starts = [0, ...(it.s ?? []).filter((n) => n > 0 && n < pts.length), pts.length];
  const out: Pt[][] = [];
  for (let i = 0; i + 1 < starts.length; i++) if (starts[i + 1] > starts[i]) out.push(pts.slice(starts[i], starts[i + 1]));
  return out;
}
/* pieces back into p and s */
export function piecesToP(pieces: readonly Pt[][]): Pick<ArtItem, 'p' | 's'> {
  const flat: Pt[] = [];
  const s: number[] = [];
  for (const pc of pieces) {
    if (!pc.length) continue;
    if (flat.length) s.push(flat.length);
    flat.push(...pc);
  }
  return { p: encPts(flat), ...(s.length ? { s } : {}) };
}

/* ---------- transforms ---------- */

/* local (tiles from the origin, before turning and scaling) to map tiles: [a, b, c, d, e, f] as canvas transform() */
export function itemMatrix(it: Pick<ArtItem, 'x' | 'y' | 'r' | 'sx' | 'sy'>): [number, number, number, number, number, number] {
  const a = ((it.r ?? 0) * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
  const sx = it.sx ?? 1, sy = it.sy ?? 1;
  return [co * sx, si * sx, -si * sy, co * sy, uq(it.x), uq(it.y)];
}
export function toWorld(it: ArtItem, p: Pt): Pt {
  const [a, b, c, d, e, f] = itemMatrix(it);
  return [a * p[0] + c * p[1] + e, b * p[0] + d * p[1] + f];
}
export function toLocal(it: ArtItem, p: Pt): Pt {
  const [a, b, c, d, e, f] = itemMatrix(it);
  const det = a * d - b * c || 1e-9, x = p[0] - e, y = p[1] - f;
  return [(d * x - c * y) / det, (-b * x + a * y) / det];
}
/* the item's own box (local tiles), before any stroke */
export function localBox(it: ArtItem): { x0: number; y0: number; x1: number; y1: number } {
  if (it.k !== 'path') {
    const w = uq(Math.abs(it.p[0] ?? 0)) / 2, h = uq(Math.abs(it.p[1] ?? 0)) / 2;
    return { x0: -w, y0: -h, x1: w, y1: h };
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of decPts(it.p)) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return x0 <= x1 ? { x0, y0, x1, y1 } : { x0: 0, y0: 0, x1: 0, y1: 0 };
}
/* how far an item's look reaches past its outline (stroke, arrowheads, glow, shadow, blur), in tiles */
function itemPad(it: ArtItem, fx = true): number {
  const sc = Math.max(Math.abs(it.sx ?? 1), Math.abs(it.sy ?? 1));
  let pad = it.c || it.er ? (uq(it.w ?? 4) / 2) * sc * (it.ah ? 3 : 1) : 0;
  if (fx && it.fx) pad += uq((it.fx.glow ?? 0) * 1.5 + (it.fx.sh ?? 0) * 1.6 + (it.fx.blur ?? 0) * 1.5);
  return pad + 0.05;
}
/* the item's box on the map (tiles), its look included */
export function itemBounds(it: ArtItem, fx = true): { x0: number; y0: number; x1: number; y1: number } {
  const b = localBox(it);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]] as Pt[]) {
    const [x, y] = toWorld(it, p);
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  const pad = itemPad(it, fx);
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}
/* an item moved by (dx, dy) tiles */
export const moveItem = (it: ArtItem, dx: number, dy: number): ArtItem => ({ ...it, x: it.x + q(dx), y: it.y + q(dy) });
/* an item turned by deg and scaled by k about the point (cx, cy) on the map */
export function turnItem(it: ArtItem, cx: number, cy: number, deg: number, k = 1): ArtItem {
  const a = (deg * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
  const ox = uq(it.x) - cx, oy = uq(it.y) - cy;
  const nx = cx + (ox * co - oy * si) * k, ny = cy + (ox * si + oy * co) * k;
  const r = Math.round((((it.r ?? 0) + deg) % 360 + 360) % 360);
  const out: ArtItem = { ...it, x: q(nx), y: q(ny) };
  if (r) out.r = r;
  else delete out.r;
  if (k !== 1) setScale(out, (it.sx ?? 1) * k, (it.sy ?? 1) * k);
  return out;
}
export function setScale(it: ArtItem, sx: number, sy: number) {
  const r2 = (v: number) => Math.round(Math.max(-50, Math.min(50, v)) * 100) / 100 || 0.01;
  const a = r2(sx), b = r2(sy);
  if (a === 1) delete it.sx;
  else it.sx = a;
  if (b === 1) delete it.sy;
  else it.sy = b;
  return it;
}
/* every item moved (resizing the map adds rows or columns on the top or left) */
export function shiftArt(art: MapArt | undefined, dx: number, dy: number): MapArt | undefined {
  if (!art || (!dx && !dy)) return art;
  return { layers: art.layers.map((L) => ({ ...L, items: L.items.map((it) => moveItem(it, dx, dy)) })) };
}

/* ---------- counting ---------- */

export const artBytes = (art: MapArt | undefined) => (art ? JSON.stringify(art).length : 0);
export function artCounts(art: MapArt | undefined) {
  let items = 0, anim = 0, pts = 0;
  const ids = imageIdsOf(art);
  for (const L of art?.layers ?? []) {
    if (L.fx?.an) anim++;
    for (const it of L.items) {
      items++;
      pts += it.p.length / 2;
      if (it.fx?.an) anim++;
    }
  }
  return { layers: art?.layers.length ?? 0, items, anim, pts, bytes: artBytes(art), images: ids.length, imageBytes: ids.reduce((n, id) => n + imgBytesOf(id), 0) };
}
export const hasArt = (def: { art?: MapArt }) => !!def.art?.layers.some((L) => L.items.length);

/* ---------- checking and cleaning (server, validateMap, the editor) ---------- */

const COLOR = /^#[0-9a-f]{6}$/;
const col = (v: unknown) => (typeof v === 'string' && COLOR.test(v.toLowerCase()) ? v.toLowerCase() : undefined);
const int = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : undefined);
const num2 = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(lo, Math.min(hi, v)) * 100) / 100 : undefined);
const pick = <T extends string>(v: unknown, list: readonly T[]) => ((list as readonly unknown[]).includes(v) ? (v as T) : undefined);
const plain = (s: unknown, n: number) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim().slice(0, n) : '');
function put<T extends object, K extends keyof T>(o: T, k: K, v: T[K] | undefined) {
  if (v !== undefined) o[k] = v;
}

function cleanFx(v: unknown): ArtFx | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>, o: ArtFx = {};
  put(o, 'glow', int(r.glow, 1, 96) || undefined);
  put(o, 'gc', col(r.gc));
  put(o, 'sh', int(r.sh, 1, 64) || undefined);
  put(o, 'blur', int(r.blur, 1, 64) || undefined);
  put(o, 'an', pick(r.an, ART_ANIMS));
  if (o.an) put(o, 'sp', int(r.sp, 1, 5));
  return Object.keys(o).length ? o : undefined;
}
function cleanPaint(v: unknown): ArtPaint | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>, o: ArtPaint = {};
  const g = pick(r.g, ['lin', 'rad'] as const);
  if (g) {
    o.g = g;
    put(o, 'c2', col(r.c2));
    if (g === 'lin') put(o, 'ga', int(r.ga, 0, 359));
  }
  const pat = pick(r.pat, ART_PATTERNS);
  if (pat) {
    o.pat = pat;
    put(o, 'pc', col(r.pc));
    put(o, 'ps', int(r.ps, 4, 256));
  }
  return o.g || o.pat ? o : undefined;
}
/* one item as saved, or nothing when it isn't one. Positions within a margin of the map (w by h tiles). */
function cleanItem(v: unknown, w: number, h: number): ArtItem | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>;
  const k = pick(r.k, ['path', 'rect', 'ell', 'img'] as const);
  if (!k || !Array.isArray(r.p)) return undefined;
  if (k === 'img' && !isImgId(r.im)) return undefined;
  const M = 8 * ART_Q, X = int(r.x, -M, w * ART_Q + M), Y = int(r.y, -M, h * ART_Q + M);
  if (X === undefined || Y === undefined) return undefined;
  const LIM = 2000 * ART_Q;
  let p: number[];
  if (k === 'path') {
    if (r.p.length < 2 || r.p.length > ART_ITEM_PTS * 2) return undefined;
    p = [];
    for (let i = 0; i + 1 < r.p.length; i += 2) {
      const a = int(r.p[i], -LIM, LIM), b = int(r.p[i + 1], -LIM, LIM);
      if (a === undefined || b === undefined) return undefined;
      p.push(a, b);
    }
  } else {
    const a = int(r.p[0], 1, LIM), b = int(r.p[1], 1, LIM);
    if (a === undefined || b === undefined) return undefined;
    p = [a, b];
  }
  const it: ArtItem = { k, x: X, y: Y, p };
  put(it, 'r', int(r.r, 0, 359) || undefined);
  const sx = num2(r.sx, -50, 50), sy = num2(r.sy, -50, 50);
  if (sx !== undefined && sx !== 1 && sx !== 0) it.sx = sx;
  if (sy !== undefined && sy !== 1 && sy !== 0) it.sy = sy;
  if (k === 'path') {
    const n = p.length / 2;
    if (Array.isArray(r.s)) {
      const s = [...new Set(r.s.map((x) => int(x, 1, n - 1)).filter((x): x is number => x !== undefined))].sort((a, b) => a - b).slice(0, 2000);
      if (s.length) it.s = s;
    }
    if (r.z === 1) it.z = 1;
    if (r.sm === 1) it.sm = 1;
    const ah = int(r.ah, 0, 3);
    if (ah) it.ah = ah as 1 | 2 | 3;
    if (r.nz === 1) it.nz = 1;
  }
  if (k === 'img') {
    /* a photo: its id, turn, scale and opacity, nothing else */
    it.im = r.im as string;
    const o = num2(r.o, 0.02, 1);
    if (o !== undefined && o < 1) it.o = o;
    return it;
  }
  if (k === 'rect') put(it, 'cr', int(r.cr, 1, LIM) || undefined);
  put(it, 'c', col(r.c));
  put(it, 'w', int(r.w, 1, 8 * ART_Q));
  put(it, 'f', col(r.f));
  const o = num2(r.o, 0.02, 1);
  if (o !== undefined && o < 1) it.o = o;
  put(it, 'fp', cleanPaint(r.fp));
  put(it, 'fx', cleanFx(r.fx));
  if (r.er === 1 && k === 'path') {
    /* an eraser stroke has a width and nothing else */
    it.er = 1;
    delete it.c; delete it.f; delete it.fp; delete it.fx; delete it.o;
    it.w ??= 8;
  }
  if (r.txt && typeof r.txt === 'object') {
    const t = r.txt as Record<string, unknown>;
    const s = typeof t.s === 'string' ? t.s.replace(/\r/g, '').slice(0, 64) : '';
    const f = typeof t.f === 'string' && /^[a-z0-9]{1,16}$/.test(t.f) ? t.f : 'basic';
    const z = num2(t.z, 0.25, 30);
    if (s && z !== undefined) it.txt = { s, f, z };
  }
  /* nothing to show: no stroke, no fill, not an eraser */
  if (!it.er && !it.c && !it.f && !it.fp) return undefined;
  return it;
}
function cleanLayer(v: unknown, w: number, h: number, floors: number): ArtLayer | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>;
  const at = pick(r.at, ART_PLACES) ?? 'over';
  const id = typeof r.id === 'string' && /^[a-z0-9]{1,12}$/.test(r.id) ? r.id : newArtId();
  const L: ArtLayer = { id, name: plain(r.name, 24) || 'Art', at, items: [] };
  const fl = int(r.fl, 0, Math.max(0, floors - 1));
  if (fl !== undefined && floors > 1) L.fl = fl;
  if (r.hide === 1 || r.hide === true) L.hide = 1;
  if (r.lock === 1 || r.lock === true) L.lock = 1;
  const op = num2(r.op, 0, at === 'sky' ? ART_SKY_MAX : 1);
  if (op !== undefined && op < 1) L.op = op;
  else if (at === 'sky') L.op = ART_SKY_MAX;
  const bl = pick(r.bl, ART_BLENDS);
  if (bl && bl !== 'normal') L.bl = bl;
  put(L, 'fx', cleanFx(r.fx));
  return L;
}
/* MapDef.art as saved: what's valid, within the limits (items past the size cap or the counts are left out) */
export function cleanArt(v: unknown, w: number, h: number, floors = 1): MapArt | undefined {
  const decor = cleanDecor((v as MapArt | undefined)?.decor, w, h);
  if (!v || typeof v !== 'object' || !Array.isArray((v as MapArt).layers)) return decor ? { layers: [], decor } : undefined;
  const layers: ArtLayer[] = [];
  let items = 0, anim = 0, bytes = 16, imgBytes = 0;
  const seen = new Set<string>();
  /* photos: MAP_IMG_MAX different ones, MAP_IMG_BYTES together (more of the same one are free) */
  const imgs = new Set<string>();
  for (const raw of (v as MapArt).layers.slice(0, ART_LAYERS_MAX)) {
    const L = cleanLayer(raw, w, h, floors);
    if (!L) continue;
    if (seen.has(L.id)) L.id = newArtId(seen);
    seen.add(L.id);
    if (L.fx?.an) {
      if (anim >= ART_ANIM_MAX) delete L.fx.an, delete L.fx.sp;
      else anim++;
      if (L.fx && !Object.keys(L.fx).length) delete L.fx;
    }
    bytes += JSON.stringify(L).length + 1;
    const src = Array.isArray((raw as ArtLayer).items) ? (raw as ArtLayer).items : [];
    for (const ri of src) {
      if (items >= ART_ITEMS_MAX) break;
      const it = cleanItem(ri, w, h);
      if (!it) continue;
      if (it.im && !imgs.has(it.im)) {
        const nb = imgBytesOf(it.im);
        if (imgs.size >= MAP_IMG_MAX || imgBytes + nb > MAP_IMG_BYTES) continue;
        imgs.add(it.im);
        imgBytes += nb;
      }
      if (it.fx?.an) {
        if (anim >= ART_ANIM_MAX) {
          delete it.fx.an;
          delete it.fx.sp;
          if (!Object.keys(it.fx).length) delete it.fx;
        } else anim++;
      }
      const n = JSON.stringify(it).length + 1;
      if (bytes + n > ART_MAX_BYTES) break;
      bytes += n;
      L.items.push(it);
      items++;
    }
    layers.push(L);
  }
  /* (the running count is close; the exact size decides) */
  const out = { layers };
  while (layers.length && artBytes(out) > ART_MAX_BYTES) {
    const L = [...layers].reverse().find((l) => l.items.length);
    if (!L) break;
    L.items.splice(Math.max(0, L.items.length - 8));
  }
  return layers.length || decor ? (decor ? { ...out, decor } : out) : undefined;
}
/* why a map's art can't be published as it is (validateMap), or null */
export function artProblem(v: unknown): string | null {
  if (v === undefined) return null;
  if (!v || typeof v !== 'object' || !Array.isArray((v as MapArt).layers)) return 'Map art must be a list of layers.';
  const art = v as MapArt;
  if (art.layers.length > ART_LAYERS_MAX) return `Map art can have ${ART_LAYERS_MAX} layers at most.`;
  const bytes = artBytes(art);
  if (bytes > ART_MAX_BYTES) return `Map art is too big (${Math.ceil(bytes / 1000)} KB, ${ART_MAX_BYTES / 1000} KB at most). Remove some, or simplify long strokes.`;
  let items = 0;
  for (const L of art.layers) {
    if (!L || !Array.isArray(L.items)) return 'Each art layer needs a list of items.';
    items += L.items.length;
  }
  if (items > ART_ITEMS_MAX) return `Map art can have ${ART_ITEMS_MAX} pieces at most.`;
  const ids = imageIdsOf(art);
  if (ids.length > MAP_IMG_MAX) return `A map can have ${MAP_IMG_MAX} photos at most.`;
  if (ids.reduce((n, id) => n + imgBytesOf(id), 0) > MAP_IMG_BYTES) return `A map's photos can be ${MAP_IMG_BYTES / 1e6} MB together at most.`;
  return null;
}
/* A server's cleaned map (`out`) with the art of the map it came from (`src`). */
export function withArt<T extends { tiles: string[]; layers?: unknown[]; art?: MapArt }>(src: { art?: unknown } | null | undefined, out: T): T {
  if (!src || src.art === undefined || !Array.isArray(out.tiles)) return out;
  const h = out.tiles.length, w = Math.max(0, ...out.tiles.map((r) => r.length));
  const art = cleanArt(src.art, w, h, 1 + (Array.isArray(out.layers) ? out.layers.length : 0));
  if (art) out.art = art;
  else delete out.art;
  return out;
}

export function newArtId(taken?: Iterable<string>): string {
  const t = new Set(taken ?? []);
  for (;;) {
    const id = 'a' + Math.random().toString(36).slice(2, 8);
    if (/^[a-z0-9]{1,12}$/.test(id) && !t.has(id)) return id;
  }
}
export function newArtLayer(at: ArtPlace, name: string, taken: Iterable<string>, fl?: number): ArtLayer {
  return { id: newArtId(taken), name, at, ...(fl !== undefined ? { fl } : {}), ...(at === 'sky' ? { op: ART_SKY_DEFAULT } : {}), items: [] };
}

/* ---------- geometry helpers shared by the editor and tests ---------- */

/* Douglas-Peucker on an open line */
export function simplify(pts: readonly Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const st: [number, number][] = [[0, pts.length - 1]];
  while (st.length) {
    const [i, j] = st.pop()!;
    const a = pts[i], b = pts[j], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    let best = -1, far = eps;
    for (let k = i + 1; k < j; k++) {
      const p = pts[k], d = L < 1e-9 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs(dy * (p[0] - a[0]) - dx * (p[1] - a[1])) / L;
      if (d > far) { far = d; best = k; }
    }
    if (best >= 0) { keep[best] = 1; st.push([i, best], [best, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/* The outline of a set of whole tiles (cells[y * w + x] true), as closed rings of corner points (even-odd fill gives
   the holes). Straight runs are one edge. For the Fill tool's floor regions. */
export function cellOutline(cells: ArrayLike<number | boolean>, w: number, h: number): Pt[][] {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !!cells[y * w + x];
  /* directed edges with the region on the left (clockwise in screen coordinates), keyed by start corner */
  const next = new Map<number, number[]>();
  const K = (x: number, y: number) => y * (w + 1) + x;
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const k = K(x0, y0), l = next.get(k);
    if (l) l.push(K(x1, y1));
    else next.set(k, [K(x1, y1)]);
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!on(x, y)) continue;
    if (!on(x, y - 1)) add(x, y, x + 1, y);
    if (!on(x + 1, y)) add(x + 1, y, x + 1, y + 1);
    if (!on(x, y + 1)) add(x + 1, y + 1, x, y + 1);
    if (!on(x - 1, y)) add(x, y + 1, x, y);
  }
  const rings: Pt[][] = [];
  const xy = (k: number): Pt => [k % (w + 1), Math.floor(k / (w + 1))];
  for (const [start] of next) {
    while (next.get(start)?.length) {
      const ring: number[] = [start];
      let cur = next.get(start)!.pop()!;
      let guard = 0;
      while (cur !== start && guard++ < 4 * (w + 1) * (h + 1)) {
        ring.push(cur);
        const l = next.get(cur);
        if (!l?.length) break;
        cur = l.pop()!;
      }
      /* corners only: drop points in the middle of a straight run */
      const pts = ring.map(xy);
      const out: Pt[] = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[(i + pts.length - 1) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
        if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) !== 0) out.push(b);
      }
      if (out.length >= 3) rings.push(out);
    }
  }
  return rings;
}
