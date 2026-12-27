/* SVG into walls: path data (a `d` attribute) or a whole SVG file's paths, rectangles, circles, ellipses, lines,
   polylines and polygons (with their transforms), scaled to tiles. Curves come in as cubic Béziers, so they stay
   editable; closed subpaths are solid, open ones are lines. Also the stroke font for walls made of text. */
import { CAD_MAX_PTS, dcos, dsin, datan2, resolveNode, selfCrosses, snapCad, unionShapes, wallPts, type CadNode, type PathCmd, type Pt } from '../../shared/cad';

type M = [number, number, number, number, number, number];
const ID: M = [1, 0, 0, 1, 0, 0];
const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const ap = (m: M, p: Pt): Pt => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];

function parseTransform(t: string | undefined): M {
  let m: M = ID;
  if (!t) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let x: RegExpExecArray | null;
  while ((x = re.exec(t))) {
    const v = (x[2].match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    let n: M = ID;
    if (x[1] === 'matrix' && v.length === 6) n = v as M;
    else if (x[1] === 'translate') n = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0];
    else if (x[1] === 'scale') n = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0];
    else if (x[1] === 'rotate') {
      const a = ((v[0] ?? 0) * Math.PI) / 180, c = dcos(a), s = dsin(a), cx = v[1] ?? 0, cy = v[2] ?? 0;
      n = [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
    } else if (x[1] === 'skewX') n = [1, 0, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
    else if (x[1] === 'skewY') n = [1, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    m = mul(m, n);
  }
  return m;
}

/* path data as absolute lines and cubics (arcs and quadratics turned into cubics) */
function parseD(d: string): PathCmd[] | null {
  const toks = d.match(/[a-df-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);
  if (!toks) return null;
  const out: PathCmd[] = [];
  let i = 0, cmd = '', cx = 0, cy = 0, sx = 0, sy = 0, lc: Pt | null = null, lq: Pt | null = null, prev = '';
  const isCmd = (t: string) => /^[a-z]$/i.test(t);
  const num = () => {
    const t = toks[i];
    if (t === undefined || isCmd(t)) throw new Error('bad path');
    i++;
    return Number(t);
  };
  /* arc flags may be written run together ("a5 5 0 011 2 3") */
  const flag = () => {
    const t = toks[i];
    if (t === undefined) throw new Error('bad path');
    if (t.length > 1 && /^[01]/.test(t) && !t.includes('.')) { toks[i] = t.slice(1); return Number(t[0]); }
    i++;
    return Number(t);
  };
  try {
    while (i < toks.length) {
      if (isCmd(toks[i])) cmd = toks[i++];
      else if (!cmd) return null;
      const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
      const X = (v: number) => (rel ? cx + v : v), Y = (v: number) => (rel ? cy + v : v);
      switch (C) {
        case 'M': { const x = X(num()), y = Y(num()); out.push(['M', x, y]); cx = sx = x; cy = sy = y; cmd = rel ? 'l' : 'L'; lc = lq = null; break; }
        case 'L': { const x = X(num()), y = Y(num()); out.push(['L', x, y]); cx = x; cy = y; lc = lq = null; break; }
        case 'H': { const x = rel ? cx + num() : num(); out.push(['L', x, cy]); cx = x; lc = lq = null; break; }
        case 'V': { const y = rel ? cy + num() : num(); out.push(['L', cx, y]); cy = y; lc = lq = null; break; }
        case 'C': {
          const x1 = X(num()), y1 = Y(num()), x2 = X(num()), y2 = Y(num()), x = X(num()), y = Y(num());
          out.push(['C', x1, y1, x2, y2, x, y]); lc = [x2, y2]; lq = null; cx = x; cy = y; break;
        }
        case 'S': {
          const r: Pt = lc && /[CS]/i.test(prev) ? [2 * cx - lc[0], 2 * cy - lc[1]] : [cx, cy];
          const x2 = X(num()), y2 = Y(num()), x = X(num()), y = Y(num());
          out.push(['C', r[0], r[1], x2, y2, x, y]); lc = [x2, y2]; lq = null; cx = x; cy = y; break;
        }
        case 'Q': case 'T': {
          const q: Pt = C === 'Q' ? [X(num()), Y(num())] : lq && /[QT]/i.test(prev) ? [2 * cx - lq[0], 2 * cy - lq[1]] : [cx, cy];
          const x = X(num()), y = Y(num());
          out.push(['C', cx + (2 / 3) * (q[0] - cx), cy + (2 / 3) * (q[1] - cy), x + (2 / 3) * (q[0] - x), y + (2 / 3) * (q[1] - y), x, y]);
          lq = q; lc = null; cx = x; cy = y; break;
        }
        case 'A': {
          const rx = Math.abs(num()), ry = Math.abs(num()), rot = num(), large = flag(), sweep = flag(), x = X(num()), y = Y(num());
          out.push(...arcToCubics(cx, cy, rx, ry, rot, !!large, !!sweep, x, y));
          cx = x; cy = y; lc = lq = null; break;
        }
        case 'Z': out.push(['Z']); cx = sx; cy = sy; lc = lq = null; break;
        default: return null;
      }
      prev = cmd;
    }
  } catch {
    return null;
  }
  return out.length >= 2 ? out : null;
}
/* an SVG elliptical arc (endpoint form) as cubics of a quarter turn or less (SVG 1.1 appendix F.6) */
function arcToCubics(x1: number, y1: number, rx: number, ry: number, rotDeg: number, large: boolean, sweep: boolean, x2: number, y2: number): PathCmd[] {
  if (!rx || !ry || (x1 === x2 && y1 === y2)) return [['L', x2, y2]];
  const phi = (rotDeg * Math.PI) / 180, cp = dcos(phi), sp = dsin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cp * dx + sp * dy, y1p = -sp * dx + cp * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p, den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let co = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) co = -co;
  const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
  const cx = cp * cxp - sp * cyp + (x1 + x2) / 2, cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => datan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  else if (sweep && dt < 0) dt += 2 * Math.PI;
  const parts = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const out: PathCmd[] = [];
  const pt = (t: number): Pt => [cx + rx * dcos(t) * cp - ry * dsin(t) * sp, cy + rx * dcos(t) * sp + ry * dsin(t) * cp];
  const dpt = (t: number): Pt => [-rx * dsin(t) * cp - ry * dcos(t) * sp, -rx * dsin(t) * sp + ry * dcos(t) * cp];
  for (let k = 0; k < parts; k++) {
    const a = t1 + (dt * k) / parts, b = t1 + (dt * (k + 1)) / parts, h = (4 / 3) * (dsin((b - a) / 4) / dcos((b - a) / 4));
    const p0 = pt(a), p3 = k === parts - 1 ? ([x2, y2] as Pt) : pt(b), d0 = dpt(a), d3 = dpt(b);
    out.push(['C', p0[0] + h * d0[0], p0[1] + h * d0[1], p3[0] - h * d3[0], p3[1] - h * d3[1], p3[0], p3[1]]);
  }
  return out;
}

const K = 0.5522847498307936;
function ellipseD(cx: number, cy: number, rx: number, ry: number): PathCmd[] {
  return [['M', cx + rx, cy], ['C', cx + rx, cy + K * ry, cx + K * rx, cy + ry, cx, cy + ry], ['C', cx - K * rx, cy + ry, cx - rx, cy + K * ry, cx - rx, cy], ['C', cx - rx, cy - K * ry, cx - K * rx, cy - ry, cx, cy - ry], ['C', cx + K * rx, cy - ry, cx + rx, cy - K * ry, cx + rx, cy], ['Z']];
}

interface Shape { tag: string; cmds: PathCmd[]; open: boolean }
/* every drawable element of an SVG (or one bare path's data), in SVG units */
function svgShapes(text: string): Shape[] {
  const src = text.trim();
  if (!src.includes('<')) {
    const cmds = parseD(src);
    return cmds ? [{ tag: 'path', cmds, open: false }] : [];
  }
  const out: Shape[] = [];
  const stack: M[] = [ID];
  const attrs = (s: string) => {
    const o: Record<string, string> = {};
    const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let x: RegExpExecArray | null;
    while ((x = re.exec(s))) o[x[1]] = x[2] ?? x[3] ?? '';
    return o;
  };
  const tagRe = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:]*)([^>]*?)(\/?)\s*>/g;
  const body = src.replace(/<!--[\s\S]*?-->/g, '').replace(/<(defs|clipPath|mask|symbol|pattern|style|title|desc|metadata)\b[\s\S]*?<\/\1\s*>/gi, '');
  let x: RegExpExecArray | null;
  while ((x = tagRe.exec(body))) {
    const [, close, rawTag, rest, self] = x;
    const tag = rawTag.toLowerCase().replace(/^svg:/, '');
    if (close) { if (tag === 'g' || tag === 'svg') stack.length > 1 && stack.pop(); continue; }
    const a = attrs(rest);
    const m = mul(stack[stack.length - 1], parseTransform(a.transform));
    if (tag === 'g' || tag === 'svg') { if (!self) stack.push(m); continue; }
    const n = (k: string, d = 0) => { const v = parseFloat(a[k] ?? ''); return Number.isFinite(v) ? v : d; };
    let cmds: PathCmd[] | null = null;
    let open = false;
    if (tag === 'path') cmds = parseD(a.d ?? '');
    else if (tag === 'rect') {
      const X = n('x'), Y = n('y'), W = n('width'), H = n('height');
      let rx = Math.min(n('rx', n('ry')), W / 2), ry = Math.min(n('ry', n('rx')), H / 2);
      if (W > 0 && H > 0) {
        if (rx > 0 && ry > 0) {
          const kx = K * rx, ky = K * ry;
          cmds = [['M', X + rx, Y], ['L', X + W - rx, Y], ['C', X + W - rx + kx, Y, X + W, Y + ry - ky, X + W, Y + ry], ['L', X + W, Y + H - ry], ['C', X + W, Y + H - ry + ky, X + W - rx + kx, Y + H, X + W - rx, Y + H], ['L', X + rx, Y + H], ['C', X + rx - kx, Y + H, X, Y + H - ry + ky, X, Y + H - ry], ['L', X, Y + ry], ['C', X, Y + ry - ky, X + rx - kx, Y, X + rx, Y], ['Z']];
        } else { rx = ry = 0; cmds = [['M', X, Y], ['L', X + W, Y], ['L', X + W, Y + H], ['L', X, Y + H], ['Z']]; }
      }
    } else if (tag === 'circle') { const r = n('r'); if (r > 0) cmds = ellipseD(n('cx'), n('cy'), r, r); }
    else if (tag === 'ellipse') { const rx = n('rx'), ry = n('ry'); if (rx > 0 && ry > 0) cmds = ellipseD(n('cx'), n('cy'), rx, ry); }
    else if (tag === 'line') { cmds = [['M', n('x1'), n('y1')], ['L', n('x2'), n('y2')]]; open = true; }
    else if (tag === 'polyline' || tag === 'polygon') {
      const v = (a.points?.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
      if (v.length >= 4) {
        cmds = [];
        for (let i = 0; i + 1 < v.length; i += 2) cmds.push([i ? 'L' : 'M', v[i], v[i + 1]]);
        if (tag === 'polygon') cmds.push(['Z']);
        else open = true;
      }
    }
    if (!cmds) continue;
    const t = cmds.map((c): PathCmd => {
      if (c[0] === 'M' || c[0] === 'L') { const p = ap(m, [c[1], c[2]]); return [c[0], p[0], p[1]]; }
      if (c[0] === 'C') { const p1 = ap(m, [c[1], c[2]]), p2 = ap(m, [c[3], c[4]]), p3 = ap(m, [c[5], c[6]]); return ['C', p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]]; }
      return c;
    });
    out.push({ tag, cmds: t, open: open || (a.fill === 'none' && !t.some((c) => c[0] === 'Z')) });
  }
  return out;
}

/* Imports SVG text (a file or path data) as walls about `at`, `width` tiles across: one node, or a group of them.
   Says why not when it can't. */
export function importSvg(text: string, at: Pt, width: number, ctx: { w: number; h: number }): CadNode | string {
  const shapes = svgShapes(text);
  if (!shapes.length) return 'No paths or shapes found in that SVG.';
  if (shapes.length > 64) return 'That SVG has too many shapes (64 at most).';
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of shapes) for (const c of s.cmds) for (let i = 1; i + 1 < c.length; i += 2) {
    const x = c[i] as number, y = c[i + 1] as number;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const span = Math.max(x1 - x0, y1 - y0);
  if (!(span > 0)) return 'That SVG has no size.';
  const k = width / (x1 - x0 || span), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const f = (x: number, y: number): Pt => [snapCad(at[0] + (x - mx) * k), snapCad(at[1] + (y - my) * k)];
  const nodes: CadNode[] = [];
  for (const s of shapes) {
    const cmds = s.cmds.map((c): PathCmd => {
      if (c[0] === 'M' || c[0] === 'L') { const p = f(c[1], c[2]); return [c[0], p[0], p[1]]; }
      if (c[0] === 'C') { const a = f(c[1], c[2]), b = f(c[3], c[4]), p = f(c[5], c[6]); return ['C', a[0], a[1], b[0], b[1], p[0], p[1]]; }
      return c;
    });
    /* solid unless it's a line: open subpaths of a filled shape close */
    const closedCmds: PathCmd[] = [];
    if (s.open) closedCmds.push(...cmds);
    else cmds.forEach((c, i) => {
      closedCmds.push(c);
      const next = cmds[i + 1];
      if (c[0] !== 'Z' && (!next || next[0] === 'M')) closedCmds.push(['Z']);
    });
    let node: CadNode = { path: closedCmds, name: s.tag };
    /* a shape that crosses itself comes in cleaned up (a union of one: what it fills) */
    const ws = resolveNode(node, ctx);
    if (ws.some((w) => [w.pts, ...(w.holes ?? [])].some((r) => selfCrosses(r, !!w.closed)))) node = { kids: [{ path: closedCmds }], op: 'union', name: s.tag };
    nodes.push(node);
  }
  const one: CadNode = nodes.length === 1 ? { ...nodes[0], name: 'SVG' } : { kids: nodes, name: 'SVG' };
  const n = resolveNode(one, ctx).reduce((s, w) => s + w.pts.length + (w.holes ?? []).reduce((t, h) => t + h.length, 0), 0);
  if (n > CAD_MAX_PTS) return `That comes to ${n} points once its curves are flattened (${CAD_MAX_PTS} at most). Import it smaller or simpler.`;
  return one;
}

/* ---------- importing big SVGs: fitted to the point limits ---------- */

export type Detail = 0 | 1 | 2;
export const DETAIL_NAMES = ['Low', 'Medium', 'High'] as const;
/* the share of the point budget each detail aims for (a little headroom always) */
const DETAIL_SHARE = [0.35, 0.65, 0.92];
interface Fitted { node: CadNode; pts: number; budget: number; simplified: boolean; dropped: number }
/* a path's subpaths as points (curves sampled every so often), in SVG units mapped through f */
function samplePath(cmds: PathCmd[], f: (x: number, y: number) => Pt, perCurve: number): { pts: Pt[]; closed: boolean }[] {
  const out: { pts: Pt[]; closed: boolean }[] = [];
  let cur: Pt[] | null = null, at: Pt = [0, 0];
  for (const c of cmds) {
    if (c[0] === 'M') { if (cur && cur.length > 1) out.push({ pts: cur, closed: false }); at = [c[1], c[2]]; cur = [f(c[1], c[2])]; }
    else if (c[0] === 'L') { at = [c[1], c[2]]; (cur ??= [f(at[0], at[1])]).push(f(c[1], c[2])); }
    else if (c[0] === 'C') {
      cur ??= [f(at[0], at[1])];
      for (let i = 1; i <= perCurve; i++) {
        const t = i / perCurve, u = 1 - t;
        const x = u * u * u * at[0] + 3 * u * u * t * c[1] + 3 * u * t * t * c[3] + t * t * t * c[5], y = u * u * u * at[1] + 3 * u * u * t * c[2] + 3 * u * t * t * c[4] + t * t * t * c[6];
        cur.push(f(x, y));
      }
      at = [c[5], c[6]];
    } else if (c[0] === 'Z') { if (cur && cur.length > 2) out.push({ pts: cur, closed: true }); cur = null; }
  }
  if (cur && cur.length > 1) out.push({ pts: cur, closed: false });
  return out;
}
function dp(pts: Pt[], eps: number): Pt[] {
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
const dpClosed = (r: Pt[], eps: number): Pt[] => {
  if (r.length < 4) return r;
  let fi = 0, far = 0;
  for (let i = 1; i < r.length; i++) { const d = (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2; if (d > far) { far = d; fi = i; } }
  return [...dp(r.slice(0, fi + 1), eps).slice(0, -1), ...dp([...r.slice(fi), r[0]], eps).slice(0, -1)];
};
const areaOf = (r: Pt[]) => { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; };
const lenOf = (r: Pt[], closed: boolean) => { let s = 0; for (let i = 0; i < (closed ? r.length : r.length - 1); i++) { const a = r[i], b = r[(i + 1) % r.length]; s += Math.hypot(b[0] - a[0], b[1] - a[1]); } return s; };

/* SVG text as walls about `at`, `width` tiles across, made to fit: at High detail its curves as they are when that fits;
   otherwise its filled shapes joined into one (overlaps merged), specks and hairlines dropped and every outline
   simplified until it fits the share of `budget` (points: the shape's own limit, or what the map has left) the detail
   asks for. Says why only when even the simplest version can't fit. */
export function importSvgFit(text: string, at: Pt, width: number, ctx: { w: number; h: number }, detail: Detail = 2, budget = CAD_MAX_PTS): Fitted | string {
  const room = Math.min(CAD_MAX_PTS, budget);
  if (room < 12) return 'The map has no points left for another shape. Simplify or delete one first.';
  const target = Math.max(12, Math.floor(room * DETAIL_SHARE[detail]));
  const shapes = svgShapes(text).slice(0, 4000);
  if (!shapes.length) return 'No paths or shapes found in that SVG.';
  /* as drawn, curves and all, when it's small enough */
  if (detail === 2 && shapes.length <= 64) {
    const exact = importSvg(text, at, width, ctx);
    if (typeof exact !== 'string') {
      const n = wallPts(resolveNode(exact, ctx));
      if (n <= target) return { node: exact, pts: n, budget: room, simplified: false, dropped: 0 };
    }
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const sh of shapes) for (const c of sh.cmds) for (let i = 1; i + 1 < c.length; i += 2) {
    const x = c[i] as number, y = c[i + 1] as number;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (!(Math.max(x1 - x0, y1 - y0) > 0)) return 'That SVG has no size.';
  const k = width / (x1 - x0 || Math.max(x1 - x0, y1 - y0)), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const f = (x: number, y: number): Pt => [at[0] + (x - mx) * k, at[1] + (y - my) * k];
  /* specks smaller than this go (tiles², and a hairline narrower than a tenth of a tile) */
  const minArea = 0.04 + 0.01 * (2 - detail), minLine = 0.3;
  const sets: Pt[][][] = [];
  const lines: Pt[][] = [];
  let dropped = 0;
  for (const sh of shapes) {
    const subs = samplePath(sh.cmds, f, 8);
    const rings = subs.filter((q) => (sh.open ? false : true)).map((q) => q.pts);
    if (sh.open) for (const q of subs) { if (lenOf(q.pts, false) >= minLine) lines.push(q.pts); else dropped++; }
    else if (rings.length) sets.push(rings.map((r) => dp(r, 0.002)));
  }
  /* overlapping fills joined: often far fewer points */
  let polys = sets.length ? unionShapes(sets) : [];
  polys = polys.filter((p) => { const a = areaOf(p[0]) - p.slice(1).reduce((s, h) => s + areaOf(h), 0); const ok = a >= minArea && (2 * a) / lenOf(p[0], true) >= 0.05; if (!ok) dropped++; return ok; });
  let eps = 0.004;
  for (let round = 0; round < 40; round++, eps *= 1.35) {
    const rings: Pt[][] = [];
    for (const p of polys) {
      const outer = dpClosed(p[0], eps);
      if (outer.length < 3 || areaOf(outer) < minArea) continue;
      rings.push(outer);
      for (const h of p.slice(1)) { const hr = dpClosed(h, eps); if (hr.length >= 3 && areaOf(hr) >= minArea * 0.5) rings.push(hr); }
    }
    const ls = lines.map((l) => dp(l, eps)).filter((l) => l.length >= 2);
    const total = rings.reduce((s, r) => s + r.length, 0) + ls.reduce((s, l) => s + l.length, 0);
    if (total > target * 1.15 && round < 39) continue;
    const toCmds = (r: Pt[], close: boolean): PathCmd[] => [...r.map((p, i): PathCmd => [i ? 'L' : 'M', snapCad(p[0]), snapCad(p[1])]), ...(close ? [['Z'] as PathCmd] : [])];
    const kids: CadNode[] = [];
    if (rings.length) {
      const solid: CadNode = { path: rings.flatMap((r) => toCmds(r, true)) };
      const ws = resolveNode(solid, ctx);
      kids.push(ws.some((w) => [w.pts, ...(w.holes ?? [])].some((r) => selfCrosses(r, true))) ? { kids: [solid], op: 'union' } : solid);
    }
    if (ls.length) kids.push({ path: ls.flatMap((l) => toCmds(l, false)) });
    if (!kids.length) return 'Nothing big enough is left of that SVG at this size. Import it bigger.';
    const node: CadNode = kids.length === 1 ? { ...kids[0], name: 'SVG' } : { kids, name: 'SVG' };
    const n = wallPts(resolveNode(node, ctx));
    if (n <= target || (n <= room && round >= 39)) return { node, pts: n, budget: room, simplified: true, dropped };
  }
  return 'Too much detail for one map: try a simpler image, or Low detail.';
}

/* ---------- text: a simple stroke font, 4 wide and 6 tall, y down ---------- */
const FONT: Record<string, string> = {
  A: '0,6 0,2 2,0 4,2 4,6|0,3.5 4,3.5', B: '0,0 0,6 3,6 4,5 4,4 3,3 0,3|0,0 3,0 4,1 4,2 3,3', C: '4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5', D: '0,0 0,6 2.5,6 4,4.5 4,1.5 2.5,0 0,0',
  E: '4,0 0,0 0,6 4,6|0,3 3,3', F: '4,0 0,0 0,6|0,3 3,3', G: '4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5 4,3.5 2.5,3.5', H: '0,0 0,6|4,0 4,6|0,3 4,3',
  I: '1,0 3,0|2,0 2,6|1,6 3,6', J: '1,0 4,0|3,0 3,5 2,6 1,6 0,5', K: '0,0 0,6|4,0 0,3.5|1.2,2.6 4,6', L: '0,0 0,6 4,6', M: '0,6 0,0 2,3 4,0 4,6', N: '0,6 0,0 4,6 4,0',
  O: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0', P: '0,6 0,0 3,0 4,1 4,2 3,3 0,3', Q: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0|2.5,4.5 4,6', R: '0,6 0,0 3,0 4,1 4,2 3,3 0,3|2,3 4,6',
  S: '4,1 3,0 1,0 0,1 0,2 1,3 3,3 4,4 4,5 3,6 1,6 0,5', T: '0,0 4,0|2,0 2,6', U: '0,0 0,5 1,6 3,6 4,5 4,0', V: '0,0 2,6 4,0', W: '0,0 1,6 2,3 3,6 4,0', X: '0,0 4,6|4,0 0,6', Y: '0,0 2,3 4,0|2,3 2,6', Z: '0,0 4,0 0,6 4,6',
  0: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0|0.5,5 3.5,1', 1: '1,1 2,0 2,6|1,6 3,6', 2: '0,1 1,0 3,0 4,1 4,2 0,6 4,6', 3: '0,1 1,0 3,0 4,1 4,2 3,3 4,4 4,5 3,6 1,6 0,5|1.5,3 3,3', 4: '3,6 3,0 0,4 4,4',
  5: '4,0 0,0 0,3 3,3 4,4 4,5 3,6 0,6', 6: '3,0 1,0 0,1 0,5 1,6 3,6 4,5 4,4 3,3 0,3', 7: '0,0 4,0 1.5,6', 8: '1,0 3,0 4,1 4,2 3,3 1,3 0,2 0,1 1,0|1,3 0,4 0,5 1,6 3,6 4,5 4,4 3,3', 9: '4,3 1,3 0,2 0,1 1,0 3,0 4,1 4,5 3,6 1,6',
  '-': '0.5,3 3.5,3', '!': '2,0 2,4|2,5.6 2,6', '?': '0,1 1,0 3,0 4,1 4,2 2,3.5 2,4.3|2,5.6 2,6', '.': '2,5.6 2,6', '+': '0.5,3 3.5,3|2,1.5 2,4.5', '/': '0,6 4,0', ':': '2,1.6 2,2|2,4.6 2,5',
};
export const FONT_CHARS = Object.keys(FONT).join('');
/* a basic font letter's strokes, in its own 4 × 6 box (y down) */
export const strokeGlyph = (c: string): Pt[][] => (FONT[c] ?? '').split('|').filter(Boolean).map((st) => st.split(' ').map((q) => q.split(',').map(Number) as Pt));
