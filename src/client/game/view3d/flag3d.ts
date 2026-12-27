/* The flag as a 3D object in the 3D views (view3d.ts): a pole on a small round base with a ball on top, and a cloth in
   the flag's color hanging from it, waving gently (still with Fewer effects), lit and shaded like the rest. The cloth
   hangs toward the camera's right, and the pole leans away from the camera by how steeply it looks down (`leanFor`):
   upright from a low camera (third person, first person), up to LEAN straight down (top-down), where an upright pole
   would be a dot; so the cloth faces the camera and the flag reads at a glance from each view.
   Home flags stand on their spot (see-through while carried or locked, as in 2D; the floor keeps their dashed ring);
   a carried flag rides the top of its carrier. Every flag of one kind is one mesh refilled each frame (a few hundred
   vertices), so solid home flags, see-through ones and carried ones are a draw call each at most. Straight down, home
   flags are drawn over the walls (a flag beside a wall leans into it) and under the balls; from an angle they're
   hidden by what stands in front, like everything else. Carried ones draw over their carrier. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/* how far the pole leans from upright looking straight down (radians); none from LEAN_FROM down to level */
const LEAN = 1.0;
const LEAN_FROM = Math.PI / 6;
/* the lean for a camera looking down at `down` radians below level */
const leanFor = (down: number) => LEAN * Math.max(0, Math.min(1, (down - LEAN_FROM) / (Math.PI / 2 - LEAN_FROM)));
/* the pole's length and the cloth's size (tiles, at scale 1) */
const POLE = 1.05;
const CW = 0.6, CH = 0.36;
/* the cloth's grid: columns along it, rows down it */
const NX = 10, NY = 3;
/* the wave's phase across the cloth (radians): about one fold */
const WAVE = 5.5;
/* a flag at home a little bigger than a carried one, as 2D draws them */
const HOME_S = 1.15;
const BASE_C = '#3d4454', POLE_C = '#e6ebf3', KNOB_C = '#ffffff';

/* the pole, its knob and (home flags) the base, in the flag's own frame: the foot at the origin, the pole up +y */
function rig(base: boolean) {
  const parts: THREE.BufferGeometry[] = [];
  const paint = (g: THREE.BufferGeometry, hex: string) => {
    g.deleteAttribute('uv');
    const c = new THREE.Color(hex), n = g.getAttribute('position').count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    parts.push(g);
  };
  if (base) paint(new THREE.CylinderGeometry(0.12, 0.145, 0.05, 14).translate(0, 0.025, 0), BASE_C);
  paint(new THREE.CylinderGeometry(0.024, 0.03, POLE, 8, 1, true).translate(0, POLE / 2 + 0.02, 0), POLE_C);
  paint(new THREE.SphereGeometry(0.052, 10, 6).translate(0, POLE + 0.05, 0), KNOB_C);
  /* (the base's vertices come first: it sits flat while the pole leans) */
  const nb = base ? parts[0].getAttribute('position').count : 0;
  const g = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return { nb, pos: g.getAttribute('position').array as Float32Array, nor: g.getAttribute('normal').array as Float32Array, col: g.getAttribute('color').array as Float32Array, idx: Array.from(g.index!.array), n: g.getAttribute('position').count, dispose: () => g.dispose() };
}

const CV = (NX + 1) * (NY + 1);
const CLOTH_IDX: number[] = [];
for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
  const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
  CLOTH_IDX.push(a, c, b, b, c, d);
}

/* what was drawn this frame, for tests (view3d.ts flagsState) */
interface Flag3DSeen { kind: 'home' | 'carried'; x: number; y: number; h: number; color: string; alpha: number; team: number; lean: number; id?: number }

/* one mesh holding every flag of a kind */
class Batch {
  mesh: THREE.Mesh;
  private geo = new THREE.BufferGeometry();
  private pos = new Float32Array(0);
  private nor = new Float32Array(0);
  private col = new Float32Array(0);
  private cap = 0;
  private n = 0;
  private rig: ReturnType<typeof rig>;
  private per: number;
  private perIdx: number;
  constructor(parent: THREE.Object3D, mat: THREE.Material, order: number, base: boolean, shadow: boolean) {
    this.rig = rig(base);
    this.per = this.rig.n + CV;
    this.perIdx = this.rig.idx.length + CLOTH_IDX.length;
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.renderOrder = order;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = shadow;
    this.mesh.visible = false;
    parent.add(this.mesh);
  }
  private grow(cap: number) {
    this.cap = cap;
    const V = cap * this.per;
    this.pos = new Float32Array(V * 3);
    this.nor = new Float32Array(V * 3);
    this.col = new Float32Array(V * 4);
    const idx: number[] = [];
    for (let k = 0; k < cap; k++) {
      const o = k * this.per;
      for (const i of this.rig.idx) idx.push(o + i);
      for (const i of CLOTH_IDX) idx.push(o + this.rig.n + i);
    }
    this.geo.dispose();
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setIndex(idx);
    this.mesh.geometry = this.geo;
  }
  begin() {
    this.n = 0;
  }
  /* a flag with its foot at (x, h, y) (three's x, y, z), `s` its size, the cloth along (rx, 0, rz) (level, unit) and the
     pole leaning `lean` away from the camera (toward (rz, 0, -rx)), the cloth `cloth` (linear rgb) at `alpha`, waving
     at time t (`flutter` 0..1 faster) */
  add(x: number, h: number, y: number, s: number, rx: number, rz: number, lean: number, cloth: THREE.Color, alpha: number, t: number, flutter: number) {
    if (this.n >= this.cap) {
      const keep = { pos: this.pos, nor: this.nor, col: this.col, n: this.n };
      this.grow(Math.max(2, this.cap * 2));
      this.pos.set(keep.pos.subarray(0, keep.n * this.per * 3));
      this.nor.set(keep.nor.subarray(0, keep.n * this.per * 3));
      this.col.set(keep.col.subarray(0, keep.n * this.per * 4));
    }
    const P = this.pos, N = this.nor, C = this.col, R = this.rig;
    let v = this.n * this.per;
    /* the flag's frame: its x the cloth's way, its y the pole (upright for the base, leaning after), z = x × y */
    let yx = 0, yy = 1, yz = 0, zx = -rz, zy = 0, zz = rx;
    const put = (lx: number, ly: number, lz: number, nx: number, ny: number, nz: number) => {
      const k = v * 3;
      P[k] = x + (lx * rx + ly * yx + lz * zx) * s;
      P[k + 1] = h + (ly * yy + lz * zy) * s;
      P[k + 2] = y + (lx * rz + ly * yz + lz * zz) * s;
      N[k] = nx * rx + ny * yx + nz * zx;
      N[k + 1] = ny * yy + nz * zy;
      N[k + 2] = nx * rz + ny * yz + nz * zz;
      v++;
    };
    const v0 = v;
    for (let i = 0; i < R.n; i++) {
      const k = i * 3;
      if (i === R.nb) {
        const cl = Math.cos(lean), sl = Math.sin(lean);
        [yx, yy, yz] = [rz * sl, cl, -rx * sl];
        [zx, zy, zz] = [-rz * yy, rz * yx - rx * yz, rx * yy];
      }
      put(R.pos[k], R.pos[k + 1], R.pos[k + 2], R.nor[k], R.nor[k + 1], R.nor[k + 2]);
    }
    /* the cloth: a wave running from the pole to the free end, bigger toward the end, which droops a touch */
    const freq = 2.2 + flutter * 3.5, amp = 0.07 + flutter * 0.03, ph = x * 1.3 + y * 0.7;
    const top = POLE - 0.01, x0 = 0.02;
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) {
      const u = i / NX, w = t * freq - u * WAVE + ph;
      const z = Math.sin(w) * amp * u;
      const dz = (-WAVE * Math.cos(w) * u + Math.sin(w)) * amp;
      /* (its normal: across the wave, square to the pole; the droop stays in the cloth's plane) */
      const nl = Math.hypot(dz, CW) || 1;
      put(x0 + u * CW * (1 - 0.04 * u), top - (j / NY) * CH * (1 - 0.12 * u) - u * u * 0.06, z, -dz / nl, 0, CW / nl);
    }
    /* colors: the rig's own, the cloth's; alpha on all */
    for (let i = 0; i < R.n; i++) {
      const k = (v0 + i) * 4;
      C[k] = R.col[i * 3];
      C[k + 1] = R.col[i * 3 + 1];
      C[k + 2] = R.col[i * 3 + 2];
      C[k + 3] = alpha;
    }
    /* (a touch darker toward the hem, and lit a little under full so the folds' shading shows rather than clipping) */
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) {
      const k = (v0 + R.n + j * (NX + 1) + i) * 4, f = 0.72 * (1 - 0.16 * (j / NY));
      C[k] = cloth.r * f;
      C[k + 1] = cloth.g * f;
      C[k + 2] = cloth.b * f;
      C[k + 3] = alpha;
    }
    this.n++;
  }
  end() {
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    const used = this.n * this.per;
    this.geo.setDrawRange(0, this.n * this.perIdx);
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 4]] as const) {
      const a = this.geo.getAttribute(name) as THREE.BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, used * size);
      a.needsUpdate = true;
    }
  }
  dispose(parent: THREE.Object3D) {
    parent.remove(this.mesh);
    this.geo.dispose();
    this.rig.dispose();
  }
}

export class Flags3D {
  private home: Batch;
  private ghost: Batch;
  private carried: Batch;
  private mats: THREE.Material[];
  private c = new THREE.Color();
  private homeMat: THREE.Material;
  /* this frame's view: the cloth's way (the camera's right, level) and the lean */
  private rx = 1;
  private rz = 0;
  private lean = LEAN;
  /* this frame's flags (tests) */
  seen: Flag3DSeen[] = [];

  constructor(private parent: THREE.Object3D) {
    /* home flags: under the balls; straight down over the walls too (view) */
    const lit = (o: THREE.MeshLambertMaterialParameters) => new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, depthWrite: false, ...o });
    const homeMat = lit({ depthTest: false });
    const ghostMat = lit({ depthTest: false });
    const carMat = lit({});
    this.mats = [homeMat, ghostMat, carMat];
    this.homeMat = homeMat;
    this.home = new Batch(parent, homeMat, 3.5, true, true);
    this.ghost = new Batch(parent, ghostMat, 3.5, true, false);
    this.carried = new Batch(parent, carMat, 7, false, false);
  }

  /* the camera this frame: its right (level part of it) and how far down it looks; `overhead` straight down, where home
     flags draw over the walls, since one beside a wall leans into it (from an angle a solid one hides what's behind) */
  view(rightX: number, rightZ: number, down: number, overhead: boolean) {
    const l = Math.hypot(rightX, rightZ);
    [this.rx, this.rz] = l > 1e-3 ? [rightX / l, rightZ / l] : [1, 0];
    this.lean = overhead ? LEAN : leanFor(down);
    const m = this.homeMat;
    if (m.depthTest === overhead) {
      m.depthTest = !overhead;
      m.depthWrite = !overhead;
    }
  }
  begin() {
    this.home.begin();
    this.ghost.begin();
    this.carried.begin();
    this.seen.length = 0;
  }
  /* the cloth's way this frame (tests) */
  get right() {
    return { x: this.rx, z: this.rz };
  }
  /* a flag at home, its foot on the floor at (x, h, y) */
  addHome(x: number, h: number, y: number, team: number, color: string, alpha: number, t: number) {
    this.c.set(color);
    (alpha < 1 ? this.ghost : this.home).add(x, h, y, HOME_S, this.rx, this.rz, this.lean, this.c, alpha, t, 0);
    this.seen.push({ kind: 'home', x, y, h, color, alpha, team, lean: this.lean });
  }
  /* the carrier `id`'s flag, its foot at (x, h, y) on the carrier's top; `speed` the carrier's (tiles/s) */
  addCarried(id: number, x: number, h: number, y: number, team: number, color: string, s: number, t: number, speed: number) {
    this.c.set(color);
    this.carried.add(x, h, y, s, this.rx, this.rz, this.lean, this.c, 1, t, Math.min(1, Math.max(0, (speed - 1) / 6)));
    this.seen.push({ kind: 'carried', x, y, h, color, alpha: 1, team, lean: this.lean, id });
  }
  end() {
    this.home.end();
    this.ghost.end();
    this.carried.end();
  }

  dispose() {
    this.home.dispose(this.parent);
    this.ghost.dispose(this.parent);
    this.carried.dispose(this.parent);
    for (const m of this.mats) m.dispose();
  }
}
