/* Boost and Boostball in the 3D views (view3d.ts): boost pads raised over their 2D floor art (a glowing dish, dim while
   it refills), the flame out of the back of every boosting ball, and goal frames on a Boostball map (posts, a crossbar
   over the big ball's height and a see-through net in the team's colour, from each team's end zone tiles). Pads and
   flames are instanced meshes refilled each frame; the goals are built once per map. */
import * as THREE from 'three';
import { PHYS } from '../../../shared/constants';
import type { MapDef, ParsedMap } from '../../../shared/map';
import { sizeOf } from '../../../shared/simData/powers';
import { teamColor, type DrawInput } from '../render';
import { shellOf } from '../../../shared/simData/shell';
import { roundGoalGeometry } from './shell3d';

type Ground = (x: number, y: number) => number;
const M4 = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const V3 = new THREE.Vector3();
const S3 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const DIR = new THREE.Vector3();
/* the crossbar's height: over the big ball (2.7 across) */
const BAR_H = 3.3;

export class Boost3D {
  private group = new THREE.Group();
  private goals = new THREE.Group();
  private pads: THREE.InstancedMesh;
  private padTops: THREE.InstancedMesh;
  private flames: THREE.InstancedMesh;
  private cores: THREE.InstancedMesh;
  private ground: Ground = () => 0;
  /* an arena with a ceiling (shared/shell.ts) */
  private shell = false;
  private disposables: { dispose(): void }[] = [];

  constructor(private parent: THREE.Object3D) {
    parent.add(this.group);
    this.group.add(this.goals);
    const keep = <T extends { dispose(): void }>(x: T) => (this.disposables.push(x), x);
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, order = 0) => {
      const m = new THREE.InstancedMesh(keep(geo), keep(mat), cap);
      m.count = 0;
      m.frustumCulled = false;
      m.renderOrder = order;
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      this.group.add(m);
      return m;
    };
    this.pads = inst(new THREE.CylinderGeometry(1, 1.08, 0.1, 32), new THREE.MeshPhongMaterial({ color: '#ffffff', shininess: 40 }), 64);
    this.padTops = inst(new THREE.CircleGeometry(0.82, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), 64, 1);
    /* a cone along +y, its base at the origin (turned to point back along the ball's motion) */
    const cone = new THREE.ConeGeometry(1, 1, 18, 1, true).translate(0, 0.5, 0);
    this.flames = inst(cone, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }), 32, 5);
    this.cores = inst(cone.clone(), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }), 32, 6);
  }

  /* once per map: the goal frames on a Boostball map */
  build(m: ParsedMap, def: MapDef | null, ground: Ground) {
    this.ground = ground;
    this.shell = !!def?.shell;
    for (const c of [...this.goals.children]) {
      this.goals.remove(c);
      const mesh = c as THREE.Mesh;
      mesh.geometry?.dispose();
      (mesh.material as THREE.Material | undefined)?.dispose?.();
    }
    if (def?.mode !== 'mini' || def.mini !== 'boostball') return;
    /* (an arena with a ceiling: the crossbar at the mouth's top, shared/shell.ts) */
    const barH = def.shell?.goals?.[0]?.h ?? BAR_H;
    for (const team of [1, 2]) {
      const zs = m.features.filter((f) => f.type === 'endzone' && f.team === team);
      if (!zs.length) continue;
      const x0 = Math.min(...zs.map((f) => f.cx)) - 0.5, x1 = Math.max(...zs.map((f) => f.cx)) + 0.5;
      const y0 = Math.min(...zs.map((f) => f.cy)) - 0.5, y1 = Math.max(...zs.map((f) => f.cy)) + 0.5;
      /* the mouth faces the middle of the map */
      const left = (x0 + x1) / 2 < m.w / 2;
      const mx = left ? x1 : x0, back = left ? x0 : x1;
      const g0 = ground(mx, (y0 + y1) / 2);
      const col = new THREE.Color(teamColor(team));
      const post = new THREE.MeshPhongMaterial({ color: '#f4f1ea', shininess: 70, emissive: col, emissiveIntensity: 0.15 });
      for (const py of [y0, y1]) {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, barH, 14), post);
        p.position.set(mx, g0 + barH / 2, py);
        p.castShadow = true;
        this.goals.add(p);
      }
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, y1 - y0, 14), post.clone());
      bar.rotation.x = Math.PI / 2;
      bar.position.set(mx, g0 + barH, (y0 + y1) / 2);
      this.goals.add(bar);
      const net = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
      /* a rounded goal (shared/shell.ts ShellGoal.round): the net follows its curves, the back and sides into the floor and
         the roof */
      const S = shellOf(def);
      const sg = S?.goals.find((q) => ((q.x0 + q.x1) / 2 < S.cx) === left);
      const rg = S && sg ? roundGoalGeometry(S, sg) : null;
      if (rg) {
        const curved = new THREE.Mesh(rg.surface, net);
        curved.renderOrder = 7;
        this.goals.add(curved);
        this.goals.add(new THREE.LineSegments(rg.lines, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.4, depthWrite: false })));
        continue;
      }
      /* the net: top and back, see-through in the team's colour */
      const top = new THREE.Mesh(new THREE.PlaneGeometry(Math.abs(mx - back), y1 - y0).rotateX(-Math.PI / 2), net);
      top.position.set((mx + back) / 2, g0 + barH, (y0 + y1) / 2);
      this.goals.add(top);
      const bk = new THREE.Mesh(new THREE.PlaneGeometry(y1 - y0, barH).rotateY(Math.PI / 2), net.clone());
      bk.position.set(back, g0 + barH / 2, (y0 + y1) / 2);
      this.goals.add(bk);
      /* the net's lines */
      const lines = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(Math.abs(mx - back), barH, y1 - y0, 3, 3, 9)), new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.35 }));
      lines.position.set((mx + back) / 2, g0 + barH / 2, (y0 + y1) / 2);
      this.goals.add(lines);
    }
  }

  update(d: DrawInput, t: number) {
    const C = new THREE.Color();
    /* pads */
    let n = 0;
    for (const p of d.boostPads ?? []) {
      if (n >= 64) break;
      const r = p.big ? 0.92 : 0.5, y = this.ground(p.x, p.y);
      M4.compose(V3.set(p.x, y + 0.05, p.y), Q.identity(), S3.set(r, 1, r));
      this.pads.setMatrixAt(n, M4);
      this.pads.setColorAt(n, C.set(p.up ? '#3a2410' : '#2a2018'));
      const k = p.up ? 0.85 + 0.15 * Math.sin(t * 5 + p.x) : 0.25 * p.fill;
      M4.compose(V3.set(p.x, y + 0.115, p.y), Q.identity(), S3.set(r, 1, r));
      this.padTops.setMatrixAt(n, M4);
      this.padTops.setColorAt(n, C.set(p.big ? '#ff8a2a' : '#ffb23d').multiplyScalar(k));
      n++;
    }
    this.pads.count = this.padTops.count = n;
    for (const m of [this.pads, this.padTops]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    /* flames */
    let f = 0;
    for (const b of d.balls) {
      /* (in an arena with a ceiling a ball boosts up walls and through the air too: the flame points back along its
         motion in 3D) */
      const air = this.shell && b.z > 0;
      if (!b.bst || (b.z > 0 && !air) || f >= 32) continue;
      const vz = air ? b.vz ?? 0 : 0;
      const sp = Math.hypot(b.vx, b.vy, vz);
      if (sp < 0.3) continue;
      const R = PHYS.ballRadius * sizeOf(b.flags), y = this.ground(b.x, b.y) + Math.max(0, air ? b.z : 0) + R;
      const ux = -b.vx / sp, uy = -b.vy / sp, uz = -vz / sp;
      const flick = 0.85 + 0.15 * Math.sin(t * 40 + b.x * 3);
      const len = R * (1.5 + Math.min(1, sp / 11) * 1.4) * flick;
      Q.setFromUnitVectors(UP, DIR.set(ux, uz, uy));
      M4.compose(V3.set(b.x + ux * R * 0.5, y + uz * R * 0.5, b.y + uy * R * 0.5), Q, S3.set(R * 0.62, len, R * 0.62));
      this.flames.setMatrixAt(f, M4);
      this.flames.setColorAt(f, C.set('#ff7a1a'));
      M4.compose(V3.set(b.x + ux * R * 0.5, y + uz * R * 0.5, b.y + uy * R * 0.5), Q, S3.set(R * 0.32, len * 0.55, R * 0.32));
      this.cores.setMatrixAt(f, M4);
      this.cores.setColorAt(f, C.set('#fff1c4'));
      f++;
    }
    this.flames.count = this.cores.count = f;
    for (const m of [this.flames, this.cores]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  dispose() {
    this.build({ features: [], w: 0, h: 0 } as unknown as ParsedMap, null, () => 0);
    for (const x of this.disposables) x.dispose();
    this.parent.remove(this.group);
  }
}
