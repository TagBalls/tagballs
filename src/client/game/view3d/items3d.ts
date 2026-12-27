/* Item pads in the 3D views (shared/items.ts; Pieces3D owns it): a low dish with a glowing top in the item's colour
   (dim while it comes back, a white rim for a reload station) and the item's icon with its uses on a sprite floating
   over it while it's up. Dishes are instanced meshes refilled each frame; sprites are pooled, their pictures made once
   per item and uses. */
import * as THREE from 'three';
import { ITEM_INFO, itemOfCode } from '../../../shared/simData/items';
import type { DrawInput } from '../render';
import { drawItemIcon, usesLabel } from '../itemArt';

type Ground = (x: number, y: number, layer: number) => number;
const M4 = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const V3 = new THREE.Vector3();
const S3 = new THREE.Vector3();
const C = new THREE.Color();
const CAP = 64;

export class Items3D {
  private group = new THREE.Group();
  private dish: THREE.InstancedMesh;
  private top: THREE.InstancedMesh;
  private rim: THREE.InstancedMesh;
  private sprites: THREE.Sprite[] = [];
  private tex = new Map<string, THREE.SpriteMaterial>();
  private disposables: { dispose(): void }[] = [];

  constructor(private parent: THREE.Object3D) {
    parent.add(this.group);
    const keep = <T extends { dispose(): void }>(x: T) => (this.disposables.push(x), x);
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, order = 0) => {
      const m = new THREE.InstancedMesh(keep(geo), keep(mat), CAP);
      m.count = 0;
      m.frustumCulled = false;
      m.renderOrder = order;
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3);
      this.group.add(m);
      return m;
    };
    this.dish = inst(new THREE.CylinderGeometry(0.56, 0.6, 0.1, 32), new THREE.MeshPhongMaterial({ color: '#ffffff', shininess: 30 }));
    this.top = inst(new THREE.RingGeometry(0.4, 0.5, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), 1);
    this.rim = inst(new THREE.RingGeometry(0.6, 0.64, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthWrite: false }), 1);
  }

  /* the sprite picture for an item and its uses: a dark disc, the icon and a uses tag */
  private mat(k: number, n: number): THREE.SpriteMaterial | null {
    const kind = itemOfCode(k);
    if (!kind) return null;
    const key = `${k}:${usesLabel(n)}`;
    let m = this.tex.get(key);
    if (m) return m;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    g.scale(128, 128);
    g.fillStyle = 'rgba(10,14,24,0.78)';
    g.beginPath();
    g.arc(0.5, 0.5, 0.4, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = ITEM_INFO[kind].color;
    g.lineWidth = 0.04;
    g.stroke();
    drawItemIcon(g, kind, 0.5, 0.47, 0.5);
    const lab = usesLabel(n);
    g.fillStyle = '#0d111c';
    g.beginPath();
    g.arc(0.78, 0.78, 0.15, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = `700 ${lab === '∞' ? 0.24 : 0.2}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(lab, 0.78, 0.79);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    m = new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false });
    this.tex.set(key, m);
    return m;
  }

  update(d: DrawInput, g: Ground, shown: readonly number[], quiet: boolean, t: number) {
    let n = 0, s = 0;
    for (const p of d.itemPads ?? []) {
      if (n >= CAP || !shown.includes(p.l)) continue;
      const kind = itemOfCode(p.k);
      if (!kind) continue;
      const y = g(p.x, p.y, p.l);
      M4.compose(V3.set(p.x, y + 0.05, p.y), Q.identity(), S3.set(1, 1, 1));
      this.dish.setMatrixAt(n, M4);
      this.dish.setColorAt(n, C.set(p.up ? '#2a3348' : '#1a1f2c'));
      M4.compose(V3.set(p.x, y + 0.105, p.y), Q.identity(), S3.set(1, 1, 1));
      this.top.setMatrixAt(n, M4);
      this.top.setColorAt(n, C.set(ITEM_INFO[kind].color).multiplyScalar(p.up ? 0.55 + (quiet ? 0 : 0.15 * Math.sin(t * 4 + p.x)) : 0.1 + 0.25 * p.fill));
      M4.compose(V3.set(p.x, y + 0.11, p.y), Q.identity(), p.station ? S3.set(1, 1, 1) : S3.set(0, 0, 0));
      this.rim.setMatrixAt(n, M4);
      this.rim.setColorAt(n, C.set('#e8ecf3'));
      n++;
      if (!p.up) continue;
      const mat = this.mat(p.k, p.n);
      if (!mat) continue;
      let sp = this.sprites[s];
      if (!sp) {
        sp = new THREE.Sprite(mat);
        sp.renderOrder = 4;
        this.group.add(sp);
        this.sprites.push(sp);
      }
      sp.material = mat;
      sp.visible = true;
      sp.position.set(p.x, y + 0.75, p.y);
      sp.scale.set(0.85, 0.85, 1);
      s++;
    }
    for (let i = s; i < this.sprites.length; i++) this.sprites[i].visible = false;
    this.dish.count = this.top.count = this.rim.count = n;
    for (const m of [this.dish, this.top, this.rim]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  dispose() {
    for (const sp of this.sprites) this.group.remove(sp);
    for (const m of this.tex.values()) {
      m.map?.dispose();
      m.dispose();
    }
    this.tex.clear();
    for (const x of this.disposables) x.dispose();
    this.parent.remove(this.group);
  }
}
