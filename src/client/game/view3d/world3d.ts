/* The map as 3D geometry for the 3D views (view3d.ts): walls extruded from the same outlines the physics uses
   (tileOutline, wall pieces' polygons, drawn walls), low walls, sloped ramps, spikes, and each stacked floor at its
   own height. Coordinates: three's x is the map's x, z is the map's y, y is up (in tiles). */
import { isKnockDef } from '../../../shared/knock';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LOW_WALL, charAt, isDiagChar, isSolidChar, isVoidChar, tileOutline, type ParsedMap } from '../../../shared/map';
import ClipperLib from 'clipper-lib';
import { WALL_BAND_LIVE, wallBand } from '../wallBand';
import { terrainOf } from '../../../shared/terrain';
import { newRampSample, rampTile, rampTilePieces, tileSample } from '../../../shared/ramps';
import { isLayered, isOpenAir, isPlaneLayer } from '../../../shared/mapLayers';

export const WALL_H = 0.75;
export const LOW_H = 0.3;
const LAYER_H = 1.5;
/* a stacked floor's thickness at its open edges */
const SLAB = 0.22;

/* how high a layer's floor sits: stacked floors climb, planes (parallel areas) all sit on the ground */
export const layerBase = (m: ParsedMap, l: number) => (l && !isPlaneLayer(m, l) ? l * LAYER_H : 0);
/* the layers drawn with layer v in view: its plane alone, or every stacked floor */
export function layersShown(m: ParsedMap, v: number): number[] {
  const n = m.layers?.length ?? 1;
  if (!isLayered(m)) return [0];
  if (isPlaneLayer(m, v)) return [v];
  const out: number[] = [];
  for (let l = 0; l < n; l++) if (!isPlaneLayer(m, l)) out.push(l);
  return out;
}

/* growing vertex lists for one mesh */
class Geo {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  tri(a: number[], b: number[], c: number[], n: number[], uva?: number[], uvb?: number[], uvc?: number[]) {
    this.pos.push(...a, ...b, ...c);
    this.nor.push(...n, ...n, ...n);
    this.uv.push(...(uva ?? [0, 0]), ...(uvb ?? [0, 0]), ...(uvc ?? [0, 0]));
  }
  /* shade: a tone per vertex from its face's way (sideTone), for wall sides drawn with vertex colors */
  build(shade = false) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (shade) {
      const c = new Float32Array(this.nor.length);
      for (let i = 0; i < this.nor.length; i += 3) c.fill(sideTone(this.nor[i], this.nor[i + 2]), i, i + 3);
      g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    }
    g.computeBoundingSphere();
    return g;
  }
  get empty() {
    return this.pos.length === 0;
  }
}

/* A wall side's tone by the way it faces (three's x, z): south faces lightest, north darkest, west over east, so
   every block reads as a block from any camera, top-down most of all. */
const sideTone = (nx: number, nz: number) => 0.52 + 0.22 * nz - 0.08 * nx;

/* A vertical face along the floor edge a → b (map coords), from height y0 to y1 (y1 may differ per end), facing
   outward = n (map coords). Triangles wound to face n. */
function wallFace(g: Geo, a: readonly number[], b: readonly number[], y0: number, y1a: number, y1b: number, n: readonly number[]) {
  const A0 = [a[0], y0, a[1]], B0 = [b[0], y0, b[1]], B1 = [b[0], y1b, b[1]], A1 = [a[0], y1a, a[1]];
  const N = [n[0], 0, n[1]];
  /* the winding that faces N: (B0 - A0) × (A1 - A0) points along N when N is on the right of a → b */
  const ex = B0[0] - A0[0], ez = B0[2] - A0[2];
  /* cross((ex,0,ez),(0,1,0)) = (-ez, 0, ex) */
  const flip = -ez * N[0] + ex * N[2] < 0;
  if (!flip) {
    g.tri(A0, B0, B1, N);
    g.tri(A0, B1, A1, N);
  } else {
    g.tri(A0, B1, B0, N);
    g.tri(A0, A1, B1, N);
  }
}

/* a flat polygon's top at height y (fan; convex outlines only), uv from the map's still picture */
function topFan(g: Geo, poly: readonly (readonly number[])[], y: number, w: number, h: number) {
  const uv = (p: readonly number[]) => [p[0] / w, 1 - p[1] / h];
  for (let i = 1; i + 1 < poly.length; i++) {
    const a = poly[0], b = poly[i + 1], c = poly[i];
    g.tri([a[0], y, a[1]], [b[0], y, b[1]], [c[0], y, c[1]], [0, 1, 0], uv(a), uv(b), uv(c));
  }
}

/* signed area, map coords (y down): positive for tileOutline's winding, whose outside is (dy, -dx) of each edge */
function area(poly: readonly (readonly number[])[]) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s;
}
function outward(a: readonly number[], b: readonly number[], sign: number) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  return sign >= 0 ? [dy / l, -dx / l] : [-dy / l, dx / l];
}

/* A polygon with holes as a solid block from y0 to y1: triangulated top and its sides. */
function prism(top: Geo, side: Geo, ring: readonly (readonly number[])[], holes: readonly (readonly (readonly number[])[])[], y0: number, y1: number, w: number, h: number) {
  if (ring.length < 3) return;
  const v = (p: readonly number[]) => new THREE.Vector2(p[0], p[1]);
  const contour = ring.map(v), hv = holes.map((hh) => hh.map(v));
  const all = [...ring, ...holes.flat()];
  const tris = THREE.ShapeUtils.triangulateShape(contour, hv);
  const uv = (p: readonly number[]) => [p[0] / w, 1 - p[1] / h];
  for (const [i, j, k] of tris) {
    const a = all[i], b = all[j], c = all[k];
    /* face up: (b - a) × (c - a) in (x, z) must point +y */
    const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (cr < 0) top.tri([a[0], y1, a[1]], [b[0], y1, b[1]], [c[0], y1, c[1]], [0, 1, 0], uv(a), uv(b), uv(c));
    else top.tri([a[0], y1, a[1]], [c[0], y1, c[1]], [b[0], y1, b[1]], [0, 1, 0], uv(a), uv(c), uv(b));
  }
  for (const r of [ring, ...holes]) {
    const s = area(r);
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      wallFace(side, a, b, y0, y1, y1, outward(a, b, r === ring ? s : -s));
    }
  }
}

/* the lit strip along a wall top's rim, T inside it (n: the side's outward way) */
const RIM_T = 0.07;
function rimStrip(edge: Geo, a: readonly number[], b: readonly number[], n: readonly number[], yt: number) {
  const ai = [a[0] - n[0] * RIM_T, a[1] - n[1] * RIM_T], bi = [b[0] - n[0] * RIM_T, b[1] - n[1] * RIM_T];
  edge.tri([a[0], yt, a[1]], [bi[0], yt, bi[1]], [b[0], yt, b[1]], [0, 1, 0]);
  edge.tri([a[0], yt, a[1]], [ai[0], yt, ai[1]], [bi[0], yt, bi[1]], [0, 1, 0]);
}
function inRing(p: readonly number[], r: readonly (readonly number[])[]) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
/* The wall band's rings (wallBand.ts: outer rings one way round, holes the other) as solids from y to y + WALL_H: each
   hole goes to the smallest outer ring holding it; tops from the map's still picture, sides toned, the lit rim. */
/* a ring with a vertex wherever an edge crosses a tile line and at least every half tile, so a wall top lifted per
   vertex on terrain (view3d.ts liftTops) follows the ground along a long run instead of spanning it from its ends */
const BAND_STEP = 0.5;
function densify(r: readonly (readonly number[])[]): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], dx = b[0] - a[0], dy = b[1] - a[1];
    const ts = [0];
    for (const [p, d] of [[a[0], dx], [a[1], dy]]) {
      if (Math.abs(d) < 1e-9) continue;
      const lo = Math.min(p, p + d), hi = Math.max(p, p + d);
      for (let k = Math.floor(lo) + 1; k < hi; k++) ts.push((k - p) / d);
    }
    const n = Math.ceil(Math.hypot(dx, dy) / BAND_STEP);
    for (let k = 1; k < n; k++) ts.push(k / n);
    ts.sort((u, v) => u - v);
    let last = -1;
    for (const t of ts) {
      if (t - last < 1e-4 || t > 1 - 1e-4) continue;
      out.push([a[0] + dx * t, a[1] + dy * t]);
      last = t;
    }
  }
  return out;
}
/* The band cut into its pieces within each tile (a column strip at a time, then each tile of it), for a top that terrain
   lifts per vertex: no top triangle spans more than one tile, as the per-tile walls' tops did. Pieces with their holes. */
const CS = 4096;
function tilePieces(rings: readonly (readonly number[])[][]): { outer: number[][]; holes: number[][][] }[] {
  const C = ClipperLib, I = (r: readonly (readonly number[])[]) => r.map(([x, y]) => ({ X: Math.round(x * CS), Y: Math.round(y * CS) }));
  const rect = (x0: number, y0: number, x1: number, y1: number) => [{ X: x0 * CS, Y: y0 * CS }, { X: x1 * CS, Y: y0 * CS }, { X: x1 * CS, Y: y1 * CS }, { X: x0 * CS, Y: y1 * CS }];
  const subj = rings.map(I);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const r of rings) for (const [x, y] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const out: { outer: number[][]; holes: number[][][] }[] = [];
  const P = (q: { X: number; Y: number }[]) => q.map((v) => [v.X / CS, v.Y / CS]);
  for (let cx = Math.floor(x0); cx < x1; cx++) {
    const c = new C.Clipper();
    c.AddPaths(subj, C.PolyType.ptSubject, true);
    c.AddPath(rect(cx, Math.floor(y0) - 1, cx + 1, Math.ceil(y1) + 1), C.PolyType.ptClip, true);
    const strip: { X: number; Y: number }[][] = [];
    c.Execute(C.ClipType.ctIntersection, strip, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    if (!strip.length) continue;
    let sy0 = Infinity, sy1 = -Infinity;
    for (const r of strip) for (const v of r) { sy0 = Math.min(sy0, v.Y / CS); sy1 = Math.max(sy1, v.Y / CS); }
    for (let cy = Math.floor(sy0); cy < sy1; cy++) {
      const k = new C.Clipper();
      k.AddPaths(strip, C.PolyType.ptSubject, true);
      k.AddPath(rect(cx, cy, cx + 1, cy + 1), C.PolyType.ptClip, true);
      const tree = new C.PolyTree();
      k.Execute(C.ClipType.ctIntersection, tree, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
      const walk = (n: { Contour(): { X: number; Y: number }[]; Childs(): unknown[]; IsHole(): boolean }) => {
        for (const ch of n.Childs() as (typeof n)[]) {
          if (ch.IsHole()) continue;
          const holes = (ch.Childs() as (typeof n)[]).map((h) => P(h.Contour()));
          if (ch.Contour().length >= 3) out.push({ outer: P(ch.Contour()), holes });
          for (const h of ch.Childs() as (typeof n)[]) walk(h);
        }
      };
      walk(tree as unknown as Parameters<typeof walk>[0]);
    }
  }
  return out;
}
function bandSolids(rings0: readonly (readonly number[])[][], tops: Geo, sides: Geo, edge: Geo, y: number, W: number, H: number, tiled: boolean) {
  if (!rings0.length) return;
  /* on terrain: sides and rim with a vertex every tile line and half tile, tops cut per tile (each lifted to its ground) */
  const rings = tiled ? rings0.map(densify) : rings0.map((r) => r.map((p) => [p[0], p[1]]));
  if (tiled) {
    const none = new Geo();
    for (const pc of tilePieces(rings0)) prism(tops, none, pc.outer, pc.holes, y, y + WALL_H, W, H);
  }
  const ar = rings.map(area);
  let big = 0;
  for (let i = 1; i < rings.length; i++) if (Math.abs(ar[i]) > Math.abs(ar[big])) big = i;
  const outerSign = Math.sign(ar[big]);
  const outers = rings.map((_, i) => i).filter((i) => Math.sign(ar[i]) === outerSign);
  const holes = new Map<number, (readonly number[])[][]>(outers.map((i) => [i, []]));
  rings.forEach((r, i) => {
    if (Math.sign(ar[i]) === outerSign) return;
    let best = -1;
    for (const o of outers) if (inRing(r[0], rings[o]) && (best < 0 || Math.abs(ar[o]) < Math.abs(ar[best]))) best = o;
    if (best >= 0) holes.get(best)!.push(r);
  });
  const yt = y + WALL_H + 0.004;
  for (const o of outers) {
    if (tiled) {
      for (const r of [rings[o], ...holes.get(o)!]) {
        const s = area(r);
        for (let i = 0; i < r.length; i++) {
          const a = r[i], b = r[(i + 1) % r.length];
          wallFace(sides, a, b, y, y + WALL_H, y + WALL_H, outward(a, b, r === rings[o] ? s : -s));
        }
      }
    } else prism(tops, sides, rings[o], holes.get(o)!, y, y + WALL_H, W, H);
    for (const r of [rings[o], ...holes.get(o)!]) {
      const s = area(r);
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length];
        rimStrip(edge, a, b, outward(a, b, r === rings[o] ? s : -s), yt);
      }
    }
  }
}

interface LayerGeo {
  tops: THREE.BufferGeometry | null;
  sides: THREE.BufferGeometry | null;
  /* the border ring beyond the map's edge (no picture): plain wall color */
  rim: THREE.BufferGeometry | null;
  ramps: THREE.BufferGeometry | null;
  rampSides: THREE.BufferGeometry | null;
  /* the lit strip round the wall tops' rims */
  edge: THREE.BufferGeometry | null;
  spikes: { x: number; y: number }[];
}

/* One layer's solid geometry, standing on height `y`. `stacked`: a floor above the ground, whose open air (wall cells
   with no floor next to them) is left out, and whose floor gets a thin slab edge. */
export function buildLayer(m: ParsedMap, view: ParsedMap, l: number, y: number, stacked: boolean): LayerGeo {
  const W = m.w, H = m.h;
  const tops = new Geo(), sides = new Geo(), rim = new Geo(), ramps = new Geo(), rampSides = new Geo();
  const cover = view.cover;
  const inside = (x: number, yy: number) => x >= 0 && yy >= 0 && x < W && yy < H;
  /* the cell as walls go: a wall piece's or drawn wall's cell is floor here (their own shapes are added below) */
  const cellAt = (x: number, yy: number) => (inside(x, yy) && (cover?.[yy * W + x]) ? '.' : charAt(view, x, yy));
  /* (Knockout, shared/knock.ts: the platform floats in the void, so no wall round the map's edge) */
  const noFrame = isKnockDef(m.def);
  const skip = (x: number, yy: number) => (noFrame && !inside(x, yy)) || (stacked && (!inside(x, yy) || isOpenAir(view, x, yy)));
  /* each wall tile's outline as directed edges; a side two walls share appears both ways and cancels */
  const edges = new Map<string, [number[], number[]]>();
  const lows = new Map<string, [number[], number[]]>();
  const ek = (a: readonly number[], b: readonly number[]) => `${a[0]},${a[1]}>${b[0]},${b[1]}`;
  const addEdge = (set: Map<string, [number[], number[]]>, a: number[], b: number[]) => {
    const r = ek(b, a);
    if (set.has(r)) set.delete(r);
    else set.set(ek(a, b), [a, b]);
  };
  const band = WALL_BAND_LIVE.on && !stacked && !noFrame && !view.cover && !m.def.gravity ? wallBand(view) : null;
  const inBand = (x: number, yy: number) => {
    if (!inside(x, yy)) return true;
    const c = view.grid[yy][x];
    return !isVoidChar(c) && (isSolidChar(c) || isDiagChar(c));
  };
  for (let yy = -1; yy <= H; yy++) {
    for (let x = -1; x <= W; x++) {
      if (band && inBand(x, yy)) continue;
      const c = cellAt(x, yy);
      if (c === LOW_WALL) {
        const poly = [[x, yy], [x + 1, yy], [x + 1, yy + 1], [x, yy + 1]];
        topFan(tops, poly, y + LOW_H, W, H);
        for (let i = 0; i < 4; i++) addEdge(lows, poly[i], poly[(i + 1) % 4]);
        continue;
      }
      if (skip(x, yy)) continue;
      const poly = tileOutline(c, x, yy) as number[][] | null;
      if (!poly) continue;
      topFan(inside(x, yy) ? tops : rim, poly, y + WALL_H, W, H);
      for (let i = 0; i < poly.length; i++) addEdge(edges, poly[i], poly[(i + 1) % poly.length]);
    }
  }
  /* the edges left are the boundary between wall and floor: faces outward on the right of a → b (tileOutline winds
     clockwise on screen, so the outside of each edge is (dy, -dx)) */
  const onFrame = (p: number[]) => p[0] === -1 || p[1] === -1 || p[0] === W + 1 || p[1] === H + 1;
  const edge = new Geo();
  for (const [a, b] of edges.values()) {
    if (onFrame(a) && onFrame(b)) continue;
    const n = outward(a, b, 1);
    wallFace(sides, a, b, y, y + WALL_H, y + WALL_H, n);
    /* a thin lit strip along the top's rim, just inside it */
    const T = 0.07, yt = y + WALL_H + 0.004;
    const ai = [a[0] - n[0] * T, a[1] - n[1] * T], bi = [b[0] - n[0] * T, b[1] - n[1] * T];
    edge.tri([a[0], yt, a[1]], [bi[0], yt, bi[1]], [b[0], yt, b[1]], [0, 1, 0]);
    edge.tri([a[0], yt, a[1]], [ai[0], yt, ai[1]], [bi[0], yt, bi[1]], [0, 1, 0]);
  }
  if (band) bandSolids(band.rings, tops, sides, edge, y, W, H, !!terrainOf(m.def));
  for (const [a, b] of lows.values()) wallFace(sides, a, b, y, y + LOW_H, y + LOW_H, outward(a, b, 1));
  /* wall pieces (wallShapes.ts): their own polygons */
  for (const pc of view.wallPieces ?? []) for (const poly of pc.polys) prism(tops, sides, poly, [], y, y + WALL_H, W, H);
  /* drawn walls (cad.ts FlatWall): closed shapes with holes, and open lines as thin walls */
  for (const dw of view.drawn ?? []) {
    if (dw.ow && !dw.closed) continue;
    if (dw.closed) prism(tops, sides, dw.pts, dw.holes ?? [], y, y + WALL_H, W, H);
    else {
      const T = 0.07;
      for (let i = 0; i + 1 < dw.pts.length; i++) {
        const a = dw.pts[i], b = dw.pts[i + 1];
        const [nx, ny] = outward(a, b, 1);
        const q = [[a[0] + nx * T, a[1] + ny * T], [b[0] + nx * T, b[1] + ny * T], [b[0] - nx * T, b[1] - ny * T], [a[0] - nx * T, a[1] - ny * T]];
        prism(tops, sides, area(q) >= 0 ? q : q.reverse(), [], y, y + WALL_H, W, H);
      }
    }
  }
  /* a stacked floor's slab: a thin edge wherever its floor meets open air or the void */
  if (stacked) {
    const floorHere = (x: number, yy: number) => inside(x, yy) && !isOpenAir(view, x, yy) && cellAt(x, yy) !== ' ';
    const se = new Map<string, [number[], number[]]>();
    for (let yy = 0; yy < H; yy++) for (let x = 0; x < W; x++) {
      if (!floorHere(x, yy)) continue;
      const poly = [[x, yy], [x + 1, yy], [x + 1, yy + 1], [x, yy + 1]];
      for (let i = 0; i < 4; i++) addEdge(se, poly[i], poly[(i + 1) % 4]);
    }
    for (const [a, b] of se.values()) wallFace(rampSides, a, b, y - SLAB, y, y, outward(a, b, 1));
  }
  /* real ramps (shared/ramps.ts): each tile the plane the physics rolls on, its sides and lip down to the floor */
  const surf = newRampSample();
  for (let yy = 0; yy < H; yy++) {
    for (let x = 0; x < W; x++) {
      const r = rampTile(view, x, yy);
      if (!r) continue;
      const uv = (p: number[]) => [p[0] / W, 1 - p[2] / H];
      const { pieces, drops } = rampTilePieces(r.d, r.k, r.last);
      for (const pc of pieces) {
        const nl = Math.hypot(pc.hx, 1, pc.hy), n = [-pc.hx / nl, 1 / nl, -pc.hy / nl];
        const P = pc.pts.map(([fx, fy, h]) => [x + fx, y + h, yy + fy]);
        for (let i = 1; i + 1 < P.length; i++) ramps.tri(P[0], P[i + 1], P[i], n, uv(P[0]), uv(P[i + 1]), uv(P[i]));
      }
      /* sides and the lip: wherever the next cell isn't the same ramp, from the floor up to the surface along the edge
         (split where a diagonal tile's slope starts and ends) */
      const nb = [[0, -1], [1, 0], [0, 1], [-1, 0]];
      const C = [[0, 0], [1, 0], [1, 1], [0, 1]];
      const pOf = (q: number[]) => (q[0] - 0.5) * r.d[0] + (q[1] - 0.5) * r.d[1];
      const hOf = (q: number[], toward: number[]) => {
        tileSample(r.d, r.k, r.last, q[0] + (toward[0] - q[0]) * 1e-5 + (0.5 - q[0]) * 1e-5, q[1] + (toward[1] - q[1]) * 1e-5 + (0.5 - q[1]) * 1e-5, surf);
        return surf.h;
      };
      for (let i = 0; i < 4; i++) {
        if (charAt(view, x + nb[i][0], yy + nb[i][1]) === r.c) continue;
        const a = C[i], b = C[(i + 1) % 4];
        const ts = [0, 1];
        if (r.d[0] && r.d[1]) for (const pv of [-0.5, 0.5]) {
          const pa = pOf(a), pb = pOf(b);
          if ((pa - pv) * (pb - pv) < 0) ts.push((pv - pa) / (pb - pa));
        }
        ts.sort((m, n) => m - n);
        const at = (t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        for (let j = 0; j + 1 < ts.length; j++) {
          if (ts[j + 1] - ts[j] < 1e-9) continue;
          const qa = at(ts[j]), qb = at(ts[j + 1]), mid = at((ts[j] + ts[j + 1]) / 2);
          const ha = hOf(qa, mid), hb = hOf(qb, mid);
          if (ha < 0.01 && hb < 0.01) continue;
          const A = [x + qa[0], yy + qa[1]], B = [x + qb[0], yy + qb[1]];
          wallFace(rampSides, A, B, y, y + ha, y + hb, outward(A, B, 1));
        }
      }
      for (const [x0, y0, x1, y1, h] of drops) wallFace(rampSides, [x + x0, yy + y0], [x + x1, yy + y1], y, y + h, y + h, [r.d[0], r.d[1]]);
    }
  }
  /* spikes on this layer (black holes are spike features too, drawn flat) */
  const spikes: { x: number; y: number }[] = [];
  for (const f of m.features) if (f.type === 'spike' && !f.hole && (f.layer ?? 0) === l) spikes.push({ x: f.cx, y: f.cy });
  return {
    tops: tops.empty ? null : tops.build(),
    sides: sides.empty ? null : sides.build(true),
    rim: rim.empty ? null : rim.build(),
    ramps: ramps.empty ? null : ramps.build(),
    rampSides: rampSides.empty ? null : rampSides.build(true),
    edge: edge.empty ? null : edge.build(),
    spikes,
  };
}

/* A spike standing up, shared by every spike (instanced): light points all round and one up from a dark core, the
   upward point's tip red like the 2D spike's middle, so they read as dangerous from any angle. Colors per pack. */
export function spikeGeometry(point: string, core: string) {
  const parts: THREE.BufferGeometry[] = [];
  const paint = (g: THREE.BufferGeometry, hex: string) => {
    const c = new THREE.Color(hex), n = g.getAttribute('position').count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.Float32BufferAttribute(a, 3));
    g.deleteAttribute('uv');
    return g.index ? g.toNonIndexed() : g;
  };
  parts.push(paint(new THREE.IcosahedronGeometry(0.2, 0), core));
  const N = 8;
  for (let i = 0; i < N; i++) {
    const c = new THREE.ConeGeometry(0.08, 0.27, 6);
    /* point outward along +x, then round, alternating a little up and down */
    c.rotateZ(-Math.PI / 2 + (i % 2 ? 0.25 : -0.12));
    c.translate(0.27, 0, 0);
    c.rotateY((i / N) * Math.PI * 2);
    parts.push(paint(c, point));
  }
  const top = new THREE.ConeGeometry(0.08, 0.26, 6);
  top.translate(0, 0.27, 0);
  parts.push(paint(top, point));
  const tip = new THREE.SphereGeometry(0.06, 10, 8);
  tip.translate(0, 0.19, 0);
  parts.push(paint(tip, '#ff5d73'));
  const g = mergeGeometries(parts);
  g.translate(0, 0.24, 0);
  return g;
}

export function placeBoxes(place: { items: readonly (readonly [string, number, number])[] }): THREE.BufferGeometry | null {
  const parts: THREE.BufferGeometry[] = [];
  const col = new THREE.Color();
  for (const [k, x, y] of place.items) {
    continue;
  }
  return parts.length ? mergeGeometries(parts) : null;
}
