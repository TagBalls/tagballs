/* The egg toss in the 3D views (game/eggToss.ts: the same flights, marks and ball splats the 2D view steps): eggs in
   the air as small lit eggs at their height (their shadow stays on the floor picture), splats on the walls standing on
   the wall's face where the egg hit (drips running down it) instead of lying on the floor at its foot, and splats on
   the balls laid over the ball's top, bent to its round. Floor splats stay on the floor picture, as in 2D. Seen from
   straight above (top-down) a wall's face is edge-on, so there the wall splats stay on the floor picture too
   (render.ts floorEggWalls). The splats are the 2D sprites (eggSprites), side by side in one picture per kind; each kind
   is one mesh refilled each frame, hidden when empty (no draw call). */
import * as THREE from 'three';
import { BALL_MS, eggSprites, markFade, type EggToss } from '../eggToss';
import { tossAt } from '../../../shared/eggToss';
import { PHYS } from '../../../shared/constants';

/* the sprites' half sizes in tiles (eggToss.ts WALL_HALF, BALL_HALF) */
const WALL_HALF = 1.6, BALL_HALF = 0.6;
/* on a wall's face: the splat's middle this high over the floor, at this share of its 2D size (the 2D sprite also
   covers the floor beside the wall; on the face it has the wall's height only), built-up ones grown less */
const WALL_MID = 0.4, WALL_K = 0.62, WALL_S_MAX = 1.3;
const VARIANTS = 4;
/* a ball splat's grid (bent over the ball): cells a side */
const BG = 3;

/* one mesh of textured quads (n x n cells each), refilled each frame */
class Quads {
  mesh: THREE.Mesh;
  private geo = new THREE.BufferGeometry();
  private pos = new Float32Array(0);
  private uv = new Float32Array(0);
  private col = new Float32Array(0);
  private cap = 0;
  n = 0;
  readonly per: number;
  constructor(parent: THREE.Object3D, mat: THREE.Material, private cells: number, order: number) {
    this.per = (cells + 1) * (cells + 1);
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.visible = false;
    parent.add(this.mesh);
  }
  private grow(cap: number) {
    this.cap = cap;
    const V = cap * this.per, c = this.cells;
    this.pos = new Float32Array(V * 3);
    this.uv = new Float32Array(V * 2);
    this.col = new Float32Array(V * 4);
    const idx: number[] = [];
    for (let k = 0; k < cap; k++) {
      const o = k * this.per;
      for (let j = 0; j < c; j++) for (let i = 0; i < c; i++) {
        const a = o + j * (c + 1) + i, b = a + 1, d = a + c + 1, e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
    }
    this.geo.dispose();
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setIndex(idx);
    this.mesh.geometry = this.geo;
  }
  begin() {
    this.n = 0;
  }
  /* a quad's vertex (i, j) of its grid: where, its picture's (u, v), its alpha */
  next(): number {
    if (this.n >= this.cap) {
      const keep = { p: this.pos, u: this.uv, c: this.col, n: this.n };
      this.grow(Math.max(8, this.cap * 2));
      this.pos.set(keep.p.subarray(0, keep.n * this.per * 3));
      this.uv.set(keep.u.subarray(0, keep.n * this.per * 2));
      this.col.set(keep.c.subarray(0, keep.n * this.per * 4));
    }
    return this.n++ * this.per;
  }
  put(v: number, x: number, y: number, z: number, u: number, w: number, a: number) {
    this.pos[v * 3] = x;
    this.pos[v * 3 + 1] = y;
    this.pos[v * 3 + 2] = z;
    this.uv[v * 2] = u;
    this.uv[v * 2 + 1] = w;
    this.col[v * 4] = this.col[v * 4 + 1] = this.col[v * 4 + 2] = 1;
    this.col[v * 4 + 3] = a;
  }
  end() {
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    const V = this.n * this.per;
    this.geo.setDrawRange(0, this.n * this.cells * this.cells * 6);
    for (const [name, size] of [['position', 3], ['uv', 2], ['color', 4]] as const) {
      const at = this.geo.getAttribute(name) as THREE.BufferAttribute;
      at.clearUpdateRanges();
      at.addUpdateRange(0, V * size);
      at.needsUpdate = true;
    }
  }
  dispose(parent: THREE.Object3D) {
    parent.remove(this.mesh);
    this.geo.dispose();
  }
}

/* the variants side by side in one picture */
function atlas(imgs: readonly (HTMLCanvasElement | OffscreenCanvas)[]): THREE.CanvasTexture | null {
  if (imgs.length < VARIANTS) return null;
  const w = imgs[0].width, h = imgs[0].height;
  const c = document.createElement('canvas');
  c.width = w * VARIANTS;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) return null;
  imgs.slice(0, VARIANTS).forEach((im, i) => g.drawImage(im as CanvasImageSource, i * w, 0));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), V3 = new THREE.Vector3(), S3 = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1), DIR = new THREE.Vector3();
const N = new THREE.Vector3(), A1 = new THREE.Vector3(), A2 = new THREE.Vector3(), P0 = new THREE.Vector3(), C0 = new THREE.Vector3();

/* a ball as the 3D view drew it this frame: its middle and radius */
type BallAt = (id: number) => { x: number; y: number; z: number; r: number } | null;

export class Eggs3D {
  private group = new THREE.Group();
  private eggs: THREE.InstancedMesh;
  private wallMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  private ballMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  private walls: Quads;
  private onBalls: Quads;
  private texOk = false;
  /* this frame's counts (tests) */
  seen = { eggs: 0, walls: 0, balls: 0 };

  constructor(private parent: THREE.Object3D) {
    parent.add(this.group);
    const eggGeo = new THREE.SphereGeometry(1, 14, 10);
    this.eggs = new THREE.InstancedMesh(eggGeo, new THREE.MeshPhongMaterial({ color: '#fff8ea', shininess: 50, specular: 0x444444 }), 40);
    this.eggs.count = 0;
    this.eggs.frustumCulled = false;
    this.eggs.castShadow = true;
    this.eggs.visible = false;
    this.group.add(this.eggs);
    this.walls = new Quads(this.group, this.wallMat, 1, 3);
    this.onBalls = new Quads(this.group, this.ballMat, BG, 6);
  }

  /* the sprites as textures, once they're made (the first throw anyone makes) */
  private textures() {
    if (this.texOk) return true;
    const s = eggSprites();
    const w = atlas(s.wall), b = atlas(s.ball);
    if (!w || !b) return false;
    this.wallMat.map = w;
    this.ballMat.map = b;
    this.wallMat.needsUpdate = this.ballMat.needsUpdate = true;
    this.texOk = true;
    return true;
  }

  /* each frame: `eggs` the renderer's toss, `base` the floor's height, `walls` whether wall splats stand on the faces
     here (not top-down), `ballAt` the balls as drawn */
  update(eggs: EggToss, now: number, base: number, walls: boolean, ballAt: BallAt, quiet: boolean) {
    this.seen = { eggs: 0, walls: 0, balls: 0 };
    const busy = eggs.flights.length || (walls && eggs.marks.length) || eggs.onBalls.size;
    if (!busy) {
      this.eggs.visible = this.walls.mesh.visible = this.onBalls.mesh.visible = false;
      return;
    }
    const R = PHYS.ballRadius;
    /* eggs in the air: at the thrower's middle height over the floor plus the arc, the long way along the throw, turning */
    let n = 0;
    for (const f of eggs.flights) {
      if (now < f.at || f.path.close || n >= 40) continue;
      const ms = now - f.at, p = tossAt(f.path, f.x, f.y, f.a, ms);
      DIR.set(Math.cos(f.a), 0, Math.sin(f.a));
      Q.setFromUnitVectors(Z, DIR);
      Q2.setFromAxisAngle(Z, quiet ? 0 : (ms / 1000) * 9);
      Q.multiply(Q2);
      M4.compose(V3.set(p.x, base + R + p.h, p.y), Q, S3.set(0.1, 0.1, 0.13));
      this.eggs.setMatrixAt(n++, M4);
    }
    this.eggs.count = n;
    this.eggs.instanceMatrix.needsUpdate = true;
    this.eggs.visible = n > 0;
    this.seen.eggs = n;
    if (!this.textures()) {
      this.walls.mesh.visible = this.onBalls.mesh.visible = false;
      return;
    }
    /* wall splats: on the face, drips running down; the sprite's x (out from the wall in 2D) runs down the face */
    this.walls.begin();
    if (walls) {
      for (const m of eggs.marks) {
        if (m.floor) continue;
        const f = markFade(m, now);
        if (f <= 0) continue;
        const a = 0.92 * f;
        const h = WALL_HALF * WALL_K * Math.min(m.s, WALL_S_MAX);
        const nx = Math.cos(m.ang), nz = Math.sin(m.ang), tx = -nz, tz = nx;
        const cx = m.x + nx * 0.012, cz = m.y + nz * 0.012, cy = base + WALL_MID;
        const v = this.walls.next(), u0 = m.v / VARIANTS;
        /* corners (i along the sprite's x, j along its y): x -> down the face, y -> along it */
        for (let j = 0; j <= 1; j++) for (let i = 0; i <= 1; i++) {
          const sx = (i * 2 - 1) * h, sy = (j * 2 - 1) * h;
          this.walls.put(v + j * 2 + i, cx + tx * sy, cy - sx, cz + tz * sy, u0 + i / VARIANTS, 1 - j, a);
        }
        this.seen.walls++;
      }
    }
    this.walls.end();
    /* ball splats: where they sit on the ball seen from above, on its top half, bent to the ball */
    this.onBalls.begin();
    for (const [id, list] of eggs.onBalls) {
      const b = ballAt(id);
      if (!b) continue;
      C0.set(b.x, b.z, b.y);
      for (const s of list) {
        const t = (now - s.at) / BALL_MS;
        const a = t < 0.6 ? 1 : Math.max(0, 1 - (t - 0.6) / 0.4);
        if (a <= 0) continue;
        const dx = s.dx, dz = s.dy, up = Math.sqrt(Math.max(0, 1 - dx * dx - dz * dz));
        N.set(dx, up, dz).normalize();
        /* the sprite's axes on the ball: its turn about the normal */
        A1.set(Math.cos(s.rot), 0, Math.sin(s.rot));
        A1.addScaledVector(N, -A1.dot(N)).normalize();
        A2.crossVectors(N, A1);
        const h = (BALL_HALF * s.s * b.r) / R;
        const v = this.onBalls.next(), u0 = s.v / VARIANTS;
        for (let j = 0; j <= BG; j++) for (let i = 0; i <= BG; i++) {
          const sx = (i / BG) * 2 - 1, sy = (j / BG) * 2 - 1;
          P0.copy(N).multiplyScalar(b.r).add(C0).addScaledVector(A1, sx * h).addScaledVector(A2, sy * h);
          /* (onto the ball, a hair out) */
          P0.sub(C0).normalize().multiplyScalar(b.r * 1.015).add(C0);
          this.onBalls.put(v + j * (BG + 1) + i, P0.x, P0.y, P0.z, u0 + (i / BG) / VARIANTS, 1 - j / BG, a);
        }
        this.seen.balls++;
      }
    }
    this.onBalls.end();
  }

  dispose() {
    this.walls.dispose(this.group);
    this.onBalls.dispose(this.group);
    this.eggs.geometry.dispose();
    (this.eggs.material as THREE.Material).dispose();
    this.eggs.dispose();
    this.wallMat.map?.dispose();
    this.ballMat.map?.dispose();
    this.wallMat.dispose();
    this.ballMat.dispose();
    this.parent.remove(this.group);
  }
}

