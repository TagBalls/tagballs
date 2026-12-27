/* Text as walls, in a choice of fonts. Stroke fonts (the editor's own basic one and five Hershey families) draw each
   letter as lines grown into walls of a chosen thickness; outline fonts (eight SIL OFL fonts from Google Fonts, read
   with opentype.js) are filled letters whose holes stay holes, so a ball can sit inside an "O". Fonts load only when
   the Text sheet asks for them, never with the game.

   A map never needs the font: the letters are stored as their own flattened outlines (lines, within the point limits),
   so the server and every client build exactly the same walls. The node also keeps `text` (what was typed and how)
   so the editor can rebuild it when you change the words or the font; "To path" drops that. */
import { CAD_MAX_PTS, snapCad, wallPts, resolveNode, type CadNode, type PathCmd, type Pt } from '../../shared/cad';
import { FONT_CHARS, strokeGlyph } from './cadSvg';

type FontKind = 'stroke' | 'outline';
interface TextFont { id: string; name: string; kind: FontKind; file?: string; note: string }
export const TEXT_FONTS: TextFont[] = [
  { id: 'basic', name: 'Basic', kind: 'stroke', note: 'The editor’s own: capitals and digits' },
  { id: 'simplex', name: 'Hershey Simplex', kind: 'stroke', note: 'A clean single line' },
  { id: 'duplex', name: 'Hershey Duplex', kind: 'stroke', note: 'Double lines, bolder' },
  { id: 'complex', name: 'Hershey Complex', kind: 'stroke', note: 'With serifs' },
  { id: 'script', name: 'Hershey Script', kind: 'stroke', note: 'Joined handwriting' },
  { id: 'gothic', name: 'Hershey Gothic', kind: 'stroke', note: 'Blackletter' },
  { id: 'archivoblack', name: 'Archivo Black', kind: 'outline', file: 'archivoblack', note: 'Bold sans' },
  { id: 'varelaround', name: 'Varela Round', kind: 'outline', file: 'varelaround', note: 'Rounded sans' },
  { id: 'arvo', name: 'Arvo Bold', kind: 'outline', file: 'arvo', note: 'Slab serif' },
  { id: 'bungee', name: 'Bungee', kind: 'outline', file: 'bungee', note: 'Blocky display' },
  { id: 'blackopsone', name: 'Black Ops One', kind: 'outline', file: 'blackopsone', note: 'Stencil display' },
  { id: 'silkscreen', name: 'Silkscreen', kind: 'outline', file: 'silkscreen', note: 'Pixel' },
  { id: 'lobster', name: 'Lobster', kind: 'outline', file: 'lobster', note: 'Script display' },
  { id: 'caveatbrush', name: 'Caveat Brush', kind: 'outline', file: 'caveatbrush', note: 'Handwritten' },
];
export const FONT_BY_ID: Record<string, TextFont> = Object.fromEntries(TEXT_FONTS.map((f) => [f.id, f]));
export const FONT_CREDITS = 'Fonts: Hershey (public domain, via hersheytext), and Archivo Black, Varela Round, Arvo, Bungee, Black Ops One, Silkscreen, Lobster and Caveat Brush (SIL Open Font License).';

/* what was typed and how: kept on the node so it stays editable (editor only, never changes the walls) */
export interface TextSpec {
  s: string;
  f: string;
  /* letter height (capitals) in tiles; letter spacing (tiles); line spacing (× the height); alignment */
  z: number;
  ls?: number;
  lh?: number;
  al?: 'l' | 'c' | 'r';
  /* stroke fonts: the line's thickness; outline fonts: o 1 is outline only, a ring t thick */
  t?: number;
  o?: 1;
  /* bend round an arc: degrees the line's width turns through (0: straight; minus: curves down) */
  b?: number;
  /* the turn, stretch or flip given to it on the map since (shared/cad.ts CadNode.text.m), kept through rebuilds */
  m?: [number, number, number, number];
}

/* ---------- loading fonts (only in the editor) ---------- */
type Hershey = Record<string, [string, number][]>;
interface OtPath { commands: { type: string; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number }[] }
interface OtFont { unitsPerEm: number; ascender: number; getPath(text: string, x: number, y: number, size: number, o?: { kerning?: boolean; letterSpacing?: number }): OtPath; charToGlyph(c: string): { advanceWidth?: number; getPath(x: number, y: number, size: number): OtPath }; getKerningValue?(a: unknown, b: unknown): number; tables?: { os2?: { sCapHeight?: number } } }
let hershey: Promise<Hershey> | null = null;
const outline = new Map<string, Promise<OtFont>>();
export function loadFont(id: string): Promise<Hershey | OtFont | null> {
  const f = FONT_BY_ID[id];
  if (!f || id === 'basic') return Promise.resolve(null);
  if (f.kind === 'stroke') return (hershey ??= import('./fonts/hershey.json').then((m) => (m.default ?? m) as unknown as Hershey));
  let p = outline.get(id);
  if (!p) {
    p = (async () => {
      const [ot, buf] = await Promise.all([import('opentype.js'), fetch(`/fonts/${f.file}.ttf`).then((r) => { if (!r.ok) throw new Error('That font didn’t load.'); return r.arrayBuffer(); })]);
      const parse = ((ot as unknown as { parse?: (b: ArrayBuffer) => OtFont; default?: { parse: (b: ArrayBuffer) => OtFont } }).parse ?? (ot as unknown as { default: { parse: (b: ArrayBuffer) => OtFont } }).default.parse);
      return parse(buf);
    })();
    outline.set(id, p);
    p.catch(() => outline.delete(id));
  }
  return p;
}

/* ---------- glyphs as point rings and lines (font units scaled to tiles) ---------- */
interface Glyphs { rings: Pt[][]; lines: Pt[][]; width: number }
/* a cubic or quadratic flattened into n pieces */
const cub = (p0: Pt, p1: Pt, p2: Pt, p3: Pt, n: number): Pt[] => [...Array(n)].map((_, i) => {
  const t = (i + 1) / n, u = 1 - t;
  return [u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]];
});
/* one line of text, its baseline at y = 0 and its left at x = 0, capitals `z` tall; `seg` pieces per curve */
function lineGlyphs(text: string, font: TextFont, data: Hershey | OtFont | null, z: number, ls: number, seg: number): Glyphs {
  const rings: Pt[][] = [], lines: Pt[][] = [];
  let x = 0;
  if (font.id === 'basic') {
    const s = z / 6;
    for (const c of [...text.toUpperCase()]) {
      if (c !== ' ' && FONT_CHARS.includes(c)) for (const st of strokeGlyph(c)) lines.push(st.map((p) => [x + p[0] * s, (p[1] - 6) * s] as Pt));
      x += 5.2 * s + ls;
    }
    return { rings, lines, width: Math.max(0, x - ls) };
  }
  if (font.kind === 'stroke') {
    const glyphs = (data as Hershey)[font.id];
    const s = z / 21;
    /* (the glyphs start at "!"; each one's o is half its advance) */
    for (const c of text) {
      const g = c === ' ' ? undefined : glyphs[c.charCodeAt(0) - 33];
      if (!g) { x += 16 * s + ls; continue; }
      const [d, o] = g;
      for (const part of d.split('M').map((q) => q.trim()).filter(Boolean)) {
        const nums = part.replace(/L/g, ' ').split(/[\s,]+/).filter(Boolean).map(Number);
        const pts: Pt[] = [];
        for (let i = 0; i + 1 < nums.length; i += 2) pts.push([x + nums[i] * s, (nums[i + 1] - 22) * s]);
        if (pts.length >= 2) lines.push(pts);
      }
      x += 2 * o * s + ls;
    }
    return { rings, lines, width: Math.max(0, x - ls) };
  }
  const f = data as OtFont;
  /* the font's capitals are z tall */
  const cap = f.tables?.os2?.sCapHeight || f.ascender * 0.7;
  const size = (z * f.unitsPerEm) / cap;
  for (const c of text) {
    const g = f.charToGlyph(c);
    const path = g.getPath(x, 0, size);
    let cur: Pt[] = [], at: Pt = [0, 0];
    const close = () => { if (cur.length >= 3) rings.push(cur); cur = []; };
    for (const k of path.commands) {
      if (k.type === 'M') { close(); at = [k.x!, k.y!]; cur = [at]; }
      else if (k.type === 'L') { at = [k.x!, k.y!]; cur.push(at); }
      else if (k.type === 'Q') { const q: Pt = [k.x1!, k.y1!], e: Pt = [k.x!, k.y!]; cur.push(...cub(at, [at[0] + (2 / 3) * (q[0] - at[0]), at[1] + (2 / 3) * (q[1] - at[1])], [e[0] + (2 / 3) * (q[0] - e[0]), e[1] + (2 / 3) * (q[1] - e[1])], e, seg)); at = e; }
      else if (k.type === 'C') { const e: Pt = [k.x!, k.y!]; cur.push(...cub(at, [k.x1!, k.y1!], [k.x2!, k.y2!], e, seg)); at = e; }
      else if (k.type === 'Z') close();
    }
    close();
    x += ((g.advanceWidth ?? f.unitsPerEm * 0.5) * size) / f.unitsPerEm + ls;
  }
  return { rings, lines, width: Math.max(0, x - ls) };
}
/* drops points within eps of the line through their neighbours (Douglas-Peucker), keeping a ring a ring */
function dpOpen(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts;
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
function dpRing(r: Pt[], eps: number): Pt[] {
  if (r.length < 4) return r;
  let fi = 0, far = 0;
  for (let i = 1; i < r.length; i++) { const d = (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2; if (d > far) { far = d; fi = i; } }
  const a = dpOpen(r.slice(0, fi + 1), eps), b = dpOpen([...r.slice(fi), r[0]], eps);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}
const ringArea = (r: Pt[]) => { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };

/* Text as one wall shape about `at` (its middle): the text node, or why not (no letters, too many points). */
export function buildText(spec: TextSpec, data: Hershey | OtFont | null, at: Pt, ctx: { w: number; h: number }): CadNode | string {
  const font = FONT_BY_ID[spec.f] ?? FONT_BY_ID.basic;
  if (font.id !== 'basic' && !data) return 'That font isn’t loaded yet.';
  const text = spec.s.replace(/\r/g, '').slice(0, 64);
  if (!text.trim()) return 'Type something first.';
  const z = Math.max(0.5, Math.min(30, spec.z)), ls = spec.ls ?? 0, lh = (spec.lh ?? 1.4) * z, t = Math.max(0.1, Math.min(2, spec.t ?? 0.35));
  const rows = text.split('\n').slice(0, 4);
  const bend = Math.max(-300, Math.min(300, spec.b ?? 0));
  /* coarser curves and simplifying until it fits the shape's point budget */
  let out: CadNode | null = null, lastN = 0;
  for (const [seg, eps] of [[6, 0.004], [4, 0.01], [3, 0.02], [2, 0.04], [2, 0.07], [1, 0.1]] as const) {
    const per = rows.map((r) => lineGlyphs(r, font, data, z, ls, seg));
    const W = Math.max(...per.map((g) => g.width));
    const H = lh * (rows.length - 1) + z;
    const rings: Pt[][] = [], lines: Pt[][] = [];
    per.forEach((g, i) => {
      const dx = spec.al === 'c' ? (W - g.width) / 2 : spec.al === 'r' ? W - g.width : 0;
      const dy = z + i * lh;
      const mv = (p: Pt): Pt => [p[0] + dx - W / 2, p[1] + dy - H / 2];
      rings.push(...g.rings.map((r) => r.map(mv)));
      lines.push(...g.lines.map((l) => l.map(mv)));
    });
    /* round an arc: x along it, y out from its middle */
    const warp = (p: Pt): Pt => {
      if (!bend || W < 0.01) return p;
      const R = (W / ((Math.abs(bend) * Math.PI) / 180));
      const sg = Math.sign(bend), a = p[0] / R, rr = R - sg * p[1];
      return [Math.sin(a) * rr, sg * (R - Math.cos(a) * rr)];
    };
    const place = (p: Pt): Pt => { const q = warp(p); return [snapCad(at[0] + q[0]), snapCad(at[1] + q[1])]; };
    const path: PathCmd[] = [];
    for (const r0 of rings) {
      const r = dpRing(r0.map(place), eps);
      if (r.length < 3 || Math.abs(ringArea(r)) < 0.002) continue;
      r.forEach((p, i) => path.push([i ? 'L' : 'M', p[0], p[1]]));
      path.push(['Z']);
    }
    for (const l0 of lines) {
      const l = dpOpen(l0.map(place), eps);
      l.forEach((p, i) => path.push([i ? 'L' : 'M', p[0], p[1]]));
    }
    if (path.length < 2) return 'None of those letters are in this font.';
    const name = `Text: ${text.replace(/\n/g, ' ').slice(0, 30)}`;
    const node: CadNode = font.kind === 'stroke' || font.id === 'basic'
      ? { path, mods: [{ k: 'offset', d: snapCad(t / 2) }], name, text: spec }
      : { path, nz: 1, ...(spec.o ? { mods: [{ k: 'outline', t: snapCad(t) }] } : {}), name, text: spec };
    if (path.length > 600) { lastN = path.length; continue; }
    const n = wallPts(resolveNode(node, ctx));
    lastN = n;
    if (n <= CAD_MAX_PTS) { out = node; break; }
  }
  if (!out) return `Too much for one wall (${lastN} points, ${CAD_MAX_PTS} at most). Use fewer letters or a simpler font.`;
  return out;
}
