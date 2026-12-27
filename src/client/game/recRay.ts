import { Settings, Vec2 } from '../../shared/simData/geom';
import type { Vec2Value } from '../../shared/simData/geom';
import { UNITS_PER_METER } from '../../shared/constants';
import type { RecBody, RecFixture } from './rec';

const f = Math.fround;
/* Box2D's constants as the module has them (b2_lengthUnitsPerMeter set by native.ts initTb2 to UNITS_PER_METER) */
const LINEAR_SLOP = f(f(0.005) * f(UNITS_PER_METER));
const FLT_EPSILON = 2 ** -23;
const NORM_MIN = f(1000 * 2 ** -126);
const MAX_POLY = 8;

/* ---------- cosf and sinf: musl's (src/math/cosf.c, sinf.c, __cosdf.c, __sindf.c, __rem_pio2f.c), double inside ---- */
const C0 = -0x1ffffffd0c5e81 * 2 ** -54, C1 = 0x155553e1053a42 * 2 ** -57, C2 = -0x16c087e80f1e27 * 2 ** -62, C3 = 0x199342e0ee5069 * 2 ** -68;
const S1 = -0x15555554cbac77 * 2 ** -55, S2 = 0x111110896efbb2 * 2 ** -59, S3 = -0x1a00f9e2cae774 * 2 ** -65, S4 = 0x16cd878c3b46a7 * 2 ** -71;
const PIO2 = 1.5707963267948966, P1 = 1 * PIO2, P2 = 2 * PIO2, P3 = 3 * PIO2, P4 = 4 * PIO2;
const TOINT = 1.5 / 2 ** -52, INVPIO2 = 6.36619772367581382433e-1, PIO2_1 = 1.5707963109016418457, PIO2_1T = 1.58932547735281966916e-8, PIO4 = 0x1921fb6 * 2 ** -25;
const cosdf = (x: number) => {
  const z = x * x, w = z * z, r = C2 + z * C3;
  return f(1 + z * C0 + w * C1 + w * z * r);
};
const sindf = (x: number) => {
  const z = x * x, w = z * z, r = S3 + z * S4, s = z * x;
  return f(x + s * (S1 + z * S2) + s * w * r);
};
const F1 = new Float32Array(1), U1 = new Uint32Array(F1.buffer);
const bitsOf = (x: number) => ((F1[0] = x), U1[0]);
/* (a body's angle past 2^28 half turns: never in a game; Box2D's large reduction is not ported) */
const remPio2f = (x: number): [number, number] => {
  let fn = x * INVPIO2 + TOINT - TOINT, n = fn | 0;
  let y = x - fn * PIO2_1 - fn * PIO2_1T;
  if (y < -PIO4) {
    n--;
    fn--;
    y = x - fn * PIO2_1 - fn * PIO2_1T;
  } else if (y > PIO4) {
    n++;
    fn++;
    y = x - fn * PIO2_1 - fn * PIO2_1T;
  }
  return [n, y];
};
const BIG = 0x4dc90fdb;
function cosf(x: number): number {
  const u = bitsOf(x), sign = u >>> 31, ix = u & 0x7fffffff;
  if (ix <= 0x3f490fda) return ix < 0x39800000 ? 1 : cosdf(x);
  if (ix <= 0x407b53d1) {
    if (ix > 0x4016cbe3) return -cosdf(sign ? x + P2 : x - P2);
    return sign ? sindf(x + P1) : sindf(P1 - x);
  }
  if (ix <= 0x40e231d5) {
    if (ix > 0x40afeddf) return cosdf(sign ? x + P4 : x - P4);
    return sign ? sindf(-x - P3) : sindf(x - P3);
  }
  if (ix >= 0x7f800000) return x - x;
  if (ix >= BIG) return f(Math.cos(x));
  const [n, y] = remPio2f(x);
  switch (n & 3) {
    case 0: return cosdf(y);
    case 1: return sindf(-y);
    case 2: return -cosdf(y);
    default: return sindf(y);
  }
}
function sinf(x: number): number {
  const u = bitsOf(x), sign = u >>> 31, ix = u & 0x7fffffff;
  if (ix <= 0x3f490fda) return ix < 0x39800000 ? x : sindf(x);
  if (ix <= 0x407b53d1) {
    if (ix <= 0x4016cbe3) return sign ? -cosdf(x + P1) : cosdf(x - P1);
    return sindf(sign ? -(x + P2) : -(x - P2));
  }
  if (ix <= 0x40e231d5) {
    if (ix <= 0x40afeddf) return sign ? cosdf(x + P3) : -cosdf(x - P3);
    return sindf(sign ? x + P4 : x - P4);
  }
  if (ix >= 0x7f800000) return x - x;
  if (ix >= BIG) return f(Math.sin(x));
  const [n, y] = remPio2f(x);
  switch (n & 3) {
    case 0: return sindf(y);
    case 1: return cosdf(y);
    case 2: return sindf(-y);
    default: return -cosdf(y);
  }
}

/* ---------- float32 vectors (Box2D's math_functions.h) ---------- */
const dot = (ax: number, ay: number, bx: number, by: number) => f(f(ax * bx) + f(ay * by));
const cross = (ax: number, ay: number, bx: number, by: number) => f(f(ax * by) - f(ay * bx));
const finite = (x: number) => Number.isFinite(x);
/* b2Normalize */
function normalize(x: number, y: number): [number, number] {
  const ls = f(f(x * x) + f(y * y));
  if (ls > NORM_MIN) {
    const s = f(1 / f(Math.sqrt(ls)));
    return [f(s * x), f(s * y)];
  }
  return [0, 0];
}
/* b2GetLengthAndNormalize: [length, ux, uy] */
function lengthNorm(x: number, y: number): [number, number, number] {
  const ls = f(f(x * x) + f(y * y));
  if (ls > NORM_MIN) {
    const l = f(Math.sqrt(ls)), s = f(1 / l);
    return [l, f(s * x), f(s * y)];
  }
  return [0, 0, 0];
}

/* a cast's answer, in the shape's frame (b2CastOutput) */
interface Out { hit: boolean; fraction: number; px: number; py: number; nx: number; ny: number }
const miss = (): Out => ({ hit: false, fraction: 0, px: 0, py: 0, nx: 0, ny: 0 });
const overlap = (ox: number, oy: number): Out => ({ hit: true, fraction: 0, px: ox, py: oy, nx: 0, ny: 0 });

/* b2CastRayCircle */
function castCircle(cx: number, cy: number, r: number, ox: number, oy: number, dx: number, dy: number, maxF: number): Out {
  const sx = f(ox - cx), sy = f(oy - cy);
  const rr = f(r * r);
  const [length, ux, uy] = lengthNorm(dx, dy);
  const inside = () => f(f(sx * sx) + f(sy * sy)) < rr;
  if (length === 0) return inside() ? overlap(ox, oy) : miss();
  const t = -dot(sx, sy, ux, uy);
  const qx = f(sx + f(t * ux)), qy = f(sy + f(t * uy));
  const cc = dot(qx, qy, qx, qy);
  if (cc > rr) return miss();
  const h = f(Math.sqrt(f(rr - cc)));
  const fraction = f(t - h);
  if (fraction < 0 || f(maxF * length) < fraction) return inside() ? overlap(ox, oy) : miss();
  const hx = f(sx + f(fraction * ux)), hy = f(sy + f(fraction * uy));
  const [nx, ny] = normalize(hx, hy);
  return { hit: true, fraction: f(fraction / length), nx, ny, px: f(cx + f(r * nx)), py: f(cy + f(r * ny)) };
}

/* b2CastRayCapsule */
function castCapsule(v1x: number, v1y: number, v2x: number, v2y: number, radius: number, ox: number, oy: number, dx: number, dy: number, maxF: number): Out {
  const [capLen, ax, ay] = lengthNorm(f(v2x - v1x), f(v2y - v1y));
  if (capLen < FLT_EPSILON) return castCircle(v1x, v1y, radius, ox, oy, dx, dy, maxF);
  const qx = f(ox - v1x), qy = f(oy - v1y);
  const qa = dot(qx, qy, ax, ay);
  const qpx = f(qx + f(-qa * ax)), qpy = f(qy + f(-qa * ay));
  if (dot(qpx, qpy, qpx, qpy) < f(radius * radius)) {
    if (qa < 0) return castCircle(v1x, v1y, radius, ox, oy, dx, dy, maxF);
    if (qa > capLen) return castCircle(v2x, v2y, radius, ox, oy, dx, dy, maxF);
    return overlap(ox, oy);
  }
  let nx = ay, ny = -ax;
  const [rayLen, ux, uy] = lengthNorm(dx, dy);
  const den = f(f(-ax * uy) + f(ux * ay));
  if (-FLT_EPSILON < den && den < FLT_EPSILON) return miss();
  const b1x = f(qx - f(radius * nx)), b1y = f(qy - f(radius * ny));
  const b2x = f(qx + f(radius * nx)), b2y = f(qy + f(radius * ny));
  const invDen = f(1 / den);
  const s21 = f(f(f(ax * b1y) - f(b1x * ay)) * invDen);
  const s22 = f(f(f(ax * b2y) - f(b2x * ay)) * invDen);
  let s2: number, bx: number, by: number;
  if (s21 < s22) {
    s2 = s21;
    bx = b1x;
    by = b1y;
  } else {
    s2 = s22;
    bx = b2x;
    by = b2y;
    nx = -nx;
    ny = -ny;
  }
  if (s2 < 0 || f(maxF * rayLen) < s2) return miss();
  const s1 = f(f(f(-bx * uy) + f(ux * by)) * invDen);
  if (s1 < 0) return castCircle(v1x, v1y, radius, ox, oy, dx, dy, maxF);
  if (capLen < s1) return castCircle(v2x, v2y, radius, ox, oy, dx, dy, maxF);
  const t = f(s1 / capLen), t1 = f(1 - t);
  const lx = f(f(t1 * v1x) + f(t * v2x)), ly = f(f(t1 * v1y) + f(t * v2y));
  return { hit: true, fraction: f(s2 / rayLen), px: f(lx + f(radius * nx)), py: f(ly + f(radius * ny)), nx, ny };
}

/* ---------- GJK (distance.c b2ComputeShapeDistance) for a polygon (proxy A) against one point (proxy B) ---------- */
interface SV { wAx: number; wAy: number; wBx: number; wBy: number; wx: number; wy: number; a: number; iA: number; iB: number }
const sv = (): SV => ({ wAx: 0, wAy: 0, wBx: 0, wBy: 0, wx: 0, wy: 0, a: 0, iA: 0, iB: 0 });
const put = (d: SV, s: SV) => {
  d.wAx = s.wAx;
  d.wAy = s.wAy;
  d.wBx = s.wBx;
  d.wBy = s.wBy;
  d.wx = s.wx;
  d.wy = s.wy;
  d.a = s.a;
  d.iA = s.iA;
  d.iB = s.iB;
};
interface Simplex { v: [SV, SV, SV]; count: number }
interface Cache { count: number; iA: number[]; iB: number[] }
interface Dist { distance: number; pAx: number; pAy: number; pBx: number; pBy: number; nx: number; ny: number }

function support(pts: number[], n: number, dx: number, dy: number) {
  let best = 0, bestV = dot(pts[0], pts[1], dx, dy);
  for (let i = 1; i < n; i++) {
    const v = dot(pts[2 * i], pts[2 * i + 1], dx, dy);
    if (v > bestV) {
      best = i;
      bestV = v;
    }
  }
  return best;
}
/* (b2SolveSimplex2: the search direction) */
function solve2(s: Simplex): [number, number] {
  const [v1, v2] = s.v;
  const w1x = v1.wx, w1y = v1.wy, w2x = v2.wx, w2y = v2.wy;
  const ex = f(w2x - w1x), ey = f(w2y - w1y);
  const d12_2 = -dot(w1x, w1y, ex, ey);
  if (d12_2 <= 0) {
    v1.a = 1;
    s.count = 1;
    return [-w1x, -w1y];
  }
  const d12_1 = dot(w2x, w2y, ex, ey);
  if (d12_1 <= 0) {
    v2.a = 1;
    s.count = 1;
    put(v1, v2);
    return [-w2x, -w2y];
  }
  const inv = f(1 / f(d12_1 + d12_2));
  v1.a = f(d12_1 * inv);
  v2.a = f(d12_2 * inv);
  s.count = 2;
  const c = cross(f(w1x + w2x), f(w1y + w2y), ex, ey);
  return [f(-c * ey), f(c * ex)];
}
function solve3(s: Simplex): [number, number] {
  const [v1, v2, v3] = s.v;
  const w1x = v1.wx, w1y = v1.wy, w2x = v2.wx, w2y = v2.wy, w3x = v3.wx, w3y = v3.wy;
  const e12x = f(w2x - w1x), e12y = f(w2y - w1y);
  const d12_1 = dot(w2x, w2y, e12x, e12y), d12_2 = -dot(w1x, w1y, e12x, e12y);
  const e13x = f(w3x - w1x), e13y = f(w3y - w1y);
  const d13_1 = dot(w3x, w3y, e13x, e13y), d13_2 = -dot(w1x, w1y, e13x, e13y);
  const e23x = f(w3x - w2x), e23y = f(w3y - w2y);
  const d23_1 = dot(w3x, w3y, e23x, e23y), d23_2 = -dot(w2x, w2y, e23x, e23y);
  const n123 = cross(e12x, e12y, e13x, e13y);
  const d123_1 = f(n123 * cross(w2x, w2y, w3x, w3y));
  const d123_2 = f(n123 * cross(w3x, w3y, w1x, w1y));
  const d123_3 = f(n123 * cross(w1x, w1y, w2x, w2y));
  const dir = (ax: number, ay: number, bx: number, by: number, ex: number, ey: number): [number, number] => {
    const c = cross(f(ax + bx), f(ay + by), ex, ey);
    return [f(-c * ey), f(c * ex)];
  };
  if (d12_2 <= 0 && d13_2 <= 0) {
    v1.a = 1;
    s.count = 1;
    return [-w1x, -w1y];
  }
  if (d12_1 > 0 && d12_2 > 0 && d123_3 <= 0) {
    const inv = f(1 / f(d12_1 + d12_2));
    v1.a = f(d12_1 * inv);
    v2.a = f(d12_2 * inv);
    s.count = 2;
    return dir(w1x, w1y, w2x, w2y, e12x, e12y);
  }
  if (d13_1 > 0 && d13_2 > 0 && d123_2 <= 0) {
    const inv = f(1 / f(d13_1 + d13_2));
    v1.a = f(d13_1 * inv);
    v3.a = f(d13_2 * inv);
    s.count = 2;
    put(v2, v3);
    return dir(w1x, w1y, w3x, w3y, e13x, e13y);
  }
  if (d12_1 <= 0 && d23_2 <= 0) {
    v2.a = 1;
    s.count = 1;
    put(v1, v2);
    return [-w2x, -w2y];
  }
  if (d13_1 <= 0 && d23_1 <= 0) {
    v3.a = 1;
    s.count = 1;
    put(v1, v3);
    return [-w3x, -w3y];
  }
  if (d23_1 > 0 && d23_2 > 0 && d123_1 <= 0) {
    const inv = f(1 / f(d23_1 + d23_2));
    v2.a = f(d23_1 * inv);
    v3.a = f(d23_2 * inv);
    s.count = 2;
    put(v1, v3);
    return dir(w2x, w2y, w3x, w3y, e23x, e23y);
  }
  const inv = f(1 / f(f(d123_1 + d123_2) + d123_3));
  v1.a = f(d123_1 * inv);
  v2.a = f(d123_2 * inv);
  v3.a = f(d123_3 * inv);
  s.count = 3;
  return [0, 0];
}
/* (b2ComputeWitnessPoints: [ax, ay, bx, by]) */
function witness(s: Simplex): [number, number, number, number] {
  const [v1, v2, v3] = s.v;
  if (s.count === 1) return [v1.wAx, v1.wAy, v1.wBx, v1.wBy];
  if (s.count === 2) return [f(f(v1.a * v1.wAx) + f(v2.a * v2.wAx)), f(f(v1.a * v1.wAy) + f(v2.a * v2.wAy)), f(f(v1.a * v1.wBx) + f(v2.a * v2.wBx)), f(f(v1.a * v1.wBy) + f(v2.a * v2.wBy))];
  const ax = f(f(f(v1.a * v1.wAx) + f(v2.a * v2.wAx)) + f(v3.a * v3.wAx)), ay = f(f(f(v1.a * v1.wAy) + f(v2.a * v2.wAy)) + f(v3.a * v3.wAy));
  return [ax, ay, ax, ay];
}
const keep = (s: Simplex, c: Cache) => {
  c.count = s.count;
  for (let i = 0; i < s.count; i++) {
    c.iA[i] = s.v[i].iA;
    c.iB[i] = s.v[i].iB;
  }
};
/* proxy A: the polygon's points (x, y pairs, n of them); proxy B: the point (bx, by) moved by (tx, ty), radii not used */
function distance(pts: number[], n: number, bx: number, by: number, tx: number, ty: number, cache: Cache): Dist {
  /* (b2TransformPoint with the identity rotation and the translation) */
  const lbx = f(f(f(1 * bx) - f(0 * by)) + tx), lby = f(f(f(0 * bx) + f(1 * by)) + ty);
  const s: Simplex = { v: [sv(), sv(), sv()], count: cache.count };
  for (let i = 0; i < s.count; i++) {
    const v = s.v[i];
    v.iA = cache.iA[i];
    v.iB = cache.iB[i];
    v.wAx = pts[2 * v.iA];
    v.wAy = pts[2 * v.iA + 1];
    v.wBx = lbx;
    v.wBy = lby;
    v.wx = f(v.wAx - v.wBx);
    v.wy = f(v.wAy - v.wBy);
    v.a = -1;
  }
  if (s.count === 0) {
    const v = s.v[0];
    v.iA = 0;
    v.iB = 0;
    v.wAx = pts[0];
    v.wAy = pts[1];
    v.wBx = lbx;
    v.wBy = lby;
    v.wx = f(v.wAx - v.wBx);
    v.wy = f(v.wAy - v.wBy);
    v.a = 1;
    s.count = 1;
  }
  let nux = 0, nuy = 0;
  const saveA = [0, 0, 0], saveB = [0, 0, 0];
  for (let it = 0; it < 20; ) {
    const saveCount = s.count;
    for (let i = 0; i < saveCount; i++) {
      saveA[i] = s.v[i].iA;
      saveB[i] = s.v[i].iB;
    }
    let d: [number, number] = [0, 0];
    if (s.count === 1) d = [-s.v[0].wx, -s.v[0].wy];
    else if (s.count === 2) d = solve2(s);
    else if (s.count === 3) d = solve3(s);
    if (s.count === 3 || dot(d[0], d[1], d[0], d[1]) < NORM_MIN) {
      keep(s, cache);
      const [ax, ay, bx2, by2] = witness(s);
      return { distance: 0, pAx: ax, pAy: ay, pBx: bx2, pBy: by2, nx: 0, ny: 0 };
    }
    nux = d[0];
    nuy = d[1];
    const v = s.v[s.count];
    v.iA = support(pts, n, d[0], d[1]);
    v.wAx = pts[2 * v.iA];
    v.wAy = pts[2 * v.iA + 1];
    v.iB = 0;
    v.wBx = lbx;
    v.wBy = lby;
    v.wx = f(v.wAx - v.wBx);
    v.wy = f(v.wAy - v.wBy);
    ++it;
    let dup = false;
    for (let i = 0; i < saveCount; i++) {
      if (v.iA === saveA[i] && v.iB === saveB[i]) {
        dup = true;
        break;
      }
    }
    if (dup) break;
    s.count += 1;
  }
  const [nx, ny] = normalize(nux, nuy);
  const [ax, ay, bx2, by2] = witness(s);
  keep(s, cache);
  const ddx = f(bx2 - ax), ddy = f(by2 - ay);
  return { distance: f(Math.sqrt(f(f(ddx * ddx) + f(ddy * ddy)))), pAx: ax, pAy: ay, pBx: bx2, pBy: by2, nx, ny };
}
/* b2CastRayPolygon with a radius: b2CastShape (conservative advancement) of the point along the ray, proxy B's radius 0 */
function castPolygon(pts: number[], n: number, radius: number, ox: number, oy: number, dx: number, dy: number, maxF: number): Out {
  const rest = f(f(radius + 0) - LINEAR_SLOP), target = LINEAR_SLOP > rest ? LINEAR_SLOP : rest;
  const tolerance = f(0.25 * LINEAR_SLOP);
  const cache: Cache = { count: 0, iA: [0, 0, 0], iB: [0, 0, 0] };
  let fraction = 0, tx = 0, ty = 0;
  for (let it = 0; it < 20; it++) {
    const d = distance(pts, n, ox, oy, tx, ty, cache);
    if (d.distance < f(target + tolerance)) {
      if (it === 0) {
        const c1x = f(d.pAx + f(radius * d.nx)), c1y = f(d.pAy + f(radius * d.ny));
        const c2x = f(d.pBx + f(-0 * d.nx)), c2y = f(d.pBy + f(-0 * d.ny));
        return { hit: true, fraction: 0, px: f(f(f(1 - 0.5) * c1x) + f(0.5 * c2x)), py: f(f(f(1 - 0.5) * c1y) + f(0.5 * c2y)), nx: 0, ny: 0 };
      }
      return { hit: true, fraction, px: f(d.pAx + f(radius * d.nx)), py: f(d.pAy + f(radius * d.ny)), nx: d.nx, ny: d.ny };
    }
    const den = dot(dx, dy, d.nx, d.ny);
    if (den >= 0) return miss();
    fraction = f(fraction + f(f(target - d.distance) / den));
    if (fraction >= maxF) return miss();
    tx = f(0 + f(fraction * dx));
    ty = f(0 + f(fraction * dy));
  }
  return miss();
}

/* ---------- Box2D's hull (hull.c b2ComputeHull) of a polygon's points, float32 ---------- */
const distSq = (ax: number, ay: number, bx: number, by: number) => {
  const cx = f(bx - ax), cy = f(by - ay);
  return f(f(cx * cx) + f(cy * cy));
};
type P = [number, number];
function recurseHull(p1: P, p2: P, ps: P[]): P[] {
  if (!ps.length) return [];
  const [ex, ey] = normalize(f(p2[0] - p1[0]), f(p2[1] - p1[1]));
  const right: P[] = [];
  let bestIndex = 0, bestDistance = cross(f(ps[0][0] - p1[0]), f(ps[0][1] - p1[1]), ex, ey);
  if (bestDistance > 0) right.push(ps[0]);
  for (let i = 1; i < ps.length; i++) {
    const d = cross(f(ps[i][0] - p1[0]), f(ps[i][1] - p1[1]), ex, ey);
    if (d > bestDistance) {
      bestIndex = i;
      bestDistance = d;
    }
    if (d > 0) right.push(ps[i]);
  }
  if (bestDistance < f(2 * LINEAR_SLOP)) return [];
  const best = ps[bestIndex];
  return [...recurseHull(p1, best, right), best, ...recurseHull(best, p2, right)];
}
/* the hull's points as x, y pairs; [] when Box2D's hull fails (tb2 then makes no shape) */
function hullOf(points: P[]): number[] {
  if (points.length < 3 || points.length > MAX_POLY) return [];
  const ls = LINEAR_SLOP, tolSqr = f(f(0.25 * ls) * ls);
  let lox = 3.4028234663852886e38, loy = lox, hix = -lox, hiy = -lox;
  const ps: P[] = [];
  for (const v of points) {
    lox = lox < v[0] ? lox : v[0];
    loy = loy < v[1] ? loy : v[1];
    hix = hix > v[0] ? hix : v[0];
    hiy = hiy > v[1] ? hiy : v[1];
    if (ps.every((q) => !(distSq(v[0], v[1], q[0], q[1]) < tolSqr))) ps.push(v);
  }
  if (ps.length < 3) return [];
  const cx = f(0.5 * f(lox + hix)), cy = f(0.5 * f(loy + hiy));
  let f1 = 0, dsq1 = distSq(cx, cy, ps[0][0], ps[0][1]);
  for (let i = 1; i < ps.length; i++) {
    const d = distSq(cx, cy, ps[i][0], ps[i][1]);
    if (d > dsq1) {
      f1 = i;
      dsq1 = d;
    }
  }
  const p1 = ps[f1];
  ps[f1] = ps[ps.length - 1];
  ps.length -= 1;
  let f2 = 0, dsq2 = distSq(p1[0], p1[1], ps[0][0], ps[0][1]);
  for (let i = 1; i < ps.length; i++) {
    const d = distSq(p1[0], p1[1], ps[i][0], ps[i][1]);
    if (d > dsq2) {
      f2 = i;
      dsq2 = d;
    }
  }
  const p2 = ps[f2];
  ps[f2] = ps[ps.length - 1];
  ps.length -= 1;
  const right: P[] = [], left: P[] = [];
  const [ex, ey] = normalize(f(p2[0] - p1[0]), f(p2[1] - p1[1]));
  for (const q of ps) {
    const d = cross(f(q[0] - p1[0]), f(q[1] - p1[1]), ex, ey);
    if (d >= f(2 * ls)) right.push(q);
    else if (d <= f(-2 * ls)) left.push(q);
  }
  const h1 = recurseHull(p1, p2, right), h2 = recurseHull(p2, p1, left);
  if (!h1.length && !h2.length) return [];
  const hull: P[] = [p1, ...h1, p2, ...h2];
  for (let searching = true; searching && hull.length > 2; ) {
    searching = false;
    for (let i = 0; i < hull.length; i++) {
      const s1 = hull[i], s2 = hull[(i + 1) % hull.length], s3 = hull[(i + 2) % hull.length];
      const [rx, ry] = normalize(f(s3[0] - s1[0]), f(s3[1] - s1[1]));
      if (cross(f(s2[0] - s1[0]), f(s2[1] - s1[1]), rx, ry) <= f(2 * ls)) {
        hull.splice((i + 1) % hull.length, 1);
        searching = true;
        break;
      }
    }
  }
  if (hull.length < 3) return [];
  return hull.flat();
}

/* ---------- a fixture's Box2D shapes, as B3World.buildShapes makes them ---------- */
type Part = { k: 'circle'; x: number; y: number; r: number } | { k: 'capsule'; x1: number; y1: number; x2: number; y2: number; r: number } | { k: 'polygon'; pts: number[]; n: number; r: number };
/* eslint-disable @typescript-eslint/no-explicit-any */
function partsOf(fx: RecFixture): Part[] {
  const s = fx.shape as any, t = fx.shape.getType(), skin = f(2 * Settings.linearSlop);
  const capsule = (p: Vec2Value, q: Vec2Value): Part[] => {
    const x1 = f(p.x), y1 = f(p.y), x2 = f(q.x), y2 = f(q.y);
    if (![x1, y1, x2, y2].every(finite)) return [];
    /* (b2CreateCapsuleShape refuses one no longer than the linear slop) */
    if (distSq(x1, y1, x2, y2) <= f(LINEAR_SLOP * LINEAR_SLOP)) return [];
    return [{ k: 'capsule', x1, y1, x2, y2, r: skin }];
  };
  if (t === 'circle') {
    const x = f(s.m_p.x), y = f(s.m_p.y), r = f(s.m_radius);
    return finite(x) && finite(y) && finite(r) && r >= 0 ? [{ k: 'circle', x, y, r }] : [];
  }
  if (t === 'edge') return capsule(s.m_vertex1, s.m_vertex2);
  if (t === 'chain') {
    const v = s.m_vertices as Vec2Value[], out: Part[] = [];
    for (let i = 0, n = s.getChildCount() as number; i < n; i++) {
      const p = v[i], q = v[i + 1];
      if (p.x === q.x && p.y === q.y) continue;
      out.push(...capsule(p, q));
    }
    return out;
  }
  if (t === 'polygon') {
    const v = (s.m_vertices as Vec2Value[]).slice(0, MAX_POLY).map((p): P => [f(p.x), f(p.y)]);
    const pts = hullOf(v);
    return pts.length ? [{ k: 'polygon', pts, n: pts.length / 2, r: skin }] : [];
  }
  return [];
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/* ---------- the world's ray cast ---------- */
export type RayCallback = (fx: RecFixture, p: Vec2, n: Vec2, fraction: number) => number;
const TREES = ['static', 'kinematic', 'dynamic'] as const;
/* b2World_CastRay from tb_world_raycast(p1, p2 - p1) with the query filter all ones (B3World.rayCast) */
export function castRay(first: RecBody | null, p1: Vec2Value, p2: Vec2Value, cb: RayCallback) {
  const ox = f(p1.x), oy = f(p1.y), dx = f(p2.x - p1.x), dy = f(p2.y - p1.y);
  let ctxFraction = 1, inputMax = 1;
  for (const tree of TREES) {
    let maxF = inputMax;
    trees: for (let b = first; b; b = b.next) {
      if (b.type !== tree || !b.active) continue;
      const bx = f(b.pos.x), by = f(b.pos.y), ba = f(b.angle);
      if (!finite(bx) || !finite(by) || !finite(ba)) continue;
      const qc = cosf(ba), qs = sinf(ba);
      /* (b2ToRelativeTransform: the body's place less the ray's start) */
      const tpx = f(bx - ox), tpy = f(by - oy);
      /* (b2RayCastShape: the ray, which starts at 0 in that frame, into the body's frame) */
      const vx = f(0 - tpx), vy = f(0 - tpy);
      const lox = f(f(qc * vx) + f(qs * vy)), loy = f(f(-qs * vx) + f(qc * vy));
      const ldx = f(f(qc * dx) + f(qs * dy)), ldy = f(f(-qs * dx) + f(qc * dy));
      for (let fx = b.fixtures; fx; fx = fx.next) {
        /* (the tree's category test and b2ShouldQueryCollide against the all-ones filter) */
        if ((fx.cat | 0) === 0 || (fx.mask | 0) === 0) continue;
        for (const part of partsOf(fx)) {
          const o = part.k === 'circle' ? castCircle(part.x, part.y, part.r, lox, loy, ldx, ldy, maxF)
            : part.k === 'capsule' ? castCapsule(part.x1, part.y1, part.x2, part.y2, part.r, lox, loy, ldx, ldy, maxF)
            : castPolygon(part.pts, part.n, part.r, lox, loy, ldx, ldy, maxF);
          let value = maxF;
          if (o.hit) {
            /* (the point and normal back to the world: b2TransformPoint, b2RotateVector, b2OffsetPos) */
            const wx = f(f(f(f(qc * o.px) - f(qs * o.py)) + tpx) + ox), wy = f(f(f(f(qs * o.px) + f(qc * o.py)) + tpy) + oy);
            const nx = f(f(qc * o.nx) - f(qs * o.ny)), ny = f(f(qs * o.nx) + f(qc * o.ny));
            value = f(cb(fx, Vec2(wx, wy), Vec2(nx, ny), o.fraction));
            if (0 <= value && value <= 1) ctxFraction = value;
          }
          if (value === 0) break trees;
          if (0 < value && value <= maxF) maxF = value;
        }
      }
    }
    if (ctxFraction === 0) break;
    inputMax = ctxFraction;
  }
}
