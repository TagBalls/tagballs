/* The Draw wall tool's edits as pure functions over MapDef.drawn (a list of cad.ts CadNodes): finding and replacing
   nodes in the tree, a path as anchors and segments for node editing, booleans, groups, align and distribute, and the
   points the pointer snaps to. cadTool.tsx drives them; tests call them directly. */
import { PRIM_NAMES, arcPoints, curveThrough, dcos, dsin, datan2, migrate, nodeBox, primPath, primToPathNode, resolveNode, scaleAbout, snapCad, splitNode, transformNode, translate, type BoolOp, type CadNode, type Ctx, type Mat, type PathCmd, type Pt } from '../../shared/cad';

/* ---------- the tree ---------- */

/* where a node sits: its index in MapDef.drawn, then its index among each group's kids */
export type NodePath = number[];
export const samePath = (a: NodePath, b: NodePath) => a.length === b.length && a.every((v, i) => v === b[i]);
export const parentOf = (p: NodePath) => p.slice(0, -1);
export function getAt(list: CadNode[] | undefined, p: NodePath): CadNode | undefined {
  let n: CadNode | undefined = list?.[p[0]];
  for (const i of p.slice(1)) n = n?.kids?.[i];
  return n;
}
/* the list with the node at p replaced (null: removed; a group left with no kids goes too) */
export function setAt(list: CadNode[], p: NodePath, node: CadNode | null): CadNode[] {
  const [i, ...rest] = p;
  const out = list.slice();
  if (!rest.length) {
    if (node) out[i] = node;
    else out.splice(i, 1);
    return out;
  }
  const g = out[i];
  if (!g?.kids) return out;
  const kids = setAt(g.kids, rest, node);
  if (kids.length) out[i] = { ...g, kids };
  else out.splice(i, 1);
  return out;
}
/* every node path in the tree, depth first (for the outliner) */
export function walk(list: CadNode[], fn: (n: CadNode, p: NodePath, depth: number) => void, base: NodePath = []) {
  list.forEach((n, i) => {
    const p = [...base, i];
    fn(n, p, base.length);
    if (n.kids) walk(n.kids, fn, p);
  });
}
export function kindOf(n: CadNode): string {
  if (n.pts) return n.closed ? 'Drawn wall' : 'Drawn line';
  if (n.prim) return PRIM_NAMES[n.prim.k] ?? 'Shape';
  if (n.kids) return n.op ? ({ union: 'Union', sub: 'Subtract', and: 'Intersect', xor: 'Exclude', clip: 'Clip' } as const)[n.op] : 'Group';
  if (n.path) return n.path.some((c) => c[0] === 'Z') ? 'Path' : 'Line';
  return 'Shape';
}
export const labelOf = (n: CadNode) => n.name || kindOf(n);

/* nodes of the same parent, in list order (back to front) */
function siblings(paths: NodePath[]): NodePath[] | null {
  if (!paths.length) return null;
  const par = parentOf(paths[0]);
  if (!paths.every((p) => samePath(parentOf(p), par))) return null;
  return paths.slice().sort((a, b) => a[a.length - 1] - b[b.length - 1]);
}
/* Wraps sibling nodes into a new group (a boolean one with op) where the backmost was. For a subtract, the backmost
   is what's cut and the rest cut it. */
export function wrap(list: CadNode[], paths: NodePath[], op?: BoolOp): { list: CadNode[]; path: NodePath } | string {
  const sib = siblings(paths);
  if (!sib) return 'Pick shapes in the same group.';
  if (op && sib.length < 2) return 'Pick two or more shapes.';
  const par = parentOf(sib[0]);
  const parentKids = par.length ? getAt(list, par)?.kids ?? [] : list;
  const kids = sib.map((p) => parentKids[p[p.length - 1]]);
  /* each kid keeps its own shape; the group plays with the backmost's material and style */
  const g: CadNode = { kids: kids.map((k) => ({ ...k, ...(op ? { lock: undefined } : {}) })), ...(op ? { op } : {}) };
  if (op) {
    const first = kids[0];
    if (first.mat) g.mat = first.mat;
    if (first.style) g.style = first.style;
  }
  const at = sib[0][sib[0].length - 1];
  const idx = new Set(sib.map((p) => p[p.length - 1]));
  const nextKids: CadNode[] = [];
  parentKids.forEach((k, i) => {
    if (i === at) nextKids.push(g);
    else if (!idx.has(i)) nextKids.push(k);
  });
  const out = par.length ? setAt(list, par, { ...getAt(list, par)!, kids: nextKids }) : nextKids;
  return { list: out, path: [...par, at - [...idx].filter((i) => i < at).length] };
}
/* A group's kids back in its place (a boolean group's op is dropped: its shapes come back as they were). */
export function unwrap(list: CadNode[], p: NodePath): { list: CadNode[]; paths: NodePath[] } | string {
  const g = getAt(list, p);
  if (!g?.kids) return 'That is not a group.';
  const par = parentOf(p), at = p[p.length - 1];
  const parentKids = par.length ? getAt(list, par)?.kids ?? [] : list;
  /* the group's own modifiers and play go to each kid that has none */
  const kids = g.kids.map((k) => ({ ...k, mat: k.mat ?? g.mat, style: k.style ?? g.style, ...(g.mods && !g.op ? { mods: [...(k.mods ?? []), ...g.mods] } : {}) }));
  const next = [...parentKids.slice(0, at), ...kids, ...parentKids.slice(at + 1)].map(strip);
  const out = par.length ? setAt(list, par, { ...getAt(list, par)!, kids: next }) : next;
  return { list: out, paths: kids.map((_, i) => [...par, at + i]) };
}
/* drops undefined fields (so saved JSON stays small) */
function strip(n: CadNode): CadNode {
  const o = { ...n } as Record<string, unknown>;
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o as CadNode;
}
/* moves a node one step back (-1) or forward (1) among its siblings */
export function reorder(list: CadNode[], p: NodePath, dir: -1 | 1): { list: CadNode[]; path: NodePath } {
  const par = parentOf(p), at = p[p.length - 1];
  const parentKids = par.length ? getAt(list, par)?.kids ?? [] : list;
  const to = at + dir;
  if (to < 0 || to >= parentKids.length) return { list, path: p };
  const next = parentKids.slice();
  [next[at], next[to]] = [next[to], next[at]];
  return { list: par.length ? setAt(list, par, { ...getAt(list, par)!, kids: next }) : next, path: [...par, to] };
}
/* moves a top-level node to another index (drag in the outliner) */
export function moveTo(list: CadNode[], from: number, to: number): CadNode[] {
  const next = list.slice();
  const [n] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, n);
  return next;
}

/* ---------- align and distribute ---------- */
export type Align = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';
export function align(list: CadNode[], paths: NodePath[], how: Align, ctx: Ctx): CadNode[] {
  const boxes = paths.map((p) => nodeBox(getAt(list, p)!, ctx));
  if (boxes.some((b) => !b) || paths.length < 2) return list;
  const bs = boxes as { x0: number; y0: number; x1: number; y1: number }[];
  const X0 = Math.min(...bs.map((b) => b.x0)), X1 = Math.max(...bs.map((b) => b.x1)), Y0 = Math.min(...bs.map((b) => b.y0)), Y1 = Math.max(...bs.map((b) => b.y1));
  let out = list;
  paths.forEach((p, i) => {
    const b = bs[i];
    const dx = how === 'left' ? X0 - b.x0 : how === 'right' ? X1 - b.x1 : how === 'hcenter' ? (X0 + X1) / 2 - (b.x0 + b.x1) / 2 : 0;
    const dy = how === 'top' ? Y0 - b.y0 : how === 'bottom' ? Y1 - b.y1 : how === 'vcenter' ? (Y0 + Y1) / 2 - (b.y0 + b.y1) / 2 : 0;
    if (dx || dy) out = setAt(out, p, transformNode(getAt(out, p)!, translate(snapCad(dx), snapCad(dy))));
  });
  return out;
}
/* equal gaps between three or more shapes, across (x) or down (y) */
export function distribute(list: CadNode[], paths: NodePath[], axis: 'x' | 'y', ctx: Ctx): CadNode[] {
  if (paths.length < 3) return list;
  const items = paths.map((p) => ({ p, b: nodeBox(getAt(list, p)!, ctx)! })).filter((it) => it.b);
  const lo = (b: (typeof items)[0]['b']) => (axis === 'x' ? b.x0 : b.y0), hi = (b: (typeof items)[0]['b']) => (axis === 'x' ? b.x1 : b.y1);
  items.sort((a, b) => lo(a.b) + hi(a.b) - lo(b.b) - hi(b.b));
  const total = items.reduce((s, it) => s + hi(it.b) - lo(it.b), 0);
  const span = hi(items[items.length - 1].b) - lo(items[0].b);
  const gap = (span - total) / (items.length - 1);
  let at = lo(items[0].b), out = list;
  for (const it of items) {
    const d = snapCad(at - lo(it.b));
    if (d) out = setAt(out, it.p, transformNode(getAt(out, it.p)!, axis === 'x' ? translate(d, 0) : translate(0, d)));
    at += hi(it.b) - lo(it.b) + gap;
  }
  return out;
}

/* ---------- a path as anchors (node editing) ---------- */

export interface Anchor { p: Pt; hi?: Pt; ho?: Pt; t: 'c' | 's' | 'y' }
/* the segment from anchor i to the next: a line, a cubic (handles on the anchors) or an arc with bulge b */
export type Seg = { k: 'L' } | { k: 'C' } | { k: 'A'; b: number };
export interface Sub { a: Anchor[]; seg: Seg[]; closed: boolean; em: (Mat | 0)[] }

const eq = (a: Pt, b: Pt) => a[0] === b[0] && a[1] === b[1];
export function parsePath(cmds: PathCmd[], nt?: string, em?: (Mat | 0)[]): Sub[] {
  const subs: Sub[] = [];
  let cur: Sub | null = null;
  let ai = 0;
  const kind = () => (nt?.[ai++] as Anchor['t'] | undefined) ?? 'c';
  cmds.forEach((c, ci) => {
    const m = em?.[ci] || 0;
    if (c[0] === 'M') {
      cur = { a: [{ p: [c[1], c[2]], t: kind() }], seg: [], closed: false, em: [] };
      subs.push(cur);
      return;
    }
    if (!cur) return;
    const s = cur as Sub;
    const last = s.a[s.a.length - 1];
    if (c[0] === 'L') { s.seg.push({ k: 'L' }); s.em.push(m); s.a.push({ p: [c[1], c[2]], t: kind() }); }
    else if (c[0] === 'C') { last.ho = [c[1], c[2]]; s.seg.push({ k: 'C' }); s.em.push(m); s.a.push({ p: [c[5], c[6]], hi: [c[3], c[4]], t: kind() }); }
    else if (c[0] === 'A') { s.seg.push({ k: 'A', b: c[3] }); s.em.push(m); s.a.push({ p: [c[1], c[2]], t: kind() }); }
    else if (c[0] === 'Z') {
      s.closed = true;
      const end = s.a[s.a.length - 1];
      if (s.a.length > 1 && eq(end.p, s.a[0].p)) {
        /* the last command came back to the start: it is the closing segment */
        s.a.pop();
        if (end.hi) s.a[0].hi = end.hi;
        ai--;
      } else { s.seg.push({ k: 'L' }); s.em.push(m); }
      cur = null;
    }
  });
  return subs;
}
function buildPath(subs: Sub[]): { path: PathCmd[]; nt?: string; em?: (Mat | 0)[] } {
  const path: PathCmd[] = [], em: (Mat | 0)[] = [];
  let nt = '';
  const s = snapCad;
  for (const sub of subs) {
    if (!sub.a.length) continue;
    path.push(['M', s(sub.a[0].p[0]), s(sub.a[0].p[1])]); em.push(0);
    sub.a.forEach((a) => (nt += a.t));
    const n = sub.a.length, segs = sub.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const A = sub.a[i], B = sub.a[(i + 1) % n], g = sub.seg[i] ?? { k: 'L' }, m = sub.em[i] || 0;
      const closing = sub.closed && i === n - 1;
      if (closing && g.k === 'L') { path.push(['Z']); em.push(m); continue; }
      if (g.k === 'L') path.push(['L', s(B.p[0]), s(B.p[1])]);
      else if (g.k === 'C') { const c1 = A.ho ?? A.p, c2 = B.hi ?? B.p; path.push(['C', s(c1[0]), s(c1[1]), s(c2[0]), s(c2[1]), s(B.p[0]), s(B.p[1])]); }
      else path.push(['A', s(B.p[0]), s(B.p[1]), Math.round(g.b * 65536) / 65536]);
      em.push(m);
      if (closing) { path.push(['Z']); em.push(0); }
    }
    if (sub.closed && n === 1) { path.push(['Z']); em.push(0); }
  }
  return { path, ...(/[sy]/.test(nt) ? { nt } : {}), ...(em.some((m) => m) ? { em } : {}) };
}
/* a node with its path's anchors replaced */
export function withSubs(n: CadNode, subs: Sub[]): CadNode {
  const { path, nt, em } = buildPath(subs);
  const o: CadNode = { ...n, path };
  if (nt) o.nt = nt; else delete o.nt;
  if (em) o.em = em; else delete o.em;
  /* per-segment trims stay while the path keeps its commands */
  if (o.et && o.et.length !== path.length) delete o.et;
  return o;
}
/* the path command a subpath's segment is (for per-segment trims) */
export function segCmd(cmds: PathCmd[], si: number, i: number): number {
  let k = -1;
  for (let c = 0; c < cmds.length; c++) if (cmds[c][0] === 'M' && ++k === si) return c + 1 + i;
  return -1;
}
/* a node made editable as a path: old drawn walls and primitives become paths (they look the same) */
export function asPath(n: CadNode): CadNode {
  if (n.pts) return migrate(n);
  if (n.prim) return primToPathNode(n);
  return n;
}

/* the arc's middle point, from its ends and bulge */
export function arcMid(p: Pt, q: Pt, b: number): Pt {
  const dx = q[0] - p[0], dy = q[1] - p[1], d = Math.hypot(dx, dy) || 1;
  const s = (d / 2) * b;
  return [(p[0] + q[0]) / 2 + (dy / d) * s, (p[1] + q[1]) / 2 + (-dx / d) * s];
}
/* the bulge of an arc from p to q through the point m (its middle, roughly: m's distance off the chord) */
export function bulgeThrough(p: Pt, q: Pt, m: Pt): number {
  const dx = q[0] - p[0], dy = q[1] - p[1], d = Math.hypot(dx, dy) || 1;
  const s = ((m[0] - p[0]) * dy - (m[1] - p[1]) * dx) / d;
  return Math.max(-8, Math.min(8, (2 * s) / d));
}
/* the bulge of an arc from p to q that leaves p heading along (tx, ty) (a tangent arc) */
export function tangentBulge(p: Pt, q: Pt, tx: number, ty: number): number {
  const cx = q[0] - p[0], cy = q[1] - p[1];
  const cr = tx * cy - ty * cx, dt = tx * cx + ty * cy, l = Math.hypot(tx, ty) * Math.hypot(cx, cy);
  if (l < 1e-9) return 0;
  /* the arc turns twice the angle between the tangent and the chord: bulge = tan(that angle / 2) */
  return Math.max(-8, Math.min(8, cr / (l + dt || 1e-9)));
}
/* a point on segment i of a subpath at t (0..1), and the segment split there (for adding a node) */
export function splitSeg(sub: Sub, i: number, t: number): Sub {
  const n = sub.a.length, A = sub.a[i], B = sub.a[(i + 1) % n], g = sub.seg[i];
  const a = sub.a.map((x) => ({ ...x })), seg = sub.seg.slice(), em = sub.em.slice();
  let mid: Anchor;
  const lerp = (u: Pt, v: Pt, k: number): Pt => [u[0] + (v[0] - u[0]) * k, u[1] + (v[1] - u[1]) * k];
  if (g.k === 'C') {
    const p0 = A.p, p1 = A.ho ?? A.p, p2 = B.hi ?? B.p, p3 = B.p;
    const q0 = lerp(p0, p1, t), q1 = lerp(p1, p2, t), q2 = lerp(p2, p3, t), r0 = lerp(q0, q1, t), r1 = lerp(q1, q2, t), m = lerp(r0, r1, t);
    a[i].ho = q0;
    a[(i + 1) % n].hi = q2;
    mid = { p: m, hi: r0, ho: r1, t: 's' };
    seg.splice(i, 1, { k: 'C' }, { k: 'C' });
  } else if (g.k === 'A') {
    /* at the arc's middle: two arcs of half the sweep */
    const b = g.b, h = Math.abs(b) < 1e-9 ? 0 : (Math.sqrt(1 + b * b) - 1) / b;
    mid = { p: arcMid(A.p, B.p, b), t: 's' };
    seg.splice(i, 1, { k: 'A', b: h }, { k: 'A', b: h });
  } else {
    mid = { p: lerp(A.p, B.p, t), t: 'c' };
    seg.splice(i, 1, { k: 'L' }, { k: 'L' });
  }
  a.splice(i + 1, 0, mid);
  em.splice(i, 1, sub.em[i] ?? 0, sub.em[i] ?? 0);
  return { ...sub, a, seg, em };
}
/* a subpath without anchor i: the segments either side become one (a curve if either was) */
export function dropAnchor(sub: Sub, i: number): Sub | null {
  const n = sub.a.length;
  if (n <= (sub.closed ? 3 : 2)) return null;
  const a = sub.a.filter((_, j) => j !== i);
  let seg: Seg[], em: (Mat | 0)[];
  if (!sub.closed && i === 0) { seg = sub.seg.slice(1); em = sub.em.slice(1); }
  else if (!sub.closed && i === n - 1) { seg = sub.seg.slice(0, n - 2); em = sub.em.slice(0, n - 2); }
  else {
    const p = (i + n - 1) % n;
    const merged: Seg = sub.seg[p]?.k === 'C' || sub.seg[i]?.k === 'C' ? { k: 'C' } : { k: 'L' };
    const m = sub.em[p] ?? 0;
    if (sub.closed && i === 0) { seg = [...sub.seg.slice(1, n - 1), merged]; em = [...sub.em.slice(1, n - 1), m]; }
    else { seg = [...sub.seg.slice(0, i - 1), merged, ...sub.seg.slice(i + 1)]; em = [...sub.em.slice(0, i - 1), m, ...sub.em.slice(i + 1)]; }
  }
  return { ...sub, a, seg, em };
}
/* changes segment i's kind, keeping its shape as near as it can */
export function setSegKind(sub: Sub, i: number, k: Seg['k']): Sub {
  const n = sub.a.length, A = sub.a[i], B = sub.a[(i + 1) % n], g = sub.seg[i];
  const a = sub.a.map((x) => ({ ...x })), seg = sub.seg.slice();
  if (k === 'L') {
    delete a[i].ho;
    delete a[(i + 1) % n].hi;
    seg[i] = { k: 'L' };
  } else if (k === 'C') {
    if (g.k === 'A') {
      /* the arc's tangents, a third of the way along: close to the arc */
      const m = arcMid(A.p, B.p, g.b);
      a[i].ho = [A.p[0] + (m[0] - A.p[0]) * 0.66 + (B.p[0] - A.p[0]) * -0.02, A.p[1] + (m[1] - A.p[1]) * 0.66 + (B.p[1] - A.p[1]) * -0.02];
      a[(i + 1) % n].hi = [B.p[0] + (m[0] - B.p[0]) * 0.66, B.p[1] + (m[1] - B.p[1]) * 0.66];
    } else {
      a[i].ho ??= [A.p[0] + (B.p[0] - A.p[0]) / 3, A.p[1] + (B.p[1] - A.p[1]) / 3];
      a[(i + 1) % n].hi ??= [A.p[0] + ((B.p[0] - A.p[0]) * 2) / 3, A.p[1] + ((B.p[1] - A.p[1]) * 2) / 3];
    }
    seg[i] = { k: 'C' };
  } else {
    let b = 0.4142;
    if (g.k === 'C') b = bulgeThrough(A.p, B.p, bez(A.p, A.ho ?? A.p, B.hi ?? B.p, B.p, 0.5));
    delete a[i].ho;
    delete a[(i + 1) % n].hi;
    seg[i] = { k: 'A', b: Math.abs(b) < 0.02 ? 0.4142 : b };
  }
  return { ...sub, a, seg };
}
function bez(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const u = 1 - t;
  return [u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]];
}
/* points along segment i, for drawing and hit tests */
export function segPoints(sub: Sub, i: number): Pt[] {
  const n = sub.a.length, A = sub.a[i], B = sub.a[(i + 1) % n], g = sub.seg[i] ?? { k: 'L' };
  if (g.k === 'L') return [A.p, B.p];
  if (g.k === 'A') return [A.p, ...arcPoints(A.p, B.p, g.b)];
  const out: Pt[] = [];
  for (let k = 0; k <= 24; k++) out.push(bez(A.p, A.ho ?? A.p, B.hi ?? B.p, B.p, k / 24));
  return out;
}
/* moving one handle of a smooth or symmetric anchor turns the other with it (Alt breaks it: a corner) */
export function moveHandle(a: Anchor, which: 'hi' | 'ho', to: Pt, breakIt: boolean): Anchor {
  const o: Anchor = { ...a, [which]: to };
  if (breakIt) { o.t = 'c'; return o; }
  const other = which === 'hi' ? 'ho' : 'hi';
  if (a.t === 'c' || !a[other]) return o;
  const vx = to[0] - a.p[0], vy = to[1] - a.p[1], l = Math.hypot(vx, vy) || 1;
  const ol = a.t === 'y' ? l : Math.hypot(a[other]![0] - a.p[0], a[other]![1] - a.p[1]);
  o[other] = [a.p[0] - (vx / l) * ol, a.p[1] - (vy / l) * ol];
  return o;
}
/* an anchor switched corner ↔ smooth (smooth: handles along the line between its neighbours) */
export function toggleSmooth(sub: Sub, i: number): Sub {
  const n = sub.a.length, a = sub.a.map((x) => ({ ...x })), seg = sub.seg.slice();
  const A = a[i];
  if (A.t !== 'c' && (A.hi || A.ho)) {
    A.t = 'c';
    delete A.hi;
    delete A.ho;
    if (seg[i]?.k === 'C' && !a[(i + 1) % n].hi) seg[i] = { k: 'L' };
    const pi = (i + n - 1) % n;
    if ((sub.closed || i > 0) && seg[pi]?.k === 'C' && !a[pi].ho) seg[pi] = { k: 'L' };
    return { ...sub, a, seg };
  }
  const prev = sub.closed || i > 0 ? a[(i + n - 1) % n].p : A.p, next = sub.closed || i < n - 1 ? a[(i + 1) % n].p : A.p;
  const dx = next[0] - prev[0], dy = next[1] - prev[1], l = Math.hypot(dx, dy) || 1;
  const k = Math.min(Math.hypot(next[0] - A.p[0], next[1] - A.p[1]), Math.hypot(prev[0] - A.p[0], prev[1] - A.p[1])) / 3;
  A.t = 'y';
  if (sub.closed || i > 0) { A.hi = [A.p[0] - (dx / l) * k, A.p[1] - (dy / l) * k]; seg[(i + n - 1) % n] = { k: 'C' }; }
  if (sub.closed || i < n - 1) { A.ho = [A.p[0] + (dx / l) * k, A.p[1] + (dy / l) * k]; seg[i] = { k: 'C' }; }
  return { ...sub, a, seg };
}

/* ---------- the pen ---------- */
/* anchors placed with the pen as a path node (open, or closed back on its first anchor) */
export function penPath(anchors: Anchor[], segs: Seg[], closed: boolean): CadNode {
  return withSubs({}, [{ a: anchors, seg: segs, closed, em: segs.map(() => 0) }]);
}
/* a freehand stroke as a smooth path: the fewest points that keep its shape, then a curve through them */
export function freehandPath(raw: Pt[], closed: boolean, eps = 0.15): CadNode {
  const pts = simplifyPts(raw, eps);
  if (pts.length < 3) return { path: [['M', snapCad(pts[0][0]), snapCad(pts[0][1])], ...pts.slice(1).map((p): PathCmd => ['L', snapCad(p[0]), snapCad(p[1])])] };
  return { path: curveThrough(pts, closed), nt: 's'.repeat(pts.length) };
}
function simplifyPts(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const a = pts[i], b = pts[j], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    let best = -1, far = eps;
    for (let k = i + 1; k < j; k++) {
      const p = pts[k];
      const d = L < 1e-9 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs(dy * (p[0] - a[0]) - dx * (p[1] - a[1])) / L;
      if (d > far) { far = d; best = k; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([i, best], [best, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/* ---------- snapping ---------- */

export type SnapKind = 'vertex' | 'mid' | 'centre' | 'edge' | 'grid' | 'angle' | 'free';
interface Snapped { p: Pt; kind: SnapKind }
export interface SnapSet { pts: { p: Pt; kind: 'vertex' | 'mid' | 'centre' }[]; segs: [Pt, Pt][] }
/* what other shapes offer to snap to: their anchors and corners, the middles of straight edges, centres, and edges */
export function snapSet(list: CadNode[], ctx: Ctx, skip?: (i: number) => boolean): SnapSet {
  const pts: SnapSet['pts'] = [], segs: [Pt, Pt][] = [];
  list.forEach((n, i) => {
    if (skip?.(i) || n.hide) return;
    walk([n], (k) => {
      if (k.prim) pts.push({ p: [k.prim.x, k.prim.y], kind: 'centre' });
      if (k.path || k.prim) {
        for (const s of parsePath(k.path ?? primPath(k.prim!), k.nt)) {
          s.a.forEach((a, j) => {
            pts.push({ p: a.p, kind: 'vertex' });
            const b = s.a[(j + 1) % s.a.length];
            if ((s.closed || j < s.a.length - 1) && s.seg[j]?.k === 'L') pts.push({ p: [(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2], kind: 'mid' });
          });
        }
      }
    });
    const ws = resolveNode(n, ctx, i);
    for (const w of ws) {
      for (const r of w.closed ? [w.pts, ...(w.holes ?? [])] : [w.pts]) {
        for (let j = 0; j < (w.closed ? r.length : r.length - 1); j++) segs.push([r[j], r[(j + 1) % r.length]]);
        /* old drawn walls and boolean results: their corners too */
        if (n.pts || n.kids || n.mods) for (const p of r) if (r.length <= 64) pts.push({ p, kind: 'vertex' });
      }
    }
    const b = nodeBox(n, ctx);
    if (b && (n.kids || n.path)) pts.push({ p: [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], kind: 'centre' });
  });
  return { pts, segs };
}
/* The point the pointer snaps to. reach: how far (tiles) shape snaps pull. step: the grid (0: free). ref and angle:
   Shift's 15° steps from a reference point. */
export function snapPoint(at: Pt, o: { set?: SnapSet; reach: number; step: number; ref?: Pt | null; angle?: boolean; free?: boolean }): Snapped {
  if (o.angle && o.ref) {
    const dx = at[0] - o.ref[0], dy = at[1] - o.ref[1], l = Math.hypot(dx, dy);
    const a = Math.round(datan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
    const len = o.step ? Math.max(o.step, Math.round(l / o.step) * o.step) : l;
    return { p: [snapCad(o.ref[0] + dcos(a) * len), snapCad(o.ref[1] + dsin(a) * len)], kind: 'angle' };
  }
  if (o.free) return { p: [snapCad(at[0]), snapCad(at[1])], kind: 'free' };
  if (o.set) {
    let best: Snapped | null = null, bd = o.reach;
    for (const q of o.set.pts) {
      const d = Math.hypot(q.p[0] - at[0], q.p[1] - at[1]);
      /* corners win over middles at the same distance */
      const dd = q.kind === 'vertex' ? d * 0.8 : d;
      if (dd < bd) { bd = dd; best = { p: q.p, kind: q.kind }; }
    }
    if (best) return best;
    let be: Pt | null = null, bed = o.reach * 0.6;
    for (const [a, b] of o.set.segs) {
      const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / l2));
      const q: Pt = [a[0] + dx * t, a[1] + dy * t];
      const d = Math.hypot(q[0] - at[0], q[1] - at[1]);
      if (d < bed) { bed = d; be = q; }
    }
    if (be) return { p: [snapCad(be[0]), snapCad(be[1])], kind: 'edge' };
  }
  if (o.step) return { p: [Math.round(at[0] / o.step) * o.step, Math.round(at[1] / o.step) * o.step], kind: 'grid' };
  return { p: [snapCad(at[0]), snapCad(at[1])], kind: 'free' };
}
/* Typed dimensions: "3" (that long, the way the pointer points), "3,45" or "3<45" (3 long at 45°, 0° pointing right,
   counted anticlockwise as on paper), or "@2,-1" (that far across and down). Null when it doesn't read. */
export function typedPoint(text: string, from: Pt, toward: Pt): Pt | null {
  const t = text.trim();
  let m = /^@\s*(-?\d*\.?\d+)\s*[, ]\s*(-?\d*\.?\d+)$/.exec(t);
  if (m) return [snapCad(from[0] + Number(m[1])), snapCad(from[1] + Number(m[2]))];
  m = /^(\d*\.?\d+)\s*(?:[,<]\s*(-?\d*\.?\d+))?$/.exec(t);
  if (!m) return null;
  const len = Number(m[1]);
  if (!(len > 0)) return null;
  let ang: number;
  if (m[2] !== undefined) ang = (-Number(m[2]) * Math.PI) / 180;
  else ang = datan2(toward[1] - from[1], toward[0] - from[0]);
  return [snapCad(from[0] + dcos(ang) * len), snapCad(from[1] + dsin(ang) * len)];
}

/* ---------- duplicates ---------- */
export const moved = (n: CadNode, dx: number, dy: number) => transformNode(n, translate(snapCad(dx), snapCad(dy)));

/* ---------- round 2: crop, knife, same size, smart guides ---------- */

type B4 = { x0: number; y0: number; x1: number; y1: number };
/* Sibling shapes cut to a mask, kept live: a clip group (cad.ts op 'clip', its first kid the mask) where the backmost
   was. With a mask node given (the crop tool's rectangle), every picked shape is clipped to it; without, the frontmost
   picked shape is the mask and the rest are clipped to it. */
export function clipWith(list: CadNode[], paths: NodePath[], mask?: CadNode): { list: CadNode[]; path: NodePath } | string {
  const sib = siblings(paths);
  if (!sib) return 'Pick shapes in the same group.';
  if (!mask && sib.length < 2) return 'Pick a shape to clip and the shape to clip it to (in front).';
  const r = wrap(list, sib);
  if (typeof r === 'string') return r;
  const g = getAt(r.list, r.path)!;
  const kids = g.kids ?? [];
  const m = mask ?? kids[kids.length - 1];
  const rest = mask ? kids : kids.slice(0, -1);
  const strip = (n: CadNode): CadNode => { const o = { ...n }; delete o.lock; delete o.hide; return o; };
  return { list: setAt(r.list, r.path, { ...g, op: 'clip', kids: [{ ...strip(m), name: m.name ?? 'Mask' }, ...rest] }), path: r.path };
}
/* Shapes cut in two along the line from a to b (the knife): each one the segment crosses becomes its two halves, in
   its place. Paths of the new shapes, or why nothing was cut. */
export function knife(list: CadNode[], paths: NodePath[], a: Pt, b: Pt, ctx: Ctx): { list: CadNode[]; paths: NodePath[] } | string {
  let out = list;
  const made: NodePath[] = [];
  /* from the back of each list, so earlier indices stay put */
  const order = paths.slice().sort((p, q) => (p.length === q.length ? q[q.length - 1] - p[p.length - 1] : q.length - p.length));
  let cut = 0;
  for (const p of order) {
    const n = getAt(out, p);
    if (!n || n.lock) continue;
    const parts = splitNode(n, a, b, ctx);
    if (!parts) continue;
    cut++;
    const par = parentOf(p), at = p[p.length - 1];
    const kids = par.length ? getAt(out, par)?.kids ?? [] : out;
    const next = [...kids.slice(0, at), ...parts, ...kids.slice(at + 1)];
    out = par.length ? setAt(out, par, { ...getAt(out, par)!, kids: next }) : next;
    for (const m of made) if (m.length === p.length && samePath(parentOf(m), par) && m[m.length - 1] > at) m[m.length - 1]++;
    made.push([...par, at], [...par, at + 1]);
  }
  if (!cut) return 'Drag the knife right across a shape to cut it.';
  return { list: out, paths: made };
}
/* Every picked shape the size of the first picked (its width, its height or both), each about its own middle. */
export function sameSize(list: CadNode[], paths: NodePath[], how: 'w' | 'h' | 'both', ctx: Ctx): CadNode[] {
  if (paths.length < 2) return list;
  const key = getAt(list, paths[0]);
  const kb = key ? nodeBox(key, ctx) : null;
  if (!kb) return list;
  const W = kb.x1 - kb.x0, H = kb.y1 - kb.y0;
  let out = list;
  for (const p of paths.slice(1)) {
    const n = getAt(out, p);
    const b = n ? nodeBox(n, ctx) : null;
    if (!n || !b || n.lock) continue;
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    const sx = how !== 'h' && w > 1e-6 ? W / w : 1, sy = how !== 'w' && h > 1e-6 ? H / h : 1;
    if (Math.abs(sx - 1) < 1e-9 && Math.abs(sy - 1) < 1e-9) continue;
    out = setAt(out, p, transformNode(n, scaleAbout((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, sx, sy)));
  }
  return out;
}
/* Smart guides: the move (dx, dy) of a box adjusted so its edges or middle line up with another box's edges or middle
   (or the map's middle) when within reach, and the guide lines to draw for each match. */
export interface Guide { x?: number; y?: number; from: number; to: number }
export function smartSnap(box: B4, dx: number, dy: number, others: B4[], reach: number, mapMid?: Pt): { dx: number; dy: number; guides: Guide[] } {
  const b = { x0: box.x0 + dx, y0: box.y0 + dy, x1: box.x1 + dx, y1: box.y1 + dy };
  const xs = [b.x0, (b.x0 + b.x1) / 2, b.x1], ys = [b.y0, (b.y0 + b.y1) / 2, b.y1];
  let bx: { d: number; v: number } | null = null, by: { d: number; v: number } | null = null;
  const tx: number[] = [], ty: number[] = [];
  for (const o of others) { tx.push(o.x0, (o.x0 + o.x1) / 2, o.x1); ty.push(o.y0, (o.y0 + o.y1) / 2, o.y1); }
  if (mapMid) { tx.push(mapMid[0]); ty.push(mapMid[1]); }
  for (const t of tx) for (const x of xs) { const d = t - x; if (Math.abs(d) <= reach && (!bx || Math.abs(d) < Math.abs(bx.d))) bx = { d, v: t }; }
  for (const t of ty) for (const y of ys) { const d = t - y; if (Math.abs(d) <= reach && (!by || Math.abs(d) < Math.abs(by.d))) by = { d, v: t }; }
  const ndx = dx + (bx?.d ?? 0), ndy = dy + (by?.d ?? 0);
  const nb = { x0: box.x0 + ndx, y0: box.y0 + ndy, x1: box.x1 + ndx, y1: box.y1 + ndy };
  const guides: Guide[] = [];
  const near = (a: number, c: number) => Math.abs(a - c) < 1e-6;
  if (bx) {
    const v = bx.v;
    const hits = others.filter((o) => near(o.x0, v) || near(o.x1, v) || near((o.x0 + o.x1) / 2, v));
    const lo = Math.min(nb.y0, ...hits.map((o) => o.y0)), hi = Math.max(nb.y1, ...hits.map((o) => o.y1));
    guides.push({ x: v, from: hits.length ? lo : nb.y0 - 2, to: hits.length ? hi : nb.y1 + 2 });
  }
  if (by) {
    const v = by.v;
    const hits = others.filter((o) => near(o.y0, v) || near(o.y1, v) || near((o.y0 + o.y1) / 2, v));
    const lo = Math.min(nb.x0, ...hits.map((o) => o.x0)), hi = Math.max(nb.x1, ...hits.map((o) => o.x1));
    guides.push({ y: v, from: hits.length ? lo : nb.x0 - 2, to: hits.length ? hi : nb.x1 + 2 });
  }
  return { dx: ndx, dy: ndy, guides };
}
/* shapes (relative to their box's top left) for a shape stamp, and that box's size */
export function asStamp(nodes: CadNode[], ctx: Ctx): { cad: CadNode[]; w: number; h: number } | null {
  let b: B4 | null = null;
  for (const n of nodes) { const nb = nodeBox(n, ctx); if (nb) b = b ? { x0: Math.min(b.x0, nb.x0), y0: Math.min(b.y0, nb.y0), x1: Math.max(b.x1, nb.x1), y1: Math.max(b.y1, nb.y1) } : nb; }
  if (!b) return null;
  const ox = Math.floor(b.x0), oy = Math.floor(b.y0);
  return { cad: nodes.map((n) => { const m = transformNode(n, translate(-ox, -oy)); delete m.lock; delete m.hide; return m; }), w: b.x1 - ox, h: b.y1 - oy };
}
/* a shape stamp's shapes placed with their box's middle at `at` (one shape, or a group of them) */
export function fromStamp(cad: CadNode[], at: Pt, ctx: Ctx, name?: string): CadNode {
  const one: CadNode = cad.length === 1 ? cad[0] : { kids: cad, ...(name ? { name } : {}) };
  const b = nodeBox(one, ctx);
  if (!b) return one;
  return transformNode(one, translate(snapCad(at[0] - (b.x0 + b.x1) / 2), snapCad(at[1] - (b.y0 + b.y1) / 2)));
}
