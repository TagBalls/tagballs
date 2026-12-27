/* The map editor's 3D view: View › 3D view or Shift+T shows the map in the game's
   3D renderer with an orbit camera, and every tool keeps working on it. Nothing here imports three.js: the 3D part
   (edit3dView.ts) loads with a dynamic import the first time 3D is turned on.

   One code path for the tools: Editor.tsx's `worldOf` / `cellOf` ask `Edit3D.world` for the point under the pointer
   (a ray walked over the edited layer's floor, terrain, ramps and wall tops) and the tools get the same tile
   coordinates they get in 2D. Editor.tsx's draw() draws its overlays as in 2D, into a canvas in tiles
   (`overlayFor`) that the 3D view lays on the edited layer's floor.

   The camera: right drag or Alt drag turns and tilts, the wheel zooms, a middle drag or Space drag pans. A right or
   Alt click without a drag reaches the editor as before (Paint's right-click erase, the tile menu, the eyedropper).
   The Pointer picks floors too: a click on another floor (what you see under the pointer) makes it the one you edit.
   The map is rebuilt in 3D only when it changes, at most a few times a second (slower on maps that take longer). */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import { parseMap, type MapDef, type ParsedMap } from '../../shared/map';
import type { Cam3, Edit3DView, Over3 } from './edit3dView';
import {
  AXIS_DIR, AXIS_LEN, AXIS_ORIGIN, FACES, FACE_ORDER, KEY_STEPS, NORTH, SNAP_MS, TILT_MAX, TILT_START, anglesFor, clampTilt, cubeMatrix, dragAngles, easeAngles,
  nearestFace, pickKey, pickKind, pickOf, project, stepAngles, wrapAngle, type Angles, type Axis, type Face, type Step, type V3,
} from './edit3dGizmo';
import type { Lang } from '../../i18n/langs';
import { useLang } from '../lib/i18n';
import './edit3d.css';

interface Edit3DHost {
  canvas: () => HTMLCanvasElement | null;
  wrap: () => HTMLElement | null;
  redraw: () => void;
  tool: () => string;
  switchLayer: (l: number) => void;
  layerName: (l: number) => string;
  /* the editor's hover cleared (the pointer is over another floor, or a camera drag) */
  hoverOff: () => void;
  say: (text: string, err?: boolean) => void;
  /* the 2D view (CSS px per tile and the map's origin in the canvas), to start the 3D camera where 2D was */
  view2d: () => { s: number; x: number; y: number };
}

/* overlay texture: at most this many pixels a side, and per tile */
const OVER_MAX = 2048, OVER_PX = 32;
/* the last view of each map this session (by its id, or its name while it is a new draft): 3D on again starts there */
const VIEWS = new Map<string, Cam3>();

export class Edit3D {
  /* 3D wanted (it shows once loaded) */
  on = false;
  loading = false;
  failed = false;
  view: Edit3DView | null = null;
  cam: Cam3 = { x: 0, y: 0, yaw: NORTH, pitch: TILT_START, zoom: 1 };
  /* bumped on every change the controls show (the camera, on and off) */
  ver = 0;
  private subs = new Set<() => void>();
  private canon: MapDef | null = null;
  private dirty = false;
  private timer = 0;
  private buildMs = 30;
  private buildAt = 0;
  private mapW = 1;
  private mapH = 1;
  layer = 0;
  private others: 'fade' | 'hide' = 'fade';
  private camVer = 0;
  private mapVer = 0;
  private pickKey = '';
  private pickVal: [number, number] = [0, 0];
  private over: Over3 | null = null;
  private overCan = document.createElement('canvas');
  private gridCan = document.createElement('canvas');
  private gridKey = '';
  private gridVer = 0;
  /* the height the camera looks at, and when it was last drawn */
  private lookY = NaN;
  private lookAt = 0;
  private drag: { mode: 'orbit' | 'pan'; id: number; sx: number; sy: number; lx: number; ly: number; moved: boolean; button: number; alt: boolean; shift: boolean; ground: [number, number] | null } | null = null;
  private replaying = false;
  private tip: HTMLDivElement | null = null;
  private bound: HTMLCanvasElement | null = null;
  /* the view cube's eased turn to a view: its animation frame while it runs (none otherwise), and where it ends */
  private ease = 0;
  private easeGoal: Angles | null = null;

  constructor(private host: Edit3DHost) {}
  setHost(h: Edit3DHost) {
    this.host = h;
  }

  /* 3D drawn now (three.js loaded, WebGL up) */
  get active() {
    return this.on && !!this.view;
  }

  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => this.subs.delete(f);
  };
  private changed() {
    this.ver++;
    for (const f of this.subs) f();
  }

  toggle() {
    this.setOn(!this.on);
  }
  setOn(on: boolean) {
    if (on === this.on) return;
    if (on && this.failed) return this.host.say('3D isn’t available here.', true);
    this.on = on;
    if (on) {
      this.startCam();
      if (!this.view) void this.load();
      else this.bind();
    } else {
      this.stopEase();
      this.unbind();
      this.view?.dispose();
      this.view = null;
      this.mapVer++;
      this.lookY = NaN;
    }
    this.changed();
    this.host.redraw();
  }

  /* the camera over the middle of what 2D showed, as much of the map in view */
  private startCam() {
    const saved = VIEWS.get(this.mapKey());
    if (saved) {
      this.cam = { ...saved };
      this.panTo(saved.x, saved.y);
      this.cam.zoom = this.clampZoom(saved.zoom);
      this.camVer++;
      return;
    }
    const el = this.host.wrap(), v = this.host.view2d();
    const W = el?.clientWidth || 800, H = el?.clientHeight || 600;
    const cx = (W / 2 - v.x) / v.s, cy = (H / 2 - v.y) / v.s;
    this.cam.x = Math.max(0, Math.min(this.mapW, cx));
    this.cam.y = Math.max(0, Math.min(this.mapH, cy));
    this.cam.zoom = this.clampZoom(Math.max(W / v.s / 32, H / v.s / 20));
    this.camVer++;
  }
  private fitZoom() {
    return Math.max(this.mapW / 30, this.mapH / 19);
  }
  private clampZoom(z: number) {
    return Math.max(0.12, Math.min(Math.max(2.5, this.fitZoom() * 1.6), z));
  }

  private async load() {
    if (this.loading) return;
    let ok = false;
    try {
      const c = document.createElement('canvas');
      ok = !!(c.getContext('webgl2') ?? c.getContext('webgl'));
    } catch {
      ok = false;
    }
    if (!ok) return this.fail('3D isn’t available here. Showing 2D.');
    this.loading = true;
    this.changed();
    try {
      const mod = await import('./edit3dView');
      this.loading = false;
      const canvas = this.host.canvas();
      if (!this.on || !canvas) return this.changed();
      const v = mod.Edit3DView.create(canvas, () => this.fail('3D stopped. Showing 2D.'));
      if (!v) return this.fail('3D isn’t available here. Showing 2D.');
      this.view = v;
      this.dirty = true;
      this.rebuild();
      this.bind();
      this.changed();
    } catch {
      this.loading = false;
      this.fail('3D didn’t load. Showing 2D.');
    }
  }
  private fail(text: string) {
    this.failed = true;
    this.loading = false;
    this.setOn(false);
    this.changed();
    this.host.say(text, true);
  }

  /* Each editor render: the map, the layer edited and whether other floors show. A changed map is built again in 3D
     after a pause that grows with how long the last build took. */
  sync(canon: MapDef, layer: number, otherFloors: boolean) {
    const others = otherFloors ? 'fade' : 'hide';
    if (layer !== this.layer || others !== this.others) {
      this.layer = layer;
      this.others = others;
      this.pickKey = '';
      if (this.view) this.view.layer = layer;
      if (this.active) this.host.redraw();
    }
    if (canon === this.canon) return;
    this.canon = canon;
    this.mapH = canon.tiles.length;
    this.mapW = canon.tiles.reduce((a, r) => Math.max(a, r.length), 0);
    this.dirty = true;
    if (this.view && !this.timer) this.timer = window.setTimeout(() => this.rebuild(), Math.min(700, Math.max(40, this.buildMs * 3)));
  }
  private rebuild() {
    clearTimeout(this.timer);
    this.timer = 0;
    const c = this.canon;
    if (!this.view || !this.dirty || !c) return;
    this.dirty = false;
    let m: ParsedMap;
    try {
      /* (shapes hidden in Draw wall's list are left out, as in 2D) */
      m = parseMap(c.drawn?.some((d) => d.hide) ? { ...c, drawn: c.drawn.filter((d) => !d.hide) } : c);
    } catch {
      return;
    }
    this.buildAt = performance.now();
    this.view.setMap(m);
    this.mapVer++;
    this.host.redraw();
  }

  /* ---------- the tools' seam ---------- */
  /* The point (in tiles) on the edited layer under the pointer; null while 2D. */
  world(e: { clientX: number; clientY: number }): [number, number] | null {
    if (!this.active) return null;
    const k = `${e.clientX},${e.clientY},${this.camVer},${this.mapVer},${this.layer}`;
    if (k !== this.pickKey) {
      this.pickKey = k;
      this.pickVal = this.view!.pick(e.clientX, e.clientY);
    }
    return this.pickVal;
  }
  /* a point on a floor (the edited one unless said) on screen, CSS px from the canvas's top left (the hover label;
     tests) */
  screenOf(x: number, y: number, layer?: number) {
    return this.active ? this.view!.screenOf(x, y, layer) : null;
  }

  /* The canvas Editor.tsx draws its overlays into while 3D shows: tiles x0..x1, y0..y1 of the map in view, `s` × `dpr`
     pixels a tile, the map's origin at (x, y) like the 2D view. */
  overlayFor(m: { w: number; h: number }, grid = false) {
    const b = this.view?.seenBox() ?? { x0: 0, y0: 0, x1: m.w, y1: m.h };
    /* (snapped to 4 tiles, so small camera moves keep the same canvas) */
    const x0 = Math.max(0, Math.floor(b.x0 / 4) * 4), y0 = Math.max(0, Math.floor(b.y0 / 4) * 4);
    const x1 = Math.min(m.w, Math.max(x0 + 1, Math.ceil(b.x1 / 4) * 4)), y1 = Math.min(m.h, Math.max(y0 + 1, Math.ceil(b.y1 / 4) * 4));
    const P = Math.max(4, Math.min(OVER_PX, Math.floor(OVER_MAX / Math.max(x1 - x0, y1 - y0))));
    const c = this.overCan;
    if (c.width !== (x1 - x0) * P || c.height !== (y1 - y0) * P) {
      c.width = (x1 - x0) * P;
      c.height = (y1 - y0) * P;
    }
    let gc: HTMLCanvasElement | null = null;
    if (grid) {
      gc = this.gridCan;
      const key = `${x0},${y0},${x1},${y1},${P}`;
      if (key !== this.gridKey) {
        this.gridKey = key;
        this.gridVer++;
        gc.width = c.width;
        gc.height = c.height;
        const g = gc.getContext('2d')!;
        g.clearRect(0, 0, gc.width, gc.height);
        /* (as 2D draws it: a faint line a CSS pixel wide at 16 px a tile, on each tile edge) */
        g.strokeStyle = 'rgba(255,255,255,0.075)';
        g.lineWidth = P / 16;
        g.beginPath();
        for (let x = 0; x <= x1 - x0; x++) { g.moveTo(x * P, 0); g.lineTo(x * P, gc.height); }
        for (let y = 0; y <= y1 - y0; y++) { g.moveTo(0, y * P); g.lineTo(gc.width, y * P); }
        g.stroke();
      }
    }
    this.over = { can: c, x0, y0, x1, y1, grid: gc, gridVer: this.gridVer };
    /* (lines a CSS pixel wide in 2D come out about a sixteenth of a tile) */
    const dpr = Math.max(1, P / 16), s = P / dpr;
    return { can: c, dpr, s, x: -x0 * s, y: -y0 * s, W: (x1 - x0) * s, H: (y1 - y0) * s };
  }
  /* The overlays are drawn: the 3D frame (only ever drawn from the editor's draw, so one picture per change). */
  overlayDone() {
    const v = this.view;
    if (!v || !this.on) return;
    /* the camera's height eases to the edited floor's (a switch of floors doesn't jump the view) */
    const want = v.baseOf(this.layer), now = performance.now();
    if (Number.isNaN(this.lookY) || this.buildAt) this.lookY = want;
    else if (this.lookY !== want) {
      const k = 1 - Math.exp(-Math.min(0.1, (now - this.lookAt) / 1000) * 10);
      this.lookY = Math.abs(want - this.lookY) < 0.01 ? want : this.lookY + (want - this.lookY) * k;
      this.camVer++;
      this.pickKey = '';
      this.host.redraw();
    }
    this.lookAt = now;
    v.frame(this.cam, this.layer, this.others, this.over, this.lookY);
    if (this.buildAt) {
      this.buildMs = performance.now() - this.buildAt;
      this.buildAt = 0;
    }
    /* the camera moved past the overlay's box: once more with the new box */
    const b = v.seenBox(), o = this.over;
    if (b && o && (b.x0 < o.x0 || b.y0 < o.y0 || b.x1 > o.x1 || b.y1 > o.y1)) this.host.redraw();
  }

  /* ---------- the camera ---------- */
  private mapKey() {
    const c = this.canon;
    return c ? (c.id && c.id !== 'new' ? `id:${c.id}` : `draft:${c.name ?? ''}`) : '';
  }
  private moved() {
    if (this.canon) VIEWS.set(this.mapKey(), { ...this.cam });
    this.camVer++;
    this.pickKey = '';
    this.changed();
    this.host.redraw();
  }
  turn(dYaw: number, dPitch: number) {
    this.setAngles({ yaw: this.cam.yaw + dYaw, pitch: this.cam.pitch + dPitch });
  }
  /* the camera to these angles (turn wrapped, tilt held to its limits); any eased turn stops */
  setAngles(a: Angles) {
    this.stopEase();
    this.cam.yaw = wrapAngle(a.yaw);
    this.cam.pitch = clampTilt(a.pitch);
    this.moved();
  }
  /* an eased turn to these angles (the view cube's picks and steps): one camera move a display frame for SNAP_MS, then
     exactly there; no animation frames before or after it. Reduced motion: straight there. */
  easeTo(b: Angles) {
    this.stopEase();
    if (!this.active || matchMedia('(prefers-reduced-motion: reduce)').matches) return this.setAngles(b);
    const a = { yaw: this.cam.yaw, pitch: this.cam.pitch }, t0 = performance.now();
    this.easeGoal = b;
    const step = () => {
      const k = (performance.now() - t0) / SNAP_MS, c = easeAngles(a, b, k);
      this.cam.yaw = c.yaw;
      this.cam.pitch = c.pitch;
      this.ease = k < 1 ? requestAnimationFrame(step) : 0;
      if (!this.ease) this.easeGoal = null;
      this.moved();
    };
    this.ease = requestAnimationFrame(step);
  }
  /* where the camera is headed: the eased turn's end while one runs (steps clicked fast add up from there) */
  goal(): Angles {
    return this.easeGoal ?? { yaw: this.cam.yaw, pitch: this.cam.pitch };
  }
  private stopEase() {
    if (this.ease) cancelAnimationFrame(this.ease);
    this.ease = 0;
    this.easeGoal = null;
  }
  zoomBy(k: number, at?: [number, number] | null) {
    const z = this.clampZoom(this.cam.zoom * k), f = z / this.cam.zoom;
    this.cam.zoom = z;
    /* (the point under the pointer stays put) */
    if (at) this.panTo(at[0] + (this.cam.x - at[0]) * f, at[1] + (this.cam.y - at[1]) * f);
    this.moved();
  }
  private panTo(x: number, y: number) {
    this.cam.x = Math.max(0, Math.min(this.mapW, x));
    this.cam.y = Math.max(0, Math.min(this.mapH, y));
  }
  reset() {
    this.stopEase();
    this.cam = { x: this.mapW / 2, y: this.mapH / 2, yaw: NORTH, pitch: TILT_START, zoom: this.clampZoom(this.fitZoom()) };
    this.moved();
  }
  topDown() {
    this.stopEase();
    this.cam.pitch = TILT_MAX;
    this.cam.yaw = NORTH;
    this.moved();
  }
  
  /* ---------- the pointer, before the editor sees it ---------- */
  private bind() {
    const c = this.host.canvas();
    if (!c || this.bound === c) return;
    this.unbind();
    this.bound = c;
    c.addEventListener('pointerdown', this.onDown);
    c.addEventListener('pointermove', this.onMove);
    c.addEventListener('pointerup', this.onUp);
    c.addEventListener('pointercancel', this.onUp);
    c.addEventListener('pointerleave', this.hideTip);
    c.addEventListener('wheel', this.onWheel, { passive: false });
  }
  private unbind() {
    const c = this.bound;
    this.hideTip();
    this.drag = null;
    if (!c) return;
    c.removeEventListener('pointerdown', this.onDown);
    c.removeEventListener('pointermove', this.onMove);
    c.removeEventListener('pointerup', this.onUp);
    c.removeEventListener('pointercancel', this.onUp);
    c.removeEventListener('pointerleave', this.hideTip);
    c.removeEventListener('wheel', this.onWheel);
    this.bound = null;
  }
  private onDown = (e: PointerEvent) => {
    if (this.replaying || !this.active) return;
    const panning = !!this.host.wrap()?.classList.contains('panning');
    const orbit = e.button === 2 || (e.button === 0 && e.altKey);
    const pan = e.button === 1 || (e.button === 0 && panning);
    if (orbit || pan) {
      e.stopPropagation();
      e.preventDefault();
      try { (e.target as HTMLElement).setPointerCapture(e.pointerId); } catch { /* capture is a nicety */ }
      this.drag = { mode: orbit ? 'orbit' : 'pan', id: e.pointerId, sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, button: e.button, alt: e.altKey, shift: e.shiftKey, ground: pan ? this.view!.groundAt(e.clientX, e.clientY) : null };
      this.hideTip();
      return;
    }
    /* the Pointer on another floor: that floor becomes the one edited, and the click picks there as usual */
    if (e.button === 0 && this.host.tool() === 'pointer') {
      const fl = this.view!.floorAt(e.clientX, e.clientY);
      if (fl !== null && fl !== this.layer) {
        this.host.switchLayer(fl);
        this.layer = fl;
        this.view!.layer = fl;
        this.pickKey = '';
        this.hideTip();
      }
    }
  };
  private onMove = (e: PointerEvent) => {
    if (this.replaying || !this.active) return;
    const d = this.drag;
    if (d && d.id === e.pointerId) {
      e.stopPropagation();
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
      if (!d.moved) this.host.hoverOff();
      d.moved = true;
      const dx = e.clientX - d.lx, dy = e.clientY - d.ly;
      d.lx = e.clientX;
      d.ly = e.clientY;
      if (d.mode === 'orbit') return this.turn(-dx * 0.006, dy * 0.005);
      /* panning: the floor point grabbed stays under the pointer */
      const g = this.view!.groundAt(e.clientX, e.clientY);
      if (d.ground && g) {
        this.panTo(this.cam.x + d.ground[0] - g[0], this.cam.y + d.ground[1] - g[1]);
        this.moved();
      }
      return;
    }
    if (e.buttons) return this.hideTip();
    /* hover with the Pointer over another floor: say so, and the editor's own hover steps aside */
    const fl = this.host.tool() === 'pointer' ? this.view!.floorAt(e.clientX, e.clientY) : null;
    if (fl !== null && fl !== this.layer) {
      e.stopPropagation();
      this.host.hoverOff();
      this.showTip(e, `${this.host.layerName(fl)}: click to edit it`);
    } else this.hideTip();
  };
  private onUp = (e: PointerEvent) => {
    if (this.replaying || !this.active) return;
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    e.stopPropagation();
    this.drag = null;
    try { (e.target as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* already let go */ }
    /* a right or Alt click without a drag: the editor's own (Paint's right-click erase, the tile menu, the eyedropper) */
    if (!d.moved && d.mode === 'orbit' && e.type === 'pointerup') this.replay(e, d);
  };
  private replay(e: PointerEvent, d: NonNullable<Edit3D['drag']>) {
    const t = e.target as HTMLElement;
    const init: PointerEventInit = { bubbles: true, cancelable: true, composed: true, clientX: d.sx, clientY: d.sy, button: d.button, altKey: d.alt, shiftKey: d.shift, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: true };
    this.replaying = true;
    try {
      t.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: d.button === 2 ? 2 : 1 }));
      t.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }));
    } finally {
      this.replaying = false;
    }
  }
  private onWheel = (e: WheelEvent) => {
    if (!this.active) return;
    e.stopPropagation();
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    this.zoomBy(Math.exp(dy * (e.ctrlKey ? 0.01 : 0.0015)), this.view!.groundAt(e.clientX, e.clientY));
  };
  private showTip(e: PointerEvent, text: string) {
    const wrap = this.host.wrap();
    if (!wrap) return;
    if (!this.tip) {
      this.tip = document.createElement('div');
      this.tip.className = 'tbe-hovertip e3-floortip';
    }
    if (this.tip.parentElement !== wrap) wrap.appendChild(this.tip);
    const r = wrap.getBoundingClientRect();
    this.tip.textContent = text;
    this.tip.hidden = false;
    this.tip.style.left = `${Math.min(r.width - this.tip.offsetWidth - 6, e.clientX - r.left + 14)}px`;
    this.tip.style.top = `${Math.max(6, e.clientY - r.top - this.tip.offsetHeight / 2)}px`;
  }
  private hideTip = () => {
    if (this.tip) this.tip.hidden = true;
  };

  dispose() {
    clearTimeout(this.timer);
    this.stopEase();
    this.unbind();
    this.tip?.remove();
    this.view?.dispose();
    this.view = null;
  }
}

/* re-render on the 3D view's changes (on and off, loading, the camera) */
function useEdit3D(ctl: Edit3D) {
  return useSyncExternalStore(ctl.subscribe, () => ctl.ver);
}
/* re-render only when 3D turns on or off: 0 off, 1 loading, 2 showing (the editor itself; the camera moves don't) */
export function useEdit3DOn(ctl: Edit3D) {
  return useSyncExternalStore(ctl.subscribe, () => (ctl.active ? 2 : ctl.on ? 1 : 0));
}

export function ViewSwitch({ ctl, float }: { ctl: Edit3D; float?: boolean }) {
  const on = useEdit3DOn(ctl) > 0;
  return (
    <div className={`e3-viewseg${float ? ' float' : ''}`} role="group" aria-label="View" data-testid="view-switch">
      <button type="button" className={on ? '' : 'on'} aria-pressed={!on} aria-label="2D view" title="2D view: the map from above" data-testid="view-2d" data-tip="2D view: the map from above" onClick={() => ctl.setOn(false)}>
        <I2D /><span>2D</span>
      </button>
      <button type="button" className={on ? 'on' : ''} aria-pressed={on} aria-label="3D view" title="3D view (Shift+T)" data-testid="view-3d-btn" data-tip="3D view (Shift+T)" onClick={() => ctl.setOn(true)}>
        <I3D size={14} /><span>3D</span>
      </button>
    </div>
  );
}
/* 2D: a flat square of tiles */
const I2D = () => (
  <svg className="ico" width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="4" y="4" width="16" height="16" rx="1.5" />
    <path d="M4 12h16M12 4v16" />
  </svg>
);

/* the View menu's icon: a box seen at an angle */
export const I3D = ({ size = 15 }: { size?: number }) => (
  <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" />
    <path d="M4 7.5 12 12l8-4.5M12 12v9" />
  </svg>
);

export function Edit3DBar({ ctl }: { ctl: Edit3D }) {
  useEdit3D(ctl);
  if (!ctl.on) return null;
  if (!ctl.view) return <div className="e3-bar" data-testid="e3-bar"><span className="e3-loading">Loading 3D…</span></div>;
  return (
    <div className="e3-bar e3-cubebar" data-testid="e3-bar" onPointerDown={(e) => e.stopPropagation()}>
      <ViewCube ctl={ctl} />
    </div>
  );
}

/* The view cube (edit3dGizmo.ts has its numbers): a cube that turns with the camera, drawn with CSS 3D transforms (no
   canvas, no second WebGL context), so it is drawn again only when the camera moves. Each face is 3 × 3 regions: click
   the middle to look straight at that face, a strip for the 45° view of that edge, a corner square for the isometric
   view of that corner; the region a click would pick lights up on every face it touches. Drag it to orbit like the
   map's own right drag. The arrows round it turn the map a quarter or tilt it up or down; Home goes back to the
   starting angle. X, Y and Z run from the corner at the map's origin (colour-blind safe colours, lettered); click an
   end to look from that end. Keys with it focused: arrows a quarter turn (Shift: 15°), Enter squares the view up to the
   nearest face, Home the start. Only the cube, its arrows and the axis ends take the pointer. */
const CUBE = 50, HALF = CUBE / 2;
/* a face's own 3D place: its label's right along u, its label's down along -v, out along n, half an edge from the middle */
const faceTransform = (f: Face) => {
  const { n, u, v } = FACES[f];
  return `matrix3d(${[...u, 0, -v[0], -v[1], -v[2], 0, ...n, 0, n[0] * HALF, n[1] * HALF, n[2] * HALF, 1].join(',')})`;
};
/* The cube's words in the six languages. Kept here, in the editor's own lazy code, not in the catalogue: the editor
   area has no translation chunks yet, and each chunk adds a line to the map every page's first script carries (five
   chunks: +0.2 KB brotli on the shared entry, which sits at its budget). Move them to src/i18n when the editor is
   translated. Labels fit a 50 px face in each (ViewCube sets a long one smaller; editor-viewcube-e2e measures). */
type CubeText = Record<'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'home' | 'turnLeft' | 'turnRight' | 'tiltUp' | 'tiltDown' | 'menu' | 'topDown' | 'reset' | 'aria', string>;
const CUBE_TEXT: Partial<Record<Lang, CubeText>> & { en: CubeText } = {
  en: { top: 'Top', bottom: 'Bottom', front: 'Front', back: 'Back', left: 'Left', right: 'Right', home: 'Home view', turnLeft: 'Turn left', turnRight: 'Turn right', tiltUp: 'Tilt up', tiltDown: 'Tilt down', menu: 'View options', topDown: 'Top-down editing', reset: 'Reset view', aria: 'View cube, tilted {n}°. Arrow keys turn the view, Enter squares it up, Home goes back to the start.' },
  es: { top: 'Arriba', bottom: 'Abajo', front: 'Frente', back: 'Atrás', left: 'Izquierda', right: 'Derecha', home: 'Vista inicial', turnLeft: 'Girar a la izquierda', turnRight: 'Girar a la derecha', tiltUp: 'Subir', tiltDown: 'Bajar', menu: 'Opciones de vista', topDown: 'Edición desde arriba', reset: 'Restablecer vista', aria: 'Cubo de vista, inclinado {n}°. Las flechas giran la vista, Intro la endereza, Inicio vuelve al principio.' },
  fr: { top: 'Dessus', bottom: 'Dessous', front: 'Avant', back: 'Arrière', left: 'Gauche', right: 'Droite', home: 'Vue de départ', turnLeft: 'Tourner à gauche', turnRight: 'Tourner à droite', tiltUp: 'Monter', tiltDown: 'Baisser', menu: 'Options de vue', topDown: 'Édition vue de dessus', reset: 'Réinitialiser la vue', aria: 'Cube de vue, incliné de {n}°. Les flèches tournent la vue, Entrée la redresse, Début revient au départ.' },
  pt: { top: 'Topo', bottom: 'Base', front: 'Frente', back: 'Trás', left: 'Esquerda', right: 'Direita', home: 'Vista inicial', turnLeft: 'Girar à esquerda', turnRight: 'Girar à direita', tiltUp: 'Subir', tiltDown: 'Baixar', menu: 'Opções de vista', topDown: 'Edição vista de cima', reset: 'Redefinir vista', aria: 'Cubo de vista, inclinado {n}°. As setas giram a vista, Enter a endireita, Home volta ao início.' },
  de: { top: 'Oben', bottom: 'Unten', front: 'Vorne', back: 'Hinten', left: 'Links', right: 'Rechts', home: 'Startansicht', turnLeft: 'Nach links drehen', turnRight: 'Nach rechts drehen', tiltUp: 'Heben', tiltDown: 'Senken', menu: 'Ansichtsoptionen', topDown: 'Von oben bearbeiten', reset: 'Ansicht zurücksetzen', aria: 'Ansichtswürfel, {n}° geneigt. Pfeiltasten drehen die Ansicht, Enter richtet sie gerade aus, Pos1 geht zum Anfang.' },
  ja: { top: '上面', bottom: '下面', front: '正面', back: '背面', left: '左側', right: '右側', home: '最初の向き', turnLeft: '左に回す', turnRight: '右に回す', tiltUp: '上げる', tiltDown: '下げる', menu: '表示の設定', topDown: '上から編集', reset: '表示をリセット', aria: 'ビューキューブ、傾き {n}°。矢印キーで回転、Enter で正面に合わせ、Home で最初の向きに戻ります。' },
};
const STEPS: readonly { s: Step; tip: 'turnLeft' | 'turnRight' | 'tiltUp' | 'tiltDown' }[] = [
  { s: 'left', tip: 'turnLeft' }, { s: 'right', tip: 'turnRight' }, { s: 'up', tip: 'tiltUp' }, { s: 'down', tip: 'tiltDown' },
];
const AXES: readonly Axis[] = ['x', 'y', 'z'];
const sameDir = (a: string, b: V3) => a === pickKey(b);
function ViewCube({ ctl }: { ctl: Edit3D }) {
  const lang = useLang();
  const tx = CUBE_TEXT[lang] ?? CUBE_TEXT.en;
  const [hot, setHot] = useState('');
  const [menu, setMenu] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; sx: number; sy: number; lx: number; ly: number; moved: boolean; pick: string | null } | null>(null);
  const { yaw, pitch } = ctl.cam;
  /* the labels fit their face in every language: a long word is set smaller, never cut (measured once per language) */
  useLayoutEffect(() => {
    for (const el of root.current?.querySelectorAll<HTMLElement>('.e3-face-label') ?? []) {
      el.style.fontSize = '';
      const w = el.scrollWidth, room = CUBE - 6;
      if (w > room) el.style.fontSize = `${Math.max(7, (parseFloat(getComputedStyle(el).fontSize) * room) / w).toFixed(2)}px`;
    }
  }, [lang]);
  useEffect(() => {
    if (!menu) return;
    const off = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('pointerdown', off, true);
    return () => document.removeEventListener('pointerdown', off, true);
  }, [menu]);
  const go = (d: V3) => ctl.easeTo(anglesFor(d, ctl.cam.yaw));
  const home = () => ctl.easeTo({ yaw: NORTH, pitch: TILT_START });
  const step = (s: Step, fine = false) => ctl.easeTo(stepAngles(ctl.goal(), s, fine));
  const pickAt = (el: EventTarget | null) => (el as Element | null)?.closest?.('[data-pick]')?.getAttribute('data-pick') ?? null;
  const down = (e: RPointerEvent<HTMLDivElement>) => {
    const pick = pickAt(e.target);
    if (e.button !== 0 || !pick) return;
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, pick };
    try { (e.target as Element).setPointerCapture(e.pointerId); } catch { /* capture is a nicety */ }
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) {
      const p = e.buttons ? '' : pickAt(e.target) ?? '';
      if (p !== hot) setHot(p);
      return;
    }
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 3) return;
    if (!d.moved) setHot('');
    d.moved = true;
    const dx = e.clientX - d.lx, dy = e.clientY - d.ly;
    d.lx = e.clientX;
    d.ly = e.clientY;
    ctl.setAngles(dragAngles(ctl.cam, dx, dy));
  };
  const up = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.moved && e.type === 'pointerup' && d.pick) go(d.pick.split(',').map(Number) as V3);
  };
  const key = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const s = KEY_STEPS[e.key];
    if (s) step(s, e.shiftKey);
    else if (e.key === 'Enter' || e.key === ' ') go(FACES[nearestFace(ctl.cam.yaw, ctl.cam.pitch)].n);
    else if (e.key === 'Home') home();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  /* the axes: the part along the cube's edge behind it; the part past the cube and its end in front when nearer you */
  const P = (p: V3) => project(yaw, pitch, [p[0] * HALF, p[1] * HALF, p[2] * HALF]);
  const o = P(AXIS_ORIGIN);
  const axis = AXES.map((a) => {
    const d = AXIS_DIR[a], mid = P([AXIS_ORIGIN[0] + 2 * d[0], AXIS_ORIGIN[1] + 2 * d[1], AXIS_ORIGIN[2] + 2 * d[2]]);
    const end = P([AXIS_ORIGIN[0] + AXIS_LEN * d[0], AXIS_ORIGIN[1] + AXIS_LEN * d[1], AXIS_ORIGIN[2] + AXIS_LEN * d[2]]);
    return { a, d, mid, end, near: end[2] > 0 };
  });
  const tipOf = (x: (typeof axis)[number]) => (
    <g key={x.a}>
      <line x1={x.mid[0].toFixed(2)} y1={x.mid[1].toFixed(2)} x2={x.end[0].toFixed(2)} y2={x.end[1].toFixed(2)} className={`e3-ax-line e3-ax-${x.a}`} />
      <g className={`e3-ax-end e3-ax-${x.a}${sameDir(hot, x.d) ? ' hot' : ''}`} data-pick={pickKey(x.d)} data-testid={`e3-axis-${x.a}`} data-tip={tx[x.a === 'x' ? 'right' : x.a === 'y' ? 'front' : 'top']} transform={`translate(${x.end[0].toFixed(2)} ${x.end[1].toFixed(2)})`}>
        <circle r="7" className="e3-ax-dot" />
        <text y="0.6" className="e3-ax-txt">{x.a.toUpperCase()}</text>
      </g>
    </g>
  );
  const tilt = Math.round((pitch * 180) / Math.PI);
  return (
    <div className="e3-cube-wrap">
      <div
        ref={root} className="e3-cube" data-testid="e3-cube" tabIndex={0} role="group" aria-label={tx.aria.replace('{n}', String(tilt))}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => !drag.current && setHot('')}
        onKeyDown={key}
      >
        <svg className="e3-axes" viewBox="-60 -60 120 120" aria-hidden>
          {axis.map((x) => <line key={x.a} x1={o[0].toFixed(2)} y1={o[1].toFixed(2)} x2={x.mid[0].toFixed(2)} y2={x.mid[1].toFixed(2)} className={`e3-ax-line e3-ax-${x.a}`} />)}
          {axis.filter((x) => !x.near).map(tipOf)}
        </svg>
        <div className="e3-stage" style={{ transform: `matrix3d(${cubeMatrix(yaw, pitch).map((v) => +v.toFixed(5)).join(',')})` }}>
          {FACE_ORDER.map((f) => (
            <div key={f} className={`e3-face e3-face-${f}`} data-testid={`e3-face-${f}`} style={{ transform: faceTransform(f) }}>
              {[0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => {
                const d = pickOf(f, r, c), k = pickKey(d);
                return <div key={k} className={`e3-cell ${pickKind(d)}${k === hot ? ' hot' : ''}`} data-pick={k} data-testid={`e3-pick-${f}-${r}${c}`} />;
              }))}
              <span className="e3-face-label">{tx[f]}</span>
            </div>
          ))}
        </div>
        <svg className="e3-axes front" viewBox="-60 -60 120 120" aria-hidden>{axis.filter((x) => x.near).map(tipOf)}</svg>
      </div>
      {STEPS.map(({ s, tip }) => (
        <button key={s} type="button" className={`e3-step ${s}`} data-testid={`e3-step-${s}`} data-tip={tx[tip]} aria-label={tx[tip]} onClick={() => step(s)}>
          <svg viewBox="0 0 10 10" aria-hidden><path d="M3 2 7 5 3 8z" /></svg>
        </button>
      ))}
      <button type="button" className="e3-home" data-testid="e3-home" data-tip={tx.home} aria-label={tx.home} onClick={home}>
        <svg viewBox="0 0 24 24" aria-hidden><path d="M4 11.5 12 5l8 6.5M6.5 10v8.5h11V10" /></svg>
      </button>
      <div className="e3-cube-menu" ref={menuRef}>
        <button type="button" className={`e3-menu-btn${menu ? ' on' : ''}`} data-testid="e3-menu" aria-haspopup="menu" aria-expanded={menu} aria-label={tx.menu} data-tip={menu ? undefined : tx.menu} onClick={() => setMenu(!menu)}>
          <svg viewBox="0 0 24 24" aria-hidden><circle cx="6" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="18" cy="12" r="1.6" /></svg>
        </button>
        {menu && (
          <div className="e3-menu" role="menu" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setMenu(false); } }}>
            <button type="button" role="menuitem" data-testid="e3-topdown" onClick={() => { setMenu(false); ctl.setOn(false); }}>{tx.topDown}</button>
            <button type="button" role="menuitem" data-testid="e3-reset" onClick={() => { setMenu(false); ctl.reset(); }}>{tx.reset}</button>
          </div>
        )}
      </div>
    </div>
  );
}
