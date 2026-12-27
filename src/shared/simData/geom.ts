
/* ---------- settings (planck's Settings, with lengthUnitsPerMeter at the game's 2.5: constants.ts UNITS_PER_METER) */
export const Settings = {
  lengthUnitsPerMeter: 2.5,
  maxPolygonVertices: 12,
  linearSlop: 5e-3,
  velocityThreshold: 1,
  maxTranslation: 2,
  /* the skin of edges and polygons (planck's polygonRadius: 2 linear slops, not scaled) */
  get polygonRadius() {
    return 2 * Settings.linearSlop;
  },
};
const linearSlopSquared = () => Settings.linearSlop * Settings.lengthUnitsPerMeter * Settings.linearSlop * Settings.lengthUnitsPerMeter;
/* planck's linear slop in our tile units, as planck uses it inside (b2/world.ts planckSlop, the same sum on the same
   Settings: 0.0125): the page sends it in the Rust predictor's base (client.ts rpBase), so it needs no engine file */
export const planckSlop = () => Settings.linearSlop * Settings.lengthUnitsPerMeter;

const EPSILON = 1e-9;
/* (scripts/geom-test.ts sets this before the game loads: every shape made, with copies of what it was made from, so
   each can be made again by planck and compared) */
const LOG = (globalThis as { __tbGeomLog?: [string, unknown[], unknown][] }).__tbGeomLog;
const cp = (v: unknown): unknown => (v && typeof v === 'object' ? (Array.isArray(v) ? v.map(cp) : { x: (v as Vec2Value).x, y: (v as Vec2Value).y }) : v);
const snap = (o: any) => Object.setPrototypeOf(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? v.map(cp) : v && typeof v === 'object' ? Object.setPrototypeOf(cp(v) as object, Object.getPrototypeOf(v)) : v])), Object.getPrototypeOf(o));
const log = (kind: string, args: unknown[], shape: unknown) => void LOG?.push([kind, args.map(cp), snap(shape)]);
/* (a joint: its bodies as they are, so the test can make planck's at once, from the same state) */
const logJoint = (kind: string, args: unknown[], joint: unknown) => void LOG?.push([kind, args, snap(joint)]);
const math_sqrt = Math.sqrt;

/* ---------- Vec2 ---------- */
export interface Vec2Value {
  x: number;
  y: number;
}
export interface Vec2 extends Vec2Value {
  clone(): Vec2;
  setZero(): Vec2;
  set(x: number | Vec2Value, y?: number): Vec2;
  setNum(x: number, y: number): Vec2;
  setVec2(v: Vec2Value): Vec2;
  setCombine(a: number, v: Vec2Value, b: number, w: Vec2Value): Vec2;
  setMul(a: number, v: Vec2Value): Vec2;
  add(w: Vec2Value): Vec2;
  addCombine(a: number, v: Vec2Value, b: number, w: Vec2Value): Vec2;
  addMul(a: number, v: Vec2Value): Vec2;
  subCombine(a: number, v: Vec2Value, b: number, w: Vec2Value): Vec2;
  subMul(a: number, v: Vec2Value): Vec2;
  sub(w: Vec2Value): Vec2;
  mul(m: number): Vec2;
  length(): number;
  lengthSquared(): number;
  normalize(): number;
  neg(): Vec2;
  clamp(max: number): Vec2;
  toString(): string;
}
interface Vec2Static {
  new (x?: number | Vec2Value, y?: number): Vec2;
  (x?: number | Vec2Value, y?: number): Vec2;
  prototype: Vec2;
  zero(): Vec2;
  neo(x: number, y: number): Vec2;
  clone(v: Vec2Value): Vec2;
  isValid(o: unknown): boolean;
  normalize(v: Vec2Value): Vec2;
  lengthOf(v: Vec2Value): number;
  lengthSquared(v: Vec2Value): number;
  distance(v: Vec2Value, w: Vec2Value): number;
  distanceSquared(v: Vec2Value, w: Vec2Value): number;
  areEqual(v: Vec2Value, w: Vec2Value): boolean;
  skew(v: Vec2Value): Vec2;
  dot(v: Vec2Value, w: Vec2Value): number;
  cross(v: Vec2Value, w: Vec2Value): number;
  cross(v: Vec2Value, w: number): Vec2;
  cross(v: number, w: Vec2Value): Vec2;
  crossVec2Vec2(v: Vec2Value, w: Vec2Value): number;
  crossVec2Num(v: Vec2Value, w: number): Vec2;
  crossNumVec2(v: number, w: Vec2Value): Vec2;
  addCrossVec2Num(a: Vec2Value, v: Vec2Value, w: number): Vec2;
  addCrossNumVec2(a: Vec2Value, v: number, w: Vec2Value): Vec2;
  add(v: Vec2Value, w: Vec2Value): Vec2;
  combine(a: number, v: Vec2Value, b: number, w: Vec2Value): Vec2;
  sub(v: Vec2Value, w: Vec2Value): Vec2;
  mul(a: Vec2Value, b: number): Vec2;
  mul(a: number, b: Vec2Value): Vec2;
  mulVec2Num(a: Vec2Value, b: number): Vec2;
  mulNumVec2(a: number, b: Vec2Value): Vec2;
  neg(v: Vec2Value): Vec2;
  abs(v: Vec2Value): Vec2;
  mid(v: Vec2Value, w: Vec2Value): Vec2;
  upper(v: Vec2Value, w: Vec2Value): Vec2;
  lower(v: Vec2Value, w: Vec2Value): Vec2;
  clamp(v: Vec2Value, max: number): Vec2;
}
/* eslint-disable @typescript-eslint/no-explicit-any */
export const Vec2 = function (this: any, x?: number | Vec2Value, y?: number) {
  if (!(this instanceof (Vec2 as any))) return new (Vec2 as any)(x, y);
  if (typeof x === 'undefined') {
    this.x = 0;
    this.y = 0;
  } else if (typeof x === 'object') {
    this.x = x.x;
    this.y = x.y;
  } else {
    this.x = x;
    this.y = y;
  }
} as unknown as Vec2Static;
const P = Vec2.prototype as any;
const V = Vec2 as any;
V.zero = () => {
  const o = Object.create(P);
  o.x = 0;
  o.y = 0;
  return o;
};
V.neo = (x: number, y: number) => {
  const o = Object.create(P);
  o.x = x;
  o.y = y;
  return o;
};
V.clone = (v: Vec2Value) => V.neo(v.x, v.y);
P.toString = function () {
  return JSON.stringify(this);
};
V.isValid = (o: any) => (o === null || typeof o === 'undefined' ? false : Number.isFinite(o.x) && Number.isFinite(o.y));
P.clone = function () {
  return V.clone(this);
};
P.setZero = function () {
  this.x = 0;
  this.y = 0;
  return this;
};
P.set = function (x: any, y?: number) {
  if (typeof x === 'object') {
    this.x = x.x;
    this.y = x.y;
  } else {
    this.x = x;
    this.y = y;
  }
  return this;
};
P.setNum = function (x: number, y: number) {
  this.x = x;
  this.y = y;
  return this;
};
P.setVec2 = function (v: Vec2Value) {
  this.x = v.x;
  this.y = v.y;
  return this;
};
P.setCombine = function (a: number, v: Vec2Value, b: number, w: Vec2Value) {
  const x = a * v.x + b * w.x;
  const y = a * v.y + b * w.y;
  this.x = x;
  this.y = y;
  return this;
};
P.setMul = function (a: number, v: Vec2Value) {
  const x = a * v.x;
  const y = a * v.y;
  this.x = x;
  this.y = y;
  return this;
};
P.add = function (w: Vec2Value) {
  this.x += w.x;
  this.y += w.y;
  return this;
};
P.addCombine = function (a: number, v: Vec2Value, b: number, w: Vec2Value) {
  const x = a * v.x + b * w.x;
  const y = a * v.y + b * w.y;
  this.x += x;
  this.y += y;
  return this;
};
P.addMul = function (a: number, v: Vec2Value) {
  const x = a * v.x;
  const y = a * v.y;
  this.x += x;
  this.y += y;
  return this;
};
P.subCombine = function (a: number, v: Vec2Value, b: number, w: Vec2Value) {
  const x = a * v.x + b * w.x;
  const y = a * v.y + b * w.y;
  this.x -= x;
  this.y -= y;
  return this;
};
P.subMul = function (a: number, v: Vec2Value) {
  const x = a * v.x;
  const y = a * v.y;
  this.x -= x;
  this.y -= y;
  return this;
};
P.sub = function (w: Vec2Value) {
  this.x -= w.x;
  this.y -= w.y;
  return this;
};
P.mul = function (m: number) {
  this.x *= m;
  this.y *= m;
  return this;
};
P.length = function () {
  return V.lengthOf(this);
};
P.lengthSquared = function () {
  return V.lengthSquared(this);
};
P.normalize = function () {
  const length = this.length();
  if (length < EPSILON) return 0;
  const inv = 1 / length;
  this.x *= inv;
  this.y *= inv;
  return length;
};
V.normalize = (v: Vec2Value) => {
  const length = V.lengthOf(v);
  if (length < EPSILON) return V.zero();
  const inv = 1 / length;
  return V.neo(v.x * inv, v.y * inv);
};
V.lengthOf = (v: Vec2Value) => math_sqrt(v.x * v.x + v.y * v.y);
V.lengthSquared = (v: Vec2Value) => v.x * v.x + v.y * v.y;
V.distance = (v: Vec2Value, w: Vec2Value) => {
  const dx = v.x - w.x;
  const dy = v.y - w.y;
  return math_sqrt(dx * dx + dy * dy);
};
V.distanceSquared = (v: Vec2Value, w: Vec2Value) => {
  const dx = v.x - w.x;
  const dy = v.y - w.y;
  return dx * dx + dy * dy;
};
V.areEqual = (v: Vec2Value, w: any) => v === w || (typeof w === 'object' && w !== null && v.x === w.x && v.y === w.y);
V.skew = (v: Vec2Value) => V.neo(-v.y, v.x);
V.dot = (v: Vec2Value, w: Vec2Value) => v.x * w.x + v.y * w.y;
V.cross = (v: any, w: any) => {
  if (typeof w === 'number') return V.neo(w * v.y, -w * v.x);
  else if (typeof v === 'number') return V.neo(-v * w.y, v * w.x);
  else return v.x * w.y - v.y * w.x;
};
V.crossVec2Vec2 = (v: Vec2Value, w: Vec2Value) => v.x * w.y - v.y * w.x;
V.crossVec2Num = (v: Vec2Value, w: number) => V.neo(w * v.y, -w * v.x);
V.crossNumVec2 = (v: number, w: Vec2Value) => V.neo(-v * w.y, v * w.x);
V.addCrossVec2Num = (a: Vec2Value, v: Vec2Value, w: number) => V.neo(w * v.y + a.x, -w * v.x + a.y);
V.addCrossNumVec2 = (a: Vec2Value, v: number, w: Vec2Value) => V.neo(-v * w.y + a.x, v * w.x + a.y);
V.add = (v: Vec2Value, w: Vec2Value) => V.neo(v.x + w.x, v.y + w.y);
V.combine = (a: number, v: Vec2Value, b: number, w: Vec2Value) => V.zero().setCombine(a, v, b, w);
V.sub = (v: Vec2Value, w: Vec2Value) => V.neo(v.x - w.x, v.y - w.y);
V.mul = (a: any, b: any) => {
  if (typeof a === 'object') return V.neo(a.x * b, a.y * b);
  else if (typeof b === 'object') return V.neo(a * b.x, a * b.y);
};
V.mulVec2Num = (a: Vec2Value, b: number) => V.neo(a.x * b, a.y * b);
V.mulNumVec2 = (a: number, b: Vec2Value) => V.neo(a * b.x, a * b.y);
P.neg = function () {
  this.x = -this.x;
  this.y = -this.y;
  return this;
};
V.neg = (v: Vec2Value) => V.neo(-v.x, -v.y);
V.abs = (v: Vec2Value) => V.neo(Math.abs(v.x), Math.abs(v.y));
V.mid = (v: Vec2Value, w: Vec2Value) => V.neo((v.x + w.x) * 0.5, (v.y + w.y) * 0.5);
V.upper = (v: Vec2Value, w: Vec2Value) => V.neo(Math.max(v.x, w.x), Math.max(v.y, w.y));
V.lower = (v: Vec2Value, w: Vec2Value) => V.neo(Math.min(v.x, w.x), Math.min(v.y, w.y));
P.clamp = function (max: number) {
  const lengthSqr = this.x * this.x + this.y * this.y;
  if (lengthSqr > max * max) {
    const scale = max / math_sqrt(lengthSqr);
    this.x *= scale;
    this.y *= scale;
  }
  return this;
};
V.clamp = (v: Vec2Value, max: number) => {
  const r = V.neo(v.x, v.y);
  r.clamp(max);
  return r;
};

/* ---------- mass ---------- */
interface MassData {
  mass: number;
  center: Vec2Value;
  I: number;
}

/* ---------- shapes ---------- */
export type ShapeType = 'circle' | 'edge' | 'polygon' | 'chain';
/* (planck's helpers on plain {x, y}: the same operations in the same order) */
const crossVV = (a: Vec2Value, b: Vec2Value) => a.x * b.y - a.y * b.x;
const dotVV = (a: Vec2Value, b: Vec2Value) => a.x * b.x + a.y * b.y;

interface CircleShape {
  m_type: 'circle';
  m_p: Vec2;
  m_radius: number;
  getType(): 'circle';
  getRadius(): number;
  getCenter(): Vec2;
  getChildCount(): number;
  computeMass(md: MassData, density: number): void;
}
export const Circle = function (this: any, a?: Vec2Value | number, b?: number) {
  if (!(this instanceof (Circle as any))) return new (Circle as any)(a as any, b);
  this.m_type = 'circle';
  this.m_p = V.zero();
  this.m_radius = 1;
  if (typeof a === 'object' && V.isValid(a)) {
    this.m_p.setVec2(a);
    if (typeof b === 'number') this.m_radius = b;
  } else if (typeof a === 'number') {
    this.m_radius = a;
  }
  if (LOG) log('Circle', [a, b], this);
} as unknown as { new (center: Vec2Value, radius?: number): CircleShape; new (radius?: number): CircleShape; (center: Vec2Value, radius?: number): CircleShape; (radius?: number): CircleShape; prototype: CircleShape };
{
  const C = Circle.prototype as any;
  C.getType = function () {
    return this.m_type;
  };
  C.getRadius = function () {
    return this.m_radius;
  };
  C.getCenter = function () {
    return this.m_p;
  };
  C.getChildCount = () => 1;
  C.computeMass = function (md: MassData, density: number) {
    md.mass = density * Math.PI * this.m_radius * this.m_radius;
    md.center.x = this.m_p.x;
    md.center.y = this.m_p.y;
    md.I = md.mass * (0.5 * this.m_radius * this.m_radius + (this.m_p.x * this.m_p.x + this.m_p.y * this.m_p.y));
  };
}

interface EdgeShape {
  m_type: 'edge';
  m_radius: number;
  m_vertex1: Vec2;
  m_vertex2: Vec2;
  m_vertex0: Vec2 | null;
  m_vertex3: Vec2 | null;
  m_hasVertex0: boolean;
  m_hasVertex3: boolean;
  getType(): 'edge';
  getRadius(): number;
  getChildCount(): number;
  setPrevVertex(v?: Vec2Value | null): EdgeShape;
  setNextVertex(v?: Vec2Value | null): EdgeShape;
  computeMass(md: MassData, density: number): void;
}
export const Edge = function (this: any, v1?: Vec2Value, v2?: Vec2Value) {
  if (!(this instanceof (Edge as any))) return new (Edge as any)(v1, v2);
  this.m_type = 'edge';
  this.m_radius = Settings.polygonRadius;
  this.m_vertex1 = v1 ? V.clone(v1) : V.zero();
  this.m_vertex2 = v2 ? V.clone(v2) : V.zero();
  this.m_vertex0 = V.zero();
  this.m_vertex3 = V.zero();
  this.m_hasVertex0 = false;
  this.m_hasVertex3 = false;
  if (LOG) log('Edge', [v1, v2], this);
} as unknown as { new (v1?: Vec2Value, v2?: Vec2Value): EdgeShape; (v1?: Vec2Value, v2?: Vec2Value): EdgeShape; prototype: EdgeShape };
{
  const E = Edge.prototype as any;
  E.getType = function () {
    return this.m_type;
  };
  E.getRadius = function () {
    return this.m_radius;
  };
  E.getChildCount = () => 1;
  E.setNextVertex = function (v?: Vec2Value | null) {
    if (v) {
      this.m_vertex3.setVec2(v);
      this.m_hasVertex3 = true;
    } else {
      this.m_vertex3.setZero();
      this.m_hasVertex3 = false;
    }
    return this;
  };
  E.setPrevVertex = function (v?: Vec2Value | null) {
    if (v) {
      this.m_vertex0.setVec2(v);
      this.m_hasVertex0 = true;
    } else {
      this.m_vertex0.setZero();
      this.m_hasVertex0 = false;
    }
    return this;
  };
  E.computeMass = function (md: MassData) {
    md.mass = 0;
    md.center.x = 0.5 * this.m_vertex1.x + 0.5 * this.m_vertex2.x;
    md.center.y = 0.5 * this.m_vertex1.y + 0.5 * this.m_vertex2.y;
    md.I = 0;
  };
}

interface PolygonShape {
  m_type: 'polygon';
  m_radius: number;
  m_centroid: Vec2;
  m_vertices: Vec2[];
  m_normals: Vec2[];
  m_count: number;
  getType(): 'polygon';
  getRadius(): number;
  getChildCount(): number;
  computeMass(md: MassData, density: number): void;
}
function polygonInit(p: any) {
  p.m_type = 'polygon';
  p.m_radius = Settings.polygonRadius;
  p.m_centroid = V.zero();
  p.m_vertices = [];
  p.m_normals = [];
  p.m_count = 0;
}
function setAsBox(p: any, hx: number, hy: number, center?: Vec2Value, angle?: number) {
  p.m_vertices[0] = V.neo(hx, -hy);
  p.m_vertices[1] = V.neo(hx, hy);
  p.m_vertices[2] = V.neo(-hx, hy);
  p.m_vertices[3] = V.neo(-hx, -hy);
  p.m_normals[0] = V.neo(1, 0);
  p.m_normals[1] = V.neo(0, 1);
  p.m_normals[2] = V.neo(-1, 0);
  p.m_normals[3] = V.neo(0, -1);
  p.m_count = 4;
  if (center && V.isValid(center)) {
    angle = angle || 0;
    p.m_centroid.x = center.x;
    p.m_centroid.y = center.y;
    /* (planck's Transform: position `center`, rotation `angle`) */
    const s = Math.sin(angle), c = Math.cos(angle);
    for (let i = 0; i < p.m_count; ++i) {
      const v = p.m_vertices[i], n = p.m_normals[i];
      p.m_vertices[i] = V.neo(c * v.x - s * v.y + center.x, s * v.x + c * v.y + center.y);
      p.m_normals[i] = V.neo(c * n.x - s * n.y, s * n.x + c * n.y);
    }
  }
}
function computeCentroid(vs: Vec2[], count: number): Vec2 {
  const c = V.zero();
  let area = 0;
  const pRef = V.zero();
  const inv3 = 1 / 3;
  const temp = { x: 0, y: 0 };
  for (let i = 0; i < count; ++i) {
    const p1 = pRef;
    const p2 = vs[i];
    const p3 = i + 1 < count ? vs[i + 1] : vs[0];
    const e1 = V.sub(p2, p1);
    const e2 = V.sub(p3, p1);
    const D = V.crossVec2Vec2(e1, e2);
    const triangleArea = 0.5 * D;
    area += triangleArea;
    temp.x = 1 * p1.x + 1 * p2.x + 1 * p3.x;
    temp.y = 1 * p1.y + 1 * p2.y + 1 * p3.y;
    c.x += triangleArea * inv3 * temp.x;
    c.y += triangleArea * inv3 * temp.y;
  }
  c.mul(1 / area);
  return c;
}
function polygonSet(p: any, vertices: Vec2Value[]) {
  if (vertices.length < 3) {
    setAsBox(p, 1, 1);
    return;
  }
  let n = Math.min(vertices.length, Settings.maxPolygonVertices);
  const ps: Vec2[] = [];
  for (let i = 0; i < n; ++i) {
    const v = vertices[i];
    let unique = true;
    for (let j = 0; j < ps.length; ++j) {
      if (V.distanceSquared(v, ps[j]) < 0.25 * linearSlopSquared()) {
        unique = false;
        break;
      }
    }
    if (unique) ps.push(V.clone(v));
  }
  n = ps.length;
  if (n < 3) {
    setAsBox(p, 1, 1);
    return;
  }
  let i0 = 0;
  let x0 = ps[0].x;
  for (let i = 1; i < n; ++i) {
    const x = ps[i].x;
    if (x > x0 || (x === x0 && ps[i].y < ps[i0].y)) {
      i0 = i;
      x0 = x;
    }
  }
  const hull: number[] = [];
  let m = 0;
  let ih = i0;
  for (;;) {
    hull[m] = ih;
    let ie = 0;
    for (let j = 1; j < n; ++j) {
      if (ie === ih) {
        ie = j;
        continue;
      }
      const r = V.sub(ps[ie], ps[hull[m]]);
      const v = V.sub(ps[j], ps[hull[m]]);
      const c = V.crossVec2Vec2(r, v);
      if (c < 0) ie = j;
      if (c === 0 && v.lengthSquared() > r.lengthSquared()) ie = j;
    }
    ++m;
    ih = ie;
    if (ie === i0) break;
  }
  if (m < 3) {
    setAsBox(p, 1, 1);
    return;
  }
  p.m_count = m;
  p.m_vertices = [];
  for (let i = 0; i < m; ++i) p.m_vertices[i] = ps[hull[i]];
  for (let i = 0; i < m; ++i) {
    const i1 = i;
    const i2 = i + 1 < m ? i + 1 : 0;
    const edge = V.sub(p.m_vertices[i2], p.m_vertices[i1]);
    p.m_normals[i] = V.crossVec2Num(edge, 1);
    p.m_normals[i].normalize();
  }
  p.m_centroid = computeCentroid(p.m_vertices, m);
}
export const Polygon = function (this: any, vertices?: Vec2Value[]) {
  if (!(this instanceof (Polygon as any))) return new (Polygon as any)(vertices);
  polygonInit(this);
  if (vertices && vertices.length) polygonSet(this, vertices);
  if (LOG) log('Polygon', [vertices], this);
} as unknown as { new (vertices?: Vec2Value[]): PolygonShape; (vertices?: Vec2Value[]): PolygonShape; prototype: PolygonShape };
{
  const Pg = Polygon.prototype as any;
  Pg.getType = function () {
    return this.m_type;
  };
  Pg.getRadius = function () {
    return this.m_radius;
  };
  Pg.getChildCount = () => 1;
  Pg.computeMass = function (md: MassData, density: number) {
    const center = { x: 0, y: 0 }, s = { x: 0, y: 0 }, e1 = { x: 0, y: 0 }, e2 = { x: 0, y: 0 }, temp = { x: 0, y: 0 };
    let area = 0;
    let I = 0;
    for (let i = 0; i < this.m_count; ++i) {
      s.x += this.m_vertices[i].x;
      s.y += this.m_vertices[i].y;
    }
    s.x = (1 / this.m_count) * s.x;
    s.y = (1 / this.m_count) * s.y;
    const k_inv3 = 1 / 3;
    for (let i = 0; i < this.m_count; ++i) {
      e1.x = this.m_vertices[i].x - s.x;
      e1.y = this.m_vertices[i].y - s.y;
      const w = i + 1 < this.m_count ? this.m_vertices[i + 1] : this.m_vertices[0];
      e2.x = w.x - s.x;
      e2.y = w.y - s.y;
      const D = crossVV(e1, e2);
      const triangleArea = 0.5 * D;
      area += triangleArea;
      temp.x = triangleArea * k_inv3 * e1.x + triangleArea * k_inv3 * e2.x;
      temp.y = triangleArea * k_inv3 * e1.y + triangleArea * k_inv3 * e2.y;
      center.x += temp.x;
      center.y += temp.y;
      const ex1 = e1.x, ey1 = e1.y, ex2 = e2.x, ey2 = e2.y;
      const intx2 = ex1 * ex1 + ex2 * ex1 + ex2 * ex2;
      const inty2 = ey1 * ey1 + ey2 * ey1 + ey2 * ey2;
      I += 0.25 * k_inv3 * D * (intx2 + inty2);
    }
    md.mass = density * area;
    center.x = (1 / area) * center.x;
    center.y = (1 / area) * center.y;
    md.center.x = center.x + s.x;
    md.center.y = center.y + s.y;
    md.I = density * I;
    md.I += md.mass * (dotVV(md.center, md.center) - dotVV(center, center));
  };
}
/* a box: half width and height, optionally centred elsewhere and turned (a Polygon, as planck's BoxShape) */
export const Box = function (this: any, hx: number, hy: number, center?: Vec2Value, angle?: number) {
  if (!(this instanceof (Box as any))) return new (Box as any)(hx, hy, center, angle);
  polygonInit(this);
  setAsBox(this, hx, hy, center, angle);
  if (LOG) log('Box', [hx, hy, center, angle], this);
} as unknown as { new (hx: number, hy: number, center?: Vec2Value, angle?: number): PolygonShape; (hx: number, hy: number, center?: Vec2Value, angle?: number): PolygonShape; prototype: PolygonShape };
Object.setPrototypeOf(Box.prototype, Polygon.prototype);

interface ChainShape {
  m_type: 'chain';
  m_radius: number;
  m_vertices: Vec2[];
  m_count: number;
  m_prevVertex: Vec2 | null;
  m_nextVertex: Vec2 | null;
  m_hasPrevVertex: boolean;
  m_hasNextVertex: boolean;
  m_isLoop: boolean;
  getType(): 'chain';
  getRadius(): number;
  getChildCount(): number;
  getChildEdge(edge: EdgeShape, childIndex: number): void;
  setPrevVertex(v: Vec2): void;
  setNextVertex(v: Vec2): void;
  isLoop(): boolean;
  computeMass(md: MassData, density: number): void;
}
export const Chain = function (this: any, vertices?: Vec2Value[], loop?: boolean) {
  if (!(this instanceof (Chain as any))) return new (Chain as any)(vertices, loop);
  this.m_type = 'chain';
  this.m_radius = Settings.polygonRadius;
  this.m_vertices = [];
  this.m_count = 0;
  this.m_prevVertex = null;
  this.m_nextVertex = null;
  this.m_hasPrevVertex = false;
  this.m_hasNextVertex = false;
  this.m_isLoop = !!loop;
  if (vertices && vertices.length) {
    if (loop) {
      if (vertices.length >= 3) {
        this.m_vertices = [];
        this.m_count = vertices.length + 1;
        for (let i = 0; i < vertices.length; ++i) this.m_vertices[i] = V.clone(vertices[i]);
        this.m_vertices[vertices.length] = V.clone(vertices[0]);
        this.m_prevVertex = this.m_vertices[this.m_count - 2];
        this.m_nextVertex = this.m_vertices[1];
        this.m_hasPrevVertex = true;
        this.m_hasNextVertex = true;
      }
    } else {
      this.m_vertices = [];
      this.m_count = vertices.length;
      for (let i = 0; i < vertices.length; ++i) this.m_vertices[i] = V.clone(vertices[i]);
    }
  }
  if (LOG) log('Chain', [vertices, loop], this);
} as unknown as { new (vertices?: Vec2Value[], loop?: boolean): ChainShape; (vertices?: Vec2Value[], loop?: boolean): ChainShape; prototype: ChainShape };
{
  const Ch = Chain.prototype as any;
  Ch.getType = function () {
    return this.m_type;
  };
  Ch.getRadius = function () {
    return this.m_radius;
  };
  Ch.getChildCount = function () {
    return this.m_count - 1;
  };
  Ch.isLoop = function () {
    return this.m_isLoop;
  };
  /* (planck keeps the vertex itself, not a copy) */
  Ch.setPrevVertex = function (v: Vec2) {
    this.m_prevVertex = v;
    this.m_hasPrevVertex = true;
  };
  Ch.setNextVertex = function (v: Vec2) {
    this.m_nextVertex = v;
    this.m_hasNextVertex = true;
  };
  Ch.getChildEdge = function (edge: any, childIndex: number) {
    edge.m_type = 'edge';
    edge.m_radius = this.m_radius;
    edge.m_vertex1 = this.m_vertices[childIndex];
    edge.m_vertex2 = this.m_vertices[childIndex + 1];
    if (childIndex > 0) {
      edge.m_vertex0 = this.m_vertices[childIndex - 1];
      edge.m_hasVertex0 = true;
    } else {
      edge.m_vertex0 = this.m_prevVertex;
      edge.m_hasVertex0 = this.m_hasPrevVertex;
    }
    if (childIndex < this.m_count - 2) {
      edge.m_vertex3 = this.m_vertices[childIndex + 2];
      edge.m_hasVertex3 = true;
    } else {
      edge.m_vertex3 = this.m_nextVertex;
      edge.m_hasVertex3 = this.m_hasNextVertex;
    }
  };
  Ch.computeMass = function (md: MassData) {
    md.mass = 0;
    md.center.x = 0;
    md.center.y = 0;
    md.I = 0;
  };
}

export type Shape = CircleShape | EdgeShape | PolygonShape | ChainShape;

/* ---------- joints: descriptions the wrapper turns into Box2D joints (b2/world.ts createJoint) ---------- */
/* (what the constructors read of a body: B3Body has them) */
interface JointBody {
  getLocalPoint(p: Vec2Value): Vec2Value;
  getLocalVector(v: Vec2Value): Vec2Value;
  getAngle(): number;
}
interface JointDef {
  bodyA?: JointBody;
  bodyB?: JointBody;
  collideConnected?: boolean;
  userData?: unknown;
  localAnchorA?: Vec2Value;
  localAnchorB?: Vec2Value;
  referenceAngle?: number;
}
interface RevoluteJointDef extends JointDef {
  lowerAngle?: number;
  upperAngle?: number;
  maxMotorTorque?: number;
  motorSpeed?: number;
  enableLimit?: boolean;
  enableMotor?: boolean;
}
interface PrismaticJointDef extends JointDef {
  localAxisA?: Vec2Value;
  enableLimit?: boolean;
  lowerTranslation?: number;
  upperTranslation?: number;
  enableMotor?: boolean;
  maxMotorForce?: number;
  motorSpeed?: number;
}
interface JointDesc {
  m_type: 'revolute-joint' | 'prismatic-joint';
  m_bodyA: JointBody;
  m_bodyB: JointBody;
  m_collideConnected: boolean;
  m_userData: unknown;
  m_localAnchorA: Vec2;
  m_localAnchorB: Vec2;
  m_referenceAngle: number;
  m_enableLimit: boolean;
  m_enableMotor: boolean;
  m_motorSpeed: number;
  m_lowerAngle?: number;
  m_upperAngle?: number;
  m_maxMotorTorque?: number;
  m_localXAxisA?: Vec2;
  m_localYAxisA?: Vec2;
  m_lowerTranslation?: number;
  m_upperTranslation?: number;
  m_maxMotorForce?: number;
  getType(): 'revolute-joint' | 'prismatic-joint';
}
function jointBase(j: any, def: JointDef, bodyA: JointBody, bodyB: JointBody) {
  j.m_bodyA = 'bodyA' in def ? def.bodyA : bodyA;
  j.m_bodyB = 'bodyB' in def ? def.bodyB : bodyB;
  j.m_collideConnected = !!def.collideConnected;
  j.m_userData = def.userData;
  j.getType = function () {
    return this.m_type;
  };
}
export const RevoluteJoint = function (this: any, def: RevoluteJointDef | null, bodyA: JointBody, bodyB: JointBody, anchor?: Vec2Value) {
  if (!(this instanceof (RevoluteJoint as any))) return new (RevoluteJoint as any)(def, bodyA, bodyB, anchor);
  def = def ?? {};
  jointBase(this, def, bodyA, bodyB);
  bodyA = this.m_bodyA;
  bodyB = this.m_bodyB;
  this.m_type = 'revolute-joint';
  if (V.isValid(anchor)) this.m_localAnchorA = bodyA.getLocalPoint(anchor!);
  else if (V.isValid(def.localAnchorA)) this.m_localAnchorA = V.clone(def.localAnchorA!);
  else this.m_localAnchorA = V.zero();
  if (V.isValid(anchor)) this.m_localAnchorB = bodyB.getLocalPoint(anchor!);
  else if (V.isValid(def.localAnchorB)) this.m_localAnchorB = V.clone(def.localAnchorB!);
  else this.m_localAnchorB = V.zero();
  this.m_referenceAngle = Number.isFinite(def.referenceAngle) ? def.referenceAngle : bodyB.getAngle() - bodyA.getAngle();
  this.m_lowerAngle = def.lowerAngle ?? 0;
  this.m_upperAngle = def.upperAngle ?? 0;
  this.m_maxMotorTorque = def.maxMotorTorque ?? 0;
  this.m_motorSpeed = def.motorSpeed ?? 0;
  this.m_enableLimit = def.enableLimit ?? false;
  this.m_enableMotor = def.enableMotor ?? false;
  if (LOG) logJoint('RevoluteJoint', [def, bodyA, bodyB, anchor], this);
} as unknown as { new (def: RevoluteJointDef | null, bodyA: JointBody, bodyB: JointBody, anchor?: Vec2Value): JointDesc; (def: RevoluteJointDef | null, bodyA: JointBody, bodyB: JointBody, anchor?: Vec2Value): JointDesc };
const PRISMATIC_DEFAULTS = { enableLimit: false, lowerTranslation: 0, upperTranslation: 0, enableMotor: false, maxMotorForce: 0, motorSpeed: 0 };
export const PrismaticJoint = function (this: any, def: PrismaticJointDef | null, bodyA: JointBody, bodyB: JointBody, anchor?: Vec2Value, axis?: Vec2Value) {
  if (!(this instanceof (PrismaticJoint as any))) return new (PrismaticJoint as any)(def, bodyA, bodyB, anchor, axis);
  /* (planck's options(): the defaults under the def's own values) */
  const d: PrismaticJointDef & typeof PRISMATIC_DEFAULTS = { ...PRISMATIC_DEFAULTS, ...(def ?? {}) };
  jointBase(this, d, bodyA, bodyB);
  bodyA = this.m_bodyA;
  bodyB = this.m_bodyB;
  this.m_type = 'prismatic-joint';
  this.m_localAnchorA = V.clone(anchor ? bodyA.getLocalPoint(anchor) : d.localAnchorA || V.zero());
  this.m_localAnchorB = V.clone(anchor ? bodyB.getLocalPoint(anchor) : d.localAnchorB || V.zero());
  this.m_localXAxisA = V.clone(axis ? bodyA.getLocalVector(axis) : d.localAxisA || V.neo(1, 0));
  this.m_localXAxisA.normalize();
  this.m_localYAxisA = V.crossNumVec2(1, this.m_localXAxisA);
  this.m_referenceAngle = Number.isFinite(d.referenceAngle) ? d.referenceAngle : bodyB.getAngle() - bodyA.getAngle();
  this.m_lowerTranslation = d.lowerTranslation;
  this.m_upperTranslation = d.upperTranslation;
  this.m_maxMotorForce = d.maxMotorForce;
  this.m_motorSpeed = d.motorSpeed;
  this.m_enableLimit = d.enableLimit;
  this.m_enableMotor = d.enableMotor;
  if (LOG) logJoint('PrismaticJoint', [def, bodyA, bodyB, anchor, axis], this);
} as unknown as { new (def: PrismaticJointDef | null, bodyA: JointBody, bodyB: JointBody, anchor?: Vec2Value, axis?: Vec2Value): JointDesc; (def: PrismaticJointDef | null, bodyA: JointBody, bodyB: JointBody, anchor?: Vec2Value, axis?: Vec2Value): JointDesc };
