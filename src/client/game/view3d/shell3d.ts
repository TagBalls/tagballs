/* An arena with a ceiling (shared/shell.ts: Boostball's Skyvault) in the 3D views (view3d.ts): the floor's quarter pipe,
   the walls and the curve over into the ceiling as one surface swept round the field's rounded edge, the ceiling a
   faint see-through grid, and the goal notches' sides. Every face points into the arena and only its front is drawn,
   so from outside (Tilted, Top-down, Manual high up) the near walls vanish and the far walls stay: nothing stands
   between the camera and the field. The roof shows from above as faint glass with light lines round its edge and the
   walls' top, so the top of the arena still reads. Rounded goals' insides: roundGoalGeometry (boost3d.ts's nets). From inside (Chase, First person) the camera stays clear of it
   (clampCam). Panels carry a grid, tinted toward each team's colour at its own end, so up a wall you still know which
   way you face. Also the camera and the ball-riding helpers the views use. */
import * as THREE from 'three';
import { newGap, gapAt, surfaceWish, type Shell, type ShellGoal } from '../../../shared/simData/shell';
import { teamColor } from '../render';

const GRID = 2;
let gridTex: THREE.CanvasTexture | null = null;
/* a panel grid: a light line round each 2-tile panel */
function panelTexture() {
  if (gridTex) return gridTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#8a93a8';
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(225,235,255,0.95)';
  g.lineWidth = 3;
  g.strokeRect(1.5, 1.5, 125, 125);
  g.strokeStyle = 'rgba(190,210,255,0.35)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(64, 0);
  g.lineTo(64, 128);
  g.moveTo(0, 64);
  g.lineTo(128, 64);
  g.stroke();
  gridTex = new THREE.CanvasTexture(c);
  gridTex.wrapS = gridTex.wrapT = THREE.RepeatWrapping;
  gridTex.colorSpace = THREE.SRGBColorSpace;
  gridTex.anisotropy = 4;
  return gridTex;
}
let ceilTex: THREE.CanvasTexture | null = null;
function ceilingTexture() {
  if (ceilTex) return ceilTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(255,255,255,0.9)';
  g.lineWidth = 2;
  g.strokeRect(1, 1, 62, 62);
  ceilTex = new THREE.CanvasTexture(c);
  ceilTex.wrapS = ceilTex.wrapT = THREE.RepeatWrapping;
  ceilTex.anisotropy = 4;
  return ceilTex;
}

/* the field's edge (u = 0) as points with their inward normals and the distance round, corners every few degrees */
function perimeter(S: Shell) {
  const out: { x: number; y: number; nx: number; ny: number; s: number }[] = [];
  const { x0, y0, x1, y1, r } = S;
  const push = (x: number, y: number, nx: number, ny: number) => {
    const last = out[out.length - 1];
    const s = last ? last.s + Math.hypot(x - last.x, y - last.y) : 0;
    out.push({ x, y, nx, ny, s });
  };
  const edge = (ax: number, ay: number, bx: number, by: number, nx: number, ny: number) => {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)));
    for (let i = 0; i < n; i++) push(ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n, nx, ny);
  };
  const arc = (cx: number, cy: number, a0: number) => {
    const n = 12;
    for (let i = 0; i < n; i++) {
      const a = a0 + ((Math.PI / 2) * i) / n;
      push(cx + Math.cos(a) * r, cy + Math.sin(a) * r, -Math.cos(a), -Math.sin(a));
    }
  };
  /* clockwise on screen (y down): top edge left to right, then the top right corner... */
  edge(x0 + r, y0, x1 - r, y0, 0, 1);
  arc(x1 - r, y0 + r, -Math.PI / 2);
  edge(x1, y0 + r, x1, y1 - r, -1, 0);
  arc(x1 - r, y1 - r, 0);
  edge(x1 - r, y1, x0 + r, y1, 0, -1);
  arc(x0 + r, y1 - r, Math.PI / 2);
  edge(x0, y1 - r, x0, y0 + r, 1, 0);
  arc(x0 + r, y0 + r, Math.PI);
  const f = out[0];
  push(f.x, f.y, f.nx, f.ny);
  return out;
}

/* the profile from the floor up: (u in from the wall, height, distance along it) */
function profile(S: Shell, from: number, to: number) {
  const pts: { u: number; h: number }[] = [];
  const n = 10;
  if (from <= 0) for (let i = 0; i <= n; i++) {
    const a = ((Math.PI / 2) * i) / n;
    pts.push({ u: S.lo - S.lo * Math.sin(a), h: S.lo - S.lo * Math.cos(a) });
  }
  if (from <= 1 && to >= 1) {
    const top = S.h - S.hi;
    const k = Math.max(1, Math.round((top - S.lo) / 1));
    for (let i = from <= 0 ? 1 : 0; i <= k; i++) pts.push({ u: 0, h: S.lo + ((top - S.lo) * i) / k });
  }
  if (to >= 2) for (let i = to >= 2 && from <= 1 ? 1 : 0; i <= n; i++) {
    const a = ((Math.PI / 2) * i) / n;
    pts.push({ u: S.hi - S.hi * Math.cos(a), h: S.h - S.hi + S.hi * Math.sin(a) });
  }
  let s = 0;
  return pts.map((p, i) => {
    if (i) s += Math.hypot(p.u - pts[i - 1].u, p.h - pts[i - 1].h);
    return { ...p, s };
  });
}

/* inside a goal's mouth: no surface there (below its height) */
const inMouth = (S: Shell, x: number, y: number, h: number) => S.goals.some((g) => x > g.x0 - 0.01 && x < g.x1 + 0.01 && y > g.y0 + 0.01 && y < g.y1 - 0.01 && h < g.h - 0.01);

/* a sweep of part of the profile round the edge: positions (three's x, height, y), uvs in panels, colours tinted by end */
function sweep(S: Shell, part: [number, number], tint: boolean) {
  const per = perimeter(S), pro = profile(S, part[0], part[1]);
  const pos: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const red = new THREE.Color(teamColor(1)), blue = new THREE.Color(teamColor(2)), base = new THREE.Color('#56617d'), c = new THREE.Color();
  const W = pro.length;
  for (const p of per) for (const q of pro) {
    const x = p.x + p.nx * q.u, y = p.y + p.ny * q.u;
    pos.push(x, q.h, y);
    uv.push(p.s / GRID, q.s / GRID);
    /* (each end a touch of its team's colour, fading to plain at halfway) */
    const k = tint ? Math.max(0, Math.abs(x - S.cx) / (S.x1 - S.cx) - 0.2) * 0.6 : 0;
    c.copy(base).lerp(x < S.cx ? red : blue, k);
    col.push(c.r, c.g, c.b);
  }
  for (let i = 0; i + 1 < per.length; i++) for (let j = 0; j + 1 < W; j++) {
    const a = i * W + j, b = a + 1, d = a + W, e = d + 1;
    /* (cut where a goal's mouth is) */
    const mx = (pos[a * 3] + pos[e * 3]) / 2, mh = (pos[a * 3 + 1] + pos[e * 3 + 1]) / 2, my = (pos[a * 3 + 2] + pos[e * 3 + 2]) / 2;
    if (inMouth(S, mx, my, mh)) continue;
    idx.push(a, d, b, b, d, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  facingIn(g, S);
  g.computeVertexNormals();
  return g;
}

/* turn every triangle to face into the arena (toward the field's middle, a little up off the floor) */
function facingIn(g: THREE.BufferGeometry, S: Shell, target?: THREE.Vector3) {
  const p = g.getAttribute('position') as THREE.BufferAttribute, ix = g.getIndex()!;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), Cv = new THREE.Vector3(), N = new THREE.Vector3(), M = new THREE.Vector3();
  const T = target ?? new THREE.Vector3(S.cx, S.h / 2, S.cy);
  const arr = ix.array as Uint16Array | Uint32Array;
  for (let i = 0; i < arr.length; i += 3) {
    A.fromBufferAttribute(p, arr[i]);
    B.fromBufferAttribute(p, arr[i + 1]);
    Cv.fromBufferAttribute(p, arr[i + 2]);
    N.subVectors(B, A).cross(M.subVectors(Cv, A));
    M.addVectors(A, B).add(Cv).multiplyScalar(1 / 3);
    if (N.dot(M.subVectors(T, M)) < 0) {
      const t = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = t;
    }
  }
  ix.needsUpdate = true;
}

/* the rounded box inset k as a 2D shape (three's x, y = map y), for the ceiling */
function roundShape(S: Shell, k: number) {
  const x0 = S.x0 + k, y0 = S.y0 + k, x1 = S.x1 - k, y1 = S.y1 - k, r = Math.max(0.01, S.r - k);
  const sh = new THREE.Shape();
  sh.moveTo(x0 + r, y0);
  sh.lineTo(x1 - r, y0);
  sh.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  sh.lineTo(x1, y1 - r);
  sh.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  sh.lineTo(x0 + r, y1);
  sh.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  sh.lineTo(x0, y0 + r);
  sh.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  return sh;
}

/* the arena's meshes, once per map */
export function buildShell(S: Shell): THREE.Group {
  const group = new THREE.Group();
  group.name = 'shell';
  const tex = panelTexture();
  const wallMat = new THREE.MeshLambertMaterial({ color: '#ffffff', map: tex, vertexColors: true, side: THREE.FrontSide });
  /* the floor's quarter pipe and the wall: solid */
  const low = new THREE.Mesh(sweep(S, [0, 1], true), wallMat);
  low.receiveShadow = true;
  group.add(low);
  /* the curve over into the ceiling: lighter, half see-through, so the ceiling reads as a glass roof */
  const topMat = new THREE.MeshLambertMaterial({ color: '#ffffff', map: tex, vertexColors: true, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.FrontSide });
  const high = new THREE.Mesh(sweep(S, [2, 2], true), topMat);
  high.renderOrder = 8;
  group.add(high);
  /* the ceiling: a faint grid of 2-tile panels, see-through from below, gone from above */
  const cg = new THREE.ShapeGeometry(roundShape(S, S.hi), 12);
  cg.rotateX(Math.PI / 2);
  cg.translate(0, S.h, 0);
  {
    const p = cg.getAttribute('position') as THREE.BufferAttribute, uv = cg.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / GRID, p.getZ(i) / GRID);
    uv.needsUpdate = true;
  }
  facingIn(cg, S);
  cg.computeVertexNormals();
  const ceilMat = new THREE.MeshBasicMaterial({ color: '#dfe8ff', map: ceilingTexture(), transparent: true, opacity: 0.24, depthWrite: false, side: THREE.FrontSide });
  const ceil = new THREE.Mesh(cg, ceilMat);
  ceil.renderOrder = 9;
  group.add(ceil);
  /* seen from above (Tilted, Manual): the same roof as faint glass from outside, and light lines round its edge and the
     walls' top, so the top of the arena reads without hiding the field */
  const outMat = new THREE.MeshBasicMaterial({ color: '#cfe0ff', map: ceilingTexture(), transparent: true, opacity: 0.09, depthWrite: false, side: THREE.BackSide });
  const roofOut = new THREE.Mesh(cg, outMat);
  roofOut.renderOrder = 9;
  group.add(roofOut);
  const rimMat = new THREE.LineBasicMaterial({ color: '#d6e4ff', transparent: true, opacity: 0.45, depthWrite: false });
  for (const [k, h] of [[S.hi, S.h], [0, S.h - S.hi]] as [number, number][]) {
    const pts = roundShape(S, k).getPoints(24).map((p) => new THREE.Vector3(p.x, h, p.y));
    const rim = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), rimMat);
    rim.renderOrder = 10;
    group.add(rim);
  }
  /* the goal notches: each side, from the floor to the mouth's top, out to where the quarter pipe was cut */
  const sideMat = new THREE.MeshLambertMaterial({ color: '#56617d', map: tex, side: THREE.DoubleSide });
  for (const g of S.goals) {
    const left = (g.x0 + g.x1) / 2 < S.cx;
    const wallX = left ? S.x0 : S.x1, back = left ? g.x0 : g.x1, dir = left ? 1 : -1;
    for (const y of [g.y0, g.y1]) {
      /* (the notch's side up to the mouth's top, then the cut face of the quarter pipe beside it) */
      const shape = new THREE.Shape();
      shape.moveTo(back, 0);
      shape.lineTo(back, g.h);
      shape.lineTo(wallX, g.h);
      for (let i = 10; i >= 0; i--) {
        const a = ((Math.PI / 2) * i) / 10;
        const u = S.lo - S.lo * Math.sin(a), h = S.lo - S.lo * Math.cos(a);
        if (h <= g.h) shape.lineTo(wallX + dir * u, h);
      }
      shape.lineTo(back, 0);
      const sg = new THREE.ShapeGeometry(shape);
      /* (shape x = map x, shape y = height; laid in the plane at this y) */
      const p = sg.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i), p.getY(i), y);
      p.needsUpdate = true;
      sg.computeVertexNormals();
      const m = new THREE.Mesh(sg, sideMat);
      group.add(m);
    }
  }
  /* (nothing here casts the sun's shadow: the ceiling would darken the whole field) */
  group.traverse((o) => {
    o.castShadow = false;
  });
  return group;
}

/* A rounded goal's inside (shared/shell.ts ShellGoal.round) as a surface and its grid lines, in the notch only (from the
   back to the arena's wall) and without its flat floor (the floor's own art): each face of the box, gridded, bent
   round its edges and corners as the physics does (shell.ts roundGoalGap). Null for a square goal. */
export function roundGoalGeometry(S: Shell, g: ShellGoal): { surface: THREE.BufferGeometry; lines: THREE.BufferGeometry } | null {
  const k = g.round ?? 0;
  if (!k) return null;
  const left = (g.x0 + g.x1) / 2 < S.cx;
  /* (the open side pushed out as the physics does; Skyvault's goals open along x) */
  const x0 = left ? g.x0 : g.x0 - k, x1 = left ? g.x1 + k : g.x1;
  const c = [(x0 + x1) / 2, (g.y0 + g.y1) / 2, g.h / 2], hs = [(x1 - x0) / 2, (g.y1 - g.y0) / 2, g.h / 2];
  const inner = hs.map((v) => v - k);
  const inNotch = (x: number) => (left ? x <= S.x0 + 0.02 : x >= S.x1 - 0.02);
  const pos: number[] = [], idx: number[] = [], line: number[] = [];
  const STEP = 0.2, LINE = 5;
  const bend = (v: number[]) => {
    const q = v.map((t, i) => t - c[i]);
    const cl = q.map((t, i) => Math.max(-inner[i], Math.min(inner[i], t)));
    const d = q.map((t, i) => t - cl[i]);
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    return cl.map((t, i) => c[i] + t + (d[i] / l) * k);
  };
  for (let a = 0; a < 3; a++) for (const sg of [-1, 1]) {
    /* (no front face: it's open to the field) */
    if (a === 0 && sg === (left ? 1 : -1)) continue;
    const b = (a + 1) % 3, e = (a + 2) % 3;
    const nb = Math.max(2, Math.ceil((2 * hs[b]) / STEP)), ne = Math.max(2, Math.ceil((2 * hs[e]) / STEP));
    const base = pos.length / 3;
    const P: number[][] = [];
    for (let i = 0; i <= nb; i++) for (let j = 0; j <= ne; j++) {
      const v = [0, 0, 0];
      v[a] = c[a] + sg * hs[a];
      v[b] = c[b] - hs[b] + (2 * hs[b] * i) / nb;
      v[e] = c[e] - hs[e] + (2 * hs[e] * j) / ne;
      const p = bend(v);
      P.push(p);
      /* (three's axes: x, height, y) */
      pos.push(p[0], p[2], p[1]);
    }
    const at = (i: number, j: number) => i * (ne + 1) + j;
    const keep = (...ps: number[][]) => {
      const mx = ps.reduce((t, p) => t + p[0], 0) / ps.length, mh = ps.reduce((t, p) => t + p[2], 0) / ps.length;
      return inNotch(mx) && mh > 0.02;
    };
    for (let i = 0; i < nb; i++) for (let j = 0; j < ne; j++) {
      const p00 = at(i, j), p10 = at(i + 1, j), p01 = at(i, j + 1), p11 = at(i + 1, j + 1);
      if (!keep(P[p00], P[p10], P[p01], P[p11])) continue;
      idx.push(base + p00, base + p10, base + p11, base + p00, base + p11, base + p01);
    }
    /* grid lines about every tile */
    const seg = (p: number[], q: number[]) => {
      if (keep(p, q)) line.push(p[0], p[2], p[1], q[0], q[2], q[1]);
    };
    for (let i = 0; i <= nb; i += LINE) for (let j = 0; j < ne; j++) seg(P[at(i, j)], P[at(i, j + 1)]);
    for (let j = 0; j <= ne; j += LINE) for (let i = 0; i < nb; i++) seg(P[at(i, j)], P[at(i + 1, j)]);
  }
  const surface = new THREE.BufferGeometry();
  surface.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  surface.setIndex(idx);
  surface.computeVertexNormals();
  const lines = new THREE.BufferGeometry();
  lines.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
  return { surface, lines };
}

/* ---------- the camera and riding ---------- */
const G = newGap();
const W3: [number, number, number] = [0, 0, 0];
/* Keep a camera (three's x, height, y) inside the arena, `pad` clear of every surface: under the ceiling, off the walls. */
export function clampCam(S: Shell, p: THREE.Vector3, pad = 0.6) {
  for (let i = 0; i < 4; i++) {
    gapAt(S, p.x, p.z, p.y, pad, G);
    if (G.gap >= 0) break;
    const k = -G.gap + 1e-4;
    p.x += G.nx * k;
    p.z += G.ny * k;
    p.y += G.nz * k;
  }
  return p;
}
/* A ball's surface normal (three's axes: x, height, y) if it's riding the arena, else straight up. z: its height off
   the floor (its bottom), r: its radius, on: touching a curve, wall or the ceiling. */
export function rideNormal(S: Shell, x: number, y: number, z: number, r: number, on: boolean, out: THREE.Vector3) {
  if (!on || z <= 0) return out.set(0, 1, 0);
  gapAt(S, x, y, z + r, r, G);
  return out.set(G.nx, G.nz, G.ny);
}
export function rideForward(n: THREE.Vector3, hx: number, hy: number, out: THREE.Vector3) {
  G.nx = n.x;
  G.ny = n.z;
  G.nz = n.y;
  surfaceWish(G, hx, hy, W3);
  if (!W3[0] && !W3[1] && !W3[2]) return out.set(hx, 0, hy).normalize();
  return out.set(W3[0], W3[2], W3[1]);
}
