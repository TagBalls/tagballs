/* The map editor's 3D view, the part that needs three.js. Loaded with a dynamic
   import by editor/edit3d.tsx the first time 3D is turned on, so the 2D editor never fetches three.js.

   It is the game's own 3D view (game/view3d/view3d.ts, Free camera mode, `edit` set) drawing a still map: walls,
   heights, ramps, layers and drawn walls come from world3d.ts as in a game. On top it lays the editor's overlays (hover
   outline, placement previews, selection, wires: everything Editor.tsx draws over the map in 2D) as one texture on the
   floor of the layer being edited, draped over terrain and ramps, plus a faint copy that shows through walls.

   Picking: a ray from the camera is walked over the edited layer's surface (its floor, terrain, ramps and wall tops),
   so a click lands on what's under the pointer. `floorAt` finds the nearest floor of any layer shown, for the Pointer
   to switch floors by clicking one. */
import * as THREE from 'three';
import { View3D } from '../game/view3d/view3d';
import { LOW_H, WALL_H, layerBase } from '../game/view3d/world3d';
import { Renderer, type DrawInput } from '../game/render';
import { LOW_WALL, charAt, isSolidChar, type ParsedMap } from '../../shared/map';
import { isOpenAir, isPlaneLayer, layerView } from '../../shared/mapLayers';
import { hasRamps, rampHeightAt } from '../../shared/ramps';
import { heightAt, terrainOf, type Terrain } from '../../shared/terrain';

export interface Cam3 { x: number; y: number; yaw: number; pitch: number; zoom: number }
/* the overlay picture: its canvas covers tiles x0..x1, y0..y1; the grid's picture (same box and size) when the grid is
   on, `gridVer` bumped when it's drawn again */
export interface Over3 { can: HTMLCanvasElement; x0: number; y0: number; x1: number; y1: number; grid?: HTMLCanvasElement | null; gridVer?: number }

const HOVER_LIFT = 0.012;
const STEP = 0.06;

export class Edit3DView {
  static create(canvas: HTMLCanvasElement, onLost: () => void): Edit3DView | null {
    const r = new Renderer(document.createElement('canvas'));
    r.dpr = Math.min(2, window.devicePixelRatio || 1);
    const v = View3D.create(canvas, r, onLost);
    return v ? new Edit3DView(v, r, canvas) : null;
  }

  private map: ParsedMap | null = null;
  private terr: Terrain | null = null;
  private tex: THREE.CanvasTexture | null = null;
  private texCan: HTMLCanvasElement | null = null;
  private texW = 0;
  private texH = 0;
  private over: THREE.Mesh;
  private thru: THREE.Mesh;
  /* the grid: on the floor, depth-tested, never through walls */
  private grid: THREE.Mesh;
  private gridTex: THREE.CanvasTexture | null = null;
  private gridVer = -1;
  private overKey = '';
  private feats: { s: number; u: number }[] = [];
  /* the layer edited and whether other floors show, as of the last frame */
  layer = 0;
  private others: 'fade' | 'hide' = 'fade';

  private constructor(private v: View3D, private r: Renderer, private canvas: HTMLCanvasElement) {
    const mk = (thru: boolean, order = thru ? 9 : 8) => {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: !thru, opacity: thru ? 0.38 : 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      mesh.visible = false;
      v.scene3d.add(mesh);
      return mesh;
    };
    this.over = mk(false);
    this.thru = mk(true);
    this.grid = mk(false, 7);
  }

  /* a new map (made again only when the map changes, a few times a second at most: edit3d.tsx) */
  setMap(m: ParsedMap) {
    this.map = m;
    this.terr = terrainOf(m.def);
    this.r.setMap(m);
    this.feats = m.features.map(() => ({ s: 1, u: 0 }));
    this.overKey = '';
  }

  /* One frame: the map from the editor's camera, the overlay on the edited layer's floor. */
  frame(cam: Cam3, layer: number, others: 'fade' | 'hide', over: Over3 | null, lookY: number) {
    const m = this.map;
    if (!m) return;
    this.layer = m.layers?.[layer] ? layer : 0;
    this.others = others;
    if (over) this.setOverlay(m, over);
    const d: DrawInput = {
      balls: [], renderTick: 0, you: -1, players: new Map(), feats: this.feats, carriers: new Map(), camera: { x: cam.x, y: cam.y },
      showNames: false, showFlairs: false, showLevels: false, reduceEffects: true, now: performance.now(), viewLayer: this.layer,
    };
    this.v.frame(d, 0, {
      mode: 'manual', map: m, heading: 0, yaw: cam.yaw, pitch: cam.pitch, camZoom: cam.zoom, chaseDist: 8, chaseUp: 4, lookYaw: 0, lookPitch: 0,
      spectating: true, zoom: 1, overview: false, quality: 'high', fast: false, edit: { others, lookY },
    });
  }

  private setOverlay(m: ParsedMap, o: Over3) {
    /* (a new size needs a new texture: three keeps a texture's storage fixed) */
    if (this.texCan !== o.can || !this.tex || this.texW !== o.can.width || this.texH !== o.can.height) {
      this.tex?.dispose();
      this.texCan = o.can;
      this.texW = o.can.width;
      this.texH = o.can.height;
      this.tex = new THREE.CanvasTexture(o.can);
      this.tex.colorSpace = THREE.SRGBColorSpace;
      this.tex.anisotropy = 8;
      for (const mesh of [this.over, this.thru]) {
        (mesh.material as THREE.MeshBasicMaterial).map = this.tex;
        (mesh.material as THREE.MeshBasicMaterial).needsUpdate = true;
      }
    }
    this.tex.needsUpdate = true;
    /* the grid's picture: sent to the GPU only when it was drawn again (a new box) */
    if (o.grid) {
      if (!this.gridTex || this.gridTex.image !== o.grid || this.gridTex.image.width !== this.gridW || this.gridTex.image.height !== this.gridH) {
        this.gridTex?.dispose();
        this.gridTex = new THREE.CanvasTexture(o.grid);
        this.gridTex.colorSpace = THREE.SRGBColorSpace;
        this.gridTex.anisotropy = 8;
        this.gridW = o.grid.width;
        this.gridH = o.grid.height;
        (this.grid.material as THREE.MeshBasicMaterial).map = this.gridTex;
        (this.grid.material as THREE.MeshBasicMaterial).needsUpdate = true;
        this.gridVer = -1;
      }
      if (o.gridVer !== this.gridVer) {
        this.gridVer = o.gridVer ?? 0;
        this.gridTex.needsUpdate = true;
      }
    }
    /* the sheet's shape: made again when its box, the layer or the map changes */
    const key = `${o.x0},${o.y0},${o.x1},${o.y1},${this.layer}`;
    if (key !== this.overKey) {
      this.overKey = key;
      const g = this.sheet(m, o);
      this.over.geometry.dispose();
      this.thru.geometry.dispose();
      this.grid.geometry.dispose();
      this.over.geometry = g;
      this.thru.geometry = g.clone();
      this.grid.geometry = g.clone();
    }
    this.over.visible = this.thru.visible = true;
    this.grid.visible = !!o.grid;
  }
  private gridW = 0;
  private gridH = 0;

  /* a grid over the box, following the floor's heights (one quad when it's flat) */
  private sheet(m: ParsedMap, o: Over3) {
    const view = layerView(m, this.layer);
    const bumpy = (!!this.terr && this.layer === 0) || hasRamps(m);
    const w = o.x1 - o.x0, h = o.y1 - o.y0;
    const k = bumpy ? Math.max(1, Math.min(4, Math.floor(160 / Math.max(w, h)))) : 0;
    const g = new THREE.PlaneGeometry(w, h, bumpy ? w * k : 1, bumpy ? h * k : 1);
    g.rotateX(-Math.PI / 2);
    g.translate(o.x0 + w / 2, 0, o.y0 + h / 2);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, this.floorH(m, view, p.getX(i), p.getZ(i)) + HOVER_LIFT);
    p.needsUpdate = true;
    return g;
  }

  /* the edited layer's floor height at a point (its base, terrain, ramps), no walls */
  private floorH(m: ParsedMap, view: ParsedMap, x: number, y: number) {
    const cx = Math.min(m.w - 0.001, Math.max(0, x)), cy = Math.min(m.h - 0.001, Math.max(0, y));
    return layerBase(m, this.layer) + (this.layer === 0 && this.terr ? heightAt(this.terr, cx, cy) : 0) + rampHeightAt(view, cx, cy);
  }

  /* the surface a ray meets on layer l at a point: floor, ramp, terrain, wall or low wall tops. Where nothing is drawn
     (void, a stacked floor's open air): NaN when `holes`, else the floor's height (painting there lays floor). */
  private surface(m: ParsedMap, l: number, x: number, y: number, holes: boolean) {
    if (x < 0 || y < 0 || x >= m.w || y >= m.h) return NaN;
    const view = layerView(m, l), fx = Math.floor(x), fy = Math.floor(y), c = charAt(view, fx, fy);
    const air = c === ' ' || (l > 0 && !isPlaneLayer(m, l) && isOpenAir(view, fx, fy));
    if (air && holes) return NaN;
    const top = air ? 0 : isSolidChar(c) ? WALL_H : c === LOW_WALL ? LOW_H : 0;
    return layerBase(m, l) + (l === 0 && this.terr ? heightAt(this.terr, x, y) : 0) + rampHeightAt(view, x, y) + top;
  }

  /* the ray under a point on screen, in map coordinates (x, y across, z up) */
  private ray(clientX: number, clientY: number) {
    const cam = this.v.camera3d;
    const r = this.glRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, cam);
    const o = rc.ray.origin, d = rc.ray.direction;
    return { ox: o.x, oy: o.z, oz: o.y, dx: d.x, dy: d.z, dz: d.y };
  }
  private rect: DOMRect | null = null;
  private rectAt = 0;
  private glRect() {
    const now = performance.now();
    if (!this.rect || now - this.rectAt > 250) {
      this.rect = this.canvas.getBoundingClientRect();
      this.rectAt = now;
    }
    return this.rect;
  }

  /* where a ray first meets layer l's surface: its distance along the ray, or Infinity */
  private hitLayer(m: ParsedMap, l: number, R: ReturnType<Edit3DView['ray']>, holes: boolean) {
    const base = layerBase(m, l), lo = base - 0.05, hi = base + WALL_H + 0.6 + (l === 0 && this.terr ? this.terr.top : 0);
    /* the stretch of the ray between those heights, cut to the map */
    let t0 = 0, t1 = 4000;
    if (Math.abs(R.dz) < 1e-6) {
      if (R.oz < lo || R.oz > hi) return Infinity;
    } else {
      const a = (hi - R.oz) / R.dz, b = (lo - R.oz) / R.dz;
      t0 = Math.max(0, Math.min(a, b));
      t1 = Math.max(a, b);
    }
    for (const [o, d, max] of [[R.ox, R.dx, m.w], [R.oy, R.dy, m.h]] as const) {
      if (Math.abs(d) < 1e-9) {
        if (o < 0 || o > max) return Infinity;
        continue;
      }
      const a = (0 - o) / d, b = (max - o) / d;
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
    }
    if (t1 <= t0) return Infinity;
    const step = STEP / Math.max(0.2, Math.hypot(R.dx, R.dy));
    const at = (t: number) => {
      const s = this.surface(m, l, R.ox + R.dx * t, R.oy + R.dy * t, holes);
      return Number.isNaN(s) ? 1 : R.oz + R.dz * t - s;
    };
    let prev = t0;
    for (let t = t0; t <= t1 + step; t += step) {
      const tt = Math.min(t, t1);
      if (at(tt) <= 0) {
        /* found: home in on the edge */
        let a = prev, b = tt;
        for (let i = 0; i < 10; i++) {
          const mid = (a + b) / 2;
          if (at(mid) <= 0) b = mid;
          else a = mid;
        }
        return b;
      }
      prev = tt;
      if (tt >= t1) break;
    }
    return Infinity;
  }

  /* The point on the edited layer under the pointer (its floor, a ramp, terrain or a wall top). Off the map: where the
     ray meets the layer's base height, or far off toward the horizon. */
  pick(clientX: number, clientY: number): [number, number] {
    const m = this.map;
    const R = this.ray(clientX, clientY);
    if (!m) return [-1e4, -1e4];
    const t = this.hitLayer(m, this.layer, R, false);
    if (Number.isFinite(t)) return [R.ox + R.dx * t, R.oy + R.dy * t];
    const base = layerBase(m, this.layer);
    if (R.dz < -1e-4) {
      const tb = (base - R.oz) / R.dz;
      if (tb > 0) return [R.ox + R.dx * tb, R.oy + R.dy * tb];
    }
    const k = 1e4 / Math.max(1e-6, Math.hypot(R.dx, R.dy));
    return [R.ox + R.dx * k, R.oy + R.dy * k];
  }

  /* where the pointer meets the flat height of the edited layer's floor (panning and zooming hold that point still);
     null above the horizon */
  groundAt(clientX: number, clientY: number): [number, number] | null {
    const m = this.map;
    if (!m) return null;
    const R = this.ray(clientX, clientY);
    if (R.dz > -0.02) return null;
    const t = (layerBase(m, this.layer) - R.oz) / R.dz;
    return t > 0 ? [R.ox + R.dx * t, R.oy + R.dy * t] : null;
  }

  /* The nearest floor under the pointer among the layers shown (the edited one included): its layer, or null where
     the pointer meets no floor. */
  floorAt(clientX: number, clientY: number): number | null {
    const m = this.map;
    if (!m || !m.layers || m.layers.length < 2) return null;
    const R = this.ray(clientX, clientY);
    const planeV = isPlaneLayer(m, this.layer);
    let best = Infinity, out: number | null = null;
    for (let l = 0; l < m.layers.length; l++) {
      if (l !== this.layer && (planeV || isPlaneLayer(m, l) || this.others === 'hide')) continue;
      const t = this.hitLayer(m, l, R, true);
      if (t < best - 1e-3) {
        best = t;
        out = l;
      }
    }
    return out;
  }

  /* the height a layer's floor sits at (the camera looks at it) */
  baseOf(l: number) {
    return this.map ? layerBase(this.map, this.map.layers?.[l] ? l : 0) : 0;
  }

  /* a point on a layer's floor (the edited one unless said) as CSS px from the canvas's top left (null: behind the
     camera) */
  screenOf(x: number, y: number, l = this.layer): { x: number; y: number } | null {
    const m = this.map;
    if (!m) return null;
    const was = this.layer;
    this.layer = m.layers?.[l] ? l : 0;
    const h = this.floorH(m, layerView(m, this.layer), x, y);
    this.layer = was;
    const cam = this.v.camera3d;
    const v = new THREE.Vector3(x, h, y).applyMatrix4(cam.matrixWorldInverse);
    if (v.z > -0.05) return null;
    v.applyMatrix4(cam.projectionMatrix);
    const r = this.glRect();
    return { x: (v.x * 0.5 + 0.5) * r.width, y: (-v.y * 0.5 + 0.5) * r.height };
  }

  /* how much of the edited layer's floor the camera sees, in tiles, cut to the map (for the overlay's box) */
  seenBox(): { x0: number; y0: number; x1: number; y1: number } | null {
    const m = this.map;
    if (!m) return null;
    const r = this.glRect();
    const base = layerBase(m, this.layer);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [fx, fy] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5], [0.5, 0], [0, 0.5], [1, 0.5], [0.5, 1]]) {
      const R = this.ray(r.left + fx * r.width, r.top + fy * r.height);
      let px: number, py: number;
      if (R.dz < -1e-4) {
        const t = (base - R.oz) / R.dz;
        px = R.ox + R.dx * t;
        py = R.oy + R.dy * t;
      } else {
        const k = 1e4 / Math.max(1e-6, Math.hypot(R.dx, R.dy));
        px = R.ox + R.dx * k;
        py = R.oy + R.dy * k;
      }
      x0 = Math.min(x0, px);
      y0 = Math.min(y0, py);
      x1 = Math.max(x1, px);
      y1 = Math.max(y1, py);
    }
    /* (a wall top or slope near the edge shows a little beyond the floor's box) */
    const pad = 2 + (this.terr ? this.terr.top : 0) + WALL_H;
    return { x0: Math.max(0, Math.floor(x0 - pad)), y0: Math.max(0, Math.floor(y0 - pad)), x1: Math.min(m.w, Math.ceil(x1 + pad)), y1: Math.min(m.h, Math.ceil(y1 + pad)) };
  }

  stats() {
    return this.v.stats();
  }

  dispose() {
    for (const mesh of [this.over, this.thru, this.grid]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.tex?.dispose();
    this.gridTex?.dispose();
    this.v.dispose();
  }
}
