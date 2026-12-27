/* The 3D views' camera controls, no three.js here: the Manual view's orbit camera
   (yaw, pitch and zoom, kept for the session), the Chase cam's hold-right-mouse look-around, the fixed Tilted angles,
   and the mouse handling on the game canvas. Left click is never taken from a player (modes aim and fire with it);
   only spectators and replays pan with a left drag.

   Angles: yaw is the way the camera looks, in the map frame (0 is +x, π/2 down the map), like the chase heading, so
   camera-relative keys use either the same way; pitch is how far it looks down (0 level, π/2 straight down). */
import type { ParsedMap } from '../../../shared/map';

const deg = (d: number) => (d * Math.PI) / 180;
export const PITCH_MIN = deg(14);
export const PITCH_MAX = deg(84);
const ZOOM_MIN = 0.45;
const ZOOM_MAX = 2.2;
/* north up, from the Tilted angle: the Manual view starts where Tilted is */
const ORBIT_DEFAULT = { yaw: -Math.PI / 2, pitch: deg(56), zoom: 1 } as const;

/* Settings > Display > Camera > Camera angle (Tilted): how far it looks down; 'goal' is the Tilted pitch, turned so
   your team's flag is at the bottom */
type CamAngle = 'overhead' | 'tilted' | 'low' | 'goal';
export const ANGLE_LABEL: Record<CamAngle, string> = { overhead: 'Overhead', tilted: 'Tilted', low: 'Low', goal: 'Your goal at the bottom' };
export const ANGLE_SHORT: Record<CamAngle, string> = { overhead: 'Overhead', tilted: 'Tilted', low: 'Low', goal: 'Goal down' };
export const ANGLE_ORDER: CamAngle[] = ['overhead', 'tilted', 'low', 'goal'];
const ANGLE_PITCH: Record<CamAngle, number> = { overhead: deg(74), tilted: deg(56), low: deg(38), goal: deg(56) };
/* Chase distance and height (Settings: Near, Mid, Far / Low, Mid, High) */
const CHASE_DIST = [6, 8, 10.5] as const;
const CHASE_UP = [3, 4.1, 5.6] as const;
export const CHASE_DIST_LABEL = ['Near', 'Mid', 'Far'] as const;
export const CHASE_UP_LABEL = ['Low', 'Mid', 'High'] as const;

const wrap = (a: number) => {
  a %= Math.PI * 2;
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
};

/* "Your goal at the bottom": the camera looks from your flag toward theirs, squared to the nearest quarter turn (north
   up when there's no team flag pair, or you're watching) */
function goalYaw(m: ParsedMap | null | undefined, team: number) {
  if (!m || (team !== 1 && team !== 2)) return ORBIT_DEFAULT.yaw;
  const mine = m.flags.find((f) => f.team === team), theirs = m.flags.find((f) => f.team === 3 - team);
  if (!mine || !theirs) return ORBIT_DEFAULT.yaw;
  const a = Math.atan2(theirs.cy - mine.cy, theirs.cx - mine.cx);
  return wrap(Math.round(a / (Math.PI / 2)) * (Math.PI / 2));
}

const KEY = 'tb:cam3d';
class Orbit {
  yaw: number = ORBIT_DEFAULT.yaw;
  pitch: number = ORBIT_DEFAULT.pitch;
  zoom: number = ORBIT_DEFAULT.zoom;
  /* the Chase cam's look-around (while the right button is held), added to its heading and elevation */
  lookYaw = 0;
  lookPitch = 0;
  looking = false;
  /* when the camera was last turned, tilted or zoomed (the camera widget's hint fades after a while without) */
  usedAt = 0;
  constructor(private store: Storage | null = typeof sessionStorage !== 'undefined' ? sessionStorage : null) {
    try {
      const v = JSON.parse(this.store?.getItem(KEY) ?? 'null');
      if (v && [v.yaw, v.pitch, v.zoom].every((n) => typeof n === 'number' && Number.isFinite(n))) {
        this.yaw = v.yaw;
        this.pitch = v.pitch;
        this.zoom = v.zoom;
      }
    } catch {
      /* no session storage: start from the default */
    }
    this.clamp();
  }
  clamp() {
    this.yaw = wrap(this.yaw);
    this.pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, this.pitch));
    this.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, this.zoom));
  }
  private used() {
    this.usedAt = typeof performance !== 'undefined' ? performance.now() : 0;
  }
  rotate(dYaw: number, dPitch: number) {
    this.used();
    this.yaw += dYaw;
    this.pitch += dPitch;
    this.clamp();
    this.save();
  }
  zoomBy(k: number) {
    this.used();
    this.zoom *= k;
    this.clamp();
    this.save();
  }
  reset() {
    this.used();
    this.yaw = ORBIT_DEFAULT.yaw;
    this.pitch = ORBIT_DEFAULT.pitch;
    this.zoom = ORBIT_DEFAULT.zoom;
    this.save();
  }
  look(dYaw: number, dPitch: number) {
    this.used();
    this.lookYaw = Math.max(-Math.PI, Math.min(Math.PI, this.lookYaw + dYaw));
    this.lookPitch = Math.max(-0.35, Math.min(0.9, this.lookPitch + dPitch));
  }
  /* each frame: the look-around eases back once the button is let go */
  tick(dt: number) {
    if (this.looking) return;
    const k = Math.exp(-dt * 9);
    this.lookYaw *= k;
    this.lookPitch *= k;
    if (Math.abs(this.lookYaw) < 1e-3) this.lookYaw = 0;
    if (Math.abs(this.lookPitch) < 1e-3) this.lookPitch = 0;
  }
  save() {
    try {
      this.store?.setItem(KEY, JSON.stringify({ yaw: this.yaw, pitch: this.pitch, zoom: this.zoom }));
    } catch {
      /* kept for this page only */
    }
  }
}
/* one per tab, shared by the game and replays */
export const orbit = new Orbit();

/* screen pan (right, up) in tiles to a world move, for a camera looking along yaw */
export function panWorld(right: number, up: number, yaw: number) {
  const fx = Math.cos(yaw), fy = Math.sin(yaw);
  return { x: up * fx - right * fy, y: up * fy + right * fx };
}

interface CamInputOpts {
  /* the 3D view now: right/middle drag orbits in Manual, looks around in Chase, does nothing otherwise */
  mode: () => 'manual' | 'chase' | 'first' | 'tilted' | 'top' | null;
  /* a right click without a drag (the game's emote wheel), after a short wait in Manual so a double click can reset */
  onRightClick?: (x: number, y: number) => void;
  /* a double right-click reset the Manual camera */
  onReset?: () => void;
  onMiddleClick?: (x: number, y: number) => void;
  /* spectators and replays: a left drag pans (screen pixels); return false to leave the left button alone */
  onPan?: (dx: number, dy: number) => boolean;
  /* the wheel zooms the Manual camera */
  wheel?: boolean;
}

/* The mouse on the game canvas for the 3D cameras. */
export class CamInput {
  private drag: { id: number; x: number; y: number; sx: number; sy: number; moved: boolean; button: number } | null = null;
  private pan: { id: number; x: number; y: number; sx: number; sy: number; on: boolean } | null = null;
  private lastTap = 0;
  private tapTimer: ReturnType<typeof setTimeout> | undefined;
  constructor(private el: HTMLElement, private o: CamInputOpts) {
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.up);
    el.addEventListener('wheel', this.wheel, { passive: false });
    el.addEventListener('auxclick', this.aux);
  }
  /* is the right button busy turning the camera (the page's own right-click menu waits for onRightClick) */
  owns() {
    const m = this.o.mode();
    return m === 'manual' || m === 'chase' || m === 'first';
  }
  private down = (e: PointerEvent) => {
    const m = this.o.mode();
    if ((e.button === 2 || e.button === 1) && (m === 'manual' || m === 'chase' || m === 'first')) {
      if (e.button === 1) e.preventDefault();
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, button: e.button };
      if (m === 'chase' || m === 'first') orbit.looking = true;
      try {
        this.el.setPointerCapture(e.pointerId);
      } catch {
        /* (a synthetic pointer) */
      }
    } else if (e.button === 0 && this.o.onPan && m) {
      this.pan = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, on: false };
    }
  };
  private move = (e: PointerEvent) => {
    const d = this.drag;
    if (d && e.pointerId === d.id) {
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      d.x = e.clientX;
      d.y = e.clientY;
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4) d.moved = true;
      if (this.o.mode() === 'manual') orbit.rotate(-dx * 0.006, dy * 0.005);
      else orbit.look(-dx * 0.006, dy * 0.005);
      return;
    }
    const p = this.pan;
    if (p && e.pointerId === p.id) {
      if (!p.on && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 5) p.on = true;
      if (p.on && this.o.onPan) {
        if (!this.o.onPan(e.clientX - p.x, e.clientY - p.y)) this.pan = null;
        else {
          p.x = e.clientX;
          p.y = e.clientY;
        }
      }
    }
  };
  private up = (e: PointerEvent) => {
    if (this.pan && e.pointerId === this.pan.id) this.pan = null;
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    orbit.looking = false;
    if (d.moved || e.type === 'pointercancel') return;
    if (d.button === 1) return this.o.onMiddleClick?.(e.clientX, e.clientY);
    if (d.button !== 2) return;
    const now = performance.now(), manual = this.o.mode() === 'manual';
    if (manual && now - this.lastTap < 380) {
      this.lastTap = 0;
      clearTimeout(this.tapTimer);
      orbit.reset();
      this.o.onReset?.();
      return;
    }
    this.lastTap = now;
    const x = e.clientX, y = e.clientY;
    clearTimeout(this.tapTimer);
    if (manual) this.tapTimer = setTimeout(() => this.o.onRightClick?.(x, y), 260);
    else this.o.onRightClick?.(x, y);
  };
  private wheel = (e: WheelEvent) => {
    if (!this.o.wheel || this.o.mode() !== 'manual') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    orbit.zoomBy(e.deltaY > 0 ? 1.1 : 1 / 1.1);
  };
  /* (a middle click doesn't open a link or scroll mode) */
  private aux = (e: MouseEvent) => {
    if (e.button === 1 && this.owns()) e.preventDefault();
  };
  dispose() {
    clearTimeout(this.tapTimer);
    this.el.removeEventListener('pointerdown', this.down);
    this.el.removeEventListener('pointermove', this.move);
    this.el.removeEventListener('pointerup', this.up);
    this.el.removeEventListener('pointercancel', this.up);
    this.el.removeEventListener('wheel', this.wheel);
    this.el.removeEventListener('auxclick', this.aux);
    orbit.looking = false;
  }
}

/* The camera numbers for a frame (Frame3D's yaw, pitch, zoom and chase fields) from the settings and the orbit. */
export function camParams(s: { camAngle?: CamAngle; chaseDist?: number; chaseHeight?: number }, mode: 'top' | 'tilted' | 'chase' | 'first' | 'manual', map: ParsedMap | null | undefined, team: number) {
  const angle = s.camAngle ?? 'tilted';
  /* (top-down looks straight down, north up; its framing comes from the 2D view) */
  const tilted = mode === 'top' ? { yaw: ORBIT_DEFAULT.yaw, pitch: Math.PI / 2, camZoom: 1 } : { yaw: angle === 'goal' ? goalYaw(map, team) : ORBIT_DEFAULT.yaw, pitch: ANGLE_PITCH[angle] ?? ANGLE_PITCH.tilted, camZoom: 1 };
  const i = (v: number | undefined) => Math.max(0, Math.min(2, Math.round(v ?? 1)));
  return {
    ...(mode === 'manual' ? { yaw: orbit.yaw, pitch: orbit.pitch, camZoom: orbit.zoom } : tilted),
    chaseDist: CHASE_DIST[i(s.chaseDist)],
    chaseUp: CHASE_UP[i(s.chaseHeight)],
    lookYaw: orbit.lookYaw,
    lookPitch: orbit.lookPitch,
  };
}

/* Which way the move keys turn before they're sent (null: as pressed). Chase, First person and Manual follow their camera when
   Camera-relative controls are on; Tilted turned to "Your goal at the bottom" always turns them with the field, so up
   stays up the screen. */
export function keyYaw(s: { camAngle?: CamAngle; camRelative?: boolean }, mode: 'top' | 'tilted' | 'chase' | 'first' | 'manual' | null, heading: number, map: ParsedMap | null | undefined, team: number): number | null {
  if (mode === 'chase' || mode === 'first') return s.camRelative !== false ? heading : null;
  if (mode === 'manual') return s.camRelative !== false ? orbit.yaw : null;
  if (mode === 'tilted' && s.camAngle === 'goal') {
    const y = goalYaw(map, team);
    return Math.abs(y - ORBIT_DEFAULT.yaw) < 1e-6 ? null : y;
  }
  return null;
}
