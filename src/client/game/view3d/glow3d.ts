/* Glowing orbs a mode floats over the floor (ClientMode.glows: Wisp's spirit) in the 3D views (view3d.ts): a bright
   core, a soft additive halo, a small light on the floor round it, and a trail of fading sprites behind. Its shadow is
   the 2D art's, on the floor texture (the mode's drawOver in the floor pass). Meshes are made as needed and reused. */
import * as THREE from 'three';
import type { DrawInput } from '../render';

type Ground = (x: number, y: number) => number;
const TRAIL = 14;

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.25, 'rgba(255,255,255,0.6)');
  gr.addColorStop(0.6, 'rgba(255,255,255,0.15)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

type Orb = { core: THREE.Mesh; halo: THREE.Sprite; pool: THREE.Sprite; trail: THREE.Sprite[] };

export class Glow3D {
  private group = new THREE.Group();
  private tex = glowTexture();
  private geo = new THREE.SphereGeometry(1, 20, 14);
  private orbs: Orb[] = [];
  private ground: Ground = () => 0;

  constructor(parent: THREE.Object3D) {
    parent.add(this.group);
  }
  build(ground: Ground) {
    this.ground = ground;
  }

  private sprite(order: number) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.renderOrder = order;
    this.group.add(s);
    return s;
  }
  private orb(i: number): Orb {
    let o = this.orbs[i];
    if (o) return o;
    const core = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true }));
    core.renderOrder = 6;
    this.group.add(core);
    o = this.orbs[i] = { core, halo: this.sprite(7), pool: this.sprite(2), trail: Array.from({ length: TRAIL }, () => this.sprite(5)) };
    return o;
  }

  update(d: DrawInput) {
    const list = d.mode?.glows?.(d.renderTick, d.now) ?? [];
    for (let i = 0; i < list.length; i++) {
      const gl = list[i], o = this.orb(i);
      const base = this.ground(gl.x, gl.y);
      const y = base + gl.z;
      (o.core.material as THREE.MeshBasicMaterial).color.set(gl.core);
      (o.core.material as THREE.MeshBasicMaterial).opacity = gl.alpha;
      o.core.scale.setScalar(gl.r);
      o.core.position.set(gl.x, y, gl.y);
      o.core.visible = true;
      const flick = d.reduceEffects ? 1 : 0.93 + 0.07 * Math.sin(d.now / 55) * Math.sin(d.now / 83);
      const hm = o.halo.material as THREE.SpriteMaterial;
      hm.color.set(gl.halo);
      hm.opacity = 0.9 * gl.alpha;
      o.halo.scale.setScalar(gl.r * 7 * flick);
      o.halo.position.set(gl.x, y, gl.y);
      o.halo.visible = true;
      /* the light it throws on the floor under it */
      const pm = o.pool.material as THREE.SpriteMaterial;
      pm.color.set(gl.halo);
      pm.opacity = 0.35 * gl.alpha;
      o.pool.scale.setScalar(2.2);
      o.pool.position.set(gl.x, base + 0.05, gl.y);
      o.pool.visible = true;
      const tr = gl.trail ?? [];
      for (let k = 0; k < TRAIL; k++) {
        const s = o.trail[k];
        /* the newest points last: spread the sprites over the trail, oldest faintest */
        const idx = tr.length ? Math.floor((k / TRAIL) * tr.length) : -1;
        const p = idx >= 0 ? tr[idx] : null;
        if (!p) { s.visible = false; continue; }
        const f = (idx + 1) / tr.length;
        const sm = s.material as THREE.SpriteMaterial;
        sm.color.set('#b98cff');
        sm.opacity = 0.5 * f * gl.alpha;
        s.scale.setScalar(gl.r * (1 + 2.2 * f));
        s.position.set(p.x, this.ground(p.x, p.y) + p.z, p.y);
        s.visible = true;
      }
    }
    for (let i = list.length; i < this.orbs.length; i++) {
      const o = this.orbs[i];
      o.core.visible = o.halo.visible = o.pool.visible = false;
      for (const s of o.trail) s.visible = false;
    }
  }

  dispose() {
    for (const o of this.orbs) {
      (o.core.material as THREE.Material).dispose();
      for (const s of [o.halo, o.pool, ...o.trail]) (s.material as THREE.Material).dispose();
    }
    this.orbs = [];
    this.geo.dispose();
    this.tex.dispose();
    this.group.parent?.remove(this.group);
  }
}
