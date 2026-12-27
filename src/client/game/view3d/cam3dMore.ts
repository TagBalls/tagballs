/* More 3D camera controls, no three.js here so the unit test
   (scripts/view3d-keys-test.ts) loads it: mouse look's turn and tilt, the finale's camera, and the smooth follow for
   saved replays in Tilted. All behind CAM3D_MORE_LIVE (cam3dLive.ts). */
import type { View3DMode } from './view3d';

/* ---------- mouse look (First person; Third person and Free camera when set) ---------- */
/* radians per mouse count at sensitivity 1 */
const LOOK_RATE = 0.0024;
/* the tilt offset's range (added to the view's own: First person looks 0.16 down, Third person sits at its height;
   Free camera tilts its orbit instead, within the orbit's own range) */
export const LOOK_PITCH_MIN = -0.45;
export const LOOK_PITCH_MAX = 1.0;
export const LOOK_SENS_MIN = 0.25;
export const LOOK_SENS_MAX = 3;

type MouseLookSetting = 'off' | 'first' | 'both';
/* ('both' is the saved id from when it meant first person and chase; it now takes in Free camera too) */
export const MOUSE_LOOK_LABEL: Record<MouseLookSetting, string> = { off: 'Off', first: 'First person', both: 'First person, third person and free camera' };
export const MOUSE_LOOK_SHORT: Record<MouseLookSetting, string> = { off: 'Off', first: 'First person', both: 'All' };
export const MOUSE_LOOK_ORDER: MouseLookSetting[] = ['off', 'first', 'both'];

/* Mouse look's tilt in Third person and Free camera (setting `lookTilt`, the Tilt key): free (the mouse tilts, as
   before) or held at a preset, the mouse then only turning the camera round your ball. Angles are how far the camera
   sits above the ball (radians): Third person's own heights give 21° to 34° at Mid distance (Mid/Mid 27°, its elevation
   clamp 7° to 77°), Free camera's orbit 14° to 84° (it starts at 56°). First person keeps a free tilt. */
export type LookTilt = 'free' | 'low' | 'mid' | 'high' | 'overhead';
export const LOOK_TILT_ORDER: LookTilt[] = ['free', 'low', 'mid', 'high', 'overhead'];
export const LOOK_TILT_LABEL: Record<LookTilt, string> = { free: 'Free', low: 'Low', mid: 'Mid', high: 'High', overhead: 'Overhead' };
const rad = (d: number) => (d * Math.PI) / 180;
export const LOOK_TILT_ANGLE: Record<Exclude<LookTilt, 'free'>, { chase: number; manual: number }> = {
  low: { chase: rad(17), manual: rad(30) },
  mid: { chase: rad(27), manual: rad(45) },
  high: { chase: rad(42), manual: rad(60) },
  overhead: { chase: rad(64), manual: rad(78) },
};
/* the next preset for the Tilt key (dir 1) or back (-1), round the five */
export function nextLookTilt(t: LookTilt | undefined, dir = 1): LookTilt {
  const i = LOOK_TILT_ORDER.indexOf(t ?? 'free');
  return LOOK_TILT_ORDER[(((i < 0 ? 0 : i) + dir) % LOOK_TILT_ORDER.length + LOOK_TILT_ORDER.length) % LOOK_TILT_ORDER.length];
}
/* the held tilt for this view (radians above the ball), or null when the tilt is free here: only Third person and Free
   camera, only while mouse look takes that view */
export function lookTiltAngle(s: { mouseLook?: MouseLookSetting; lookTilt?: LookTilt }, mode: View3DMode | null): number | null {
  const t = s.lookTilt ?? 'free';
  if (t === 'free' || (mode !== 'chase' && mode !== 'manual') || !lookOn(s.mouseLook, mode)) return null;
  const a = LOOK_TILT_ANGLE[t];
  return a ? (mode === 'chase' ? a.chase : a.manual) : null;
}
/* Third person's tilt offset (Frame3D.lookPitch) that puts the camera at elevation `angle` for its distance and height */
export function chaseLookPitch(angle: number, chaseDist: number, chaseUp: number) {
  return angle - Math.atan2(chaseUp, chaseDist);
}

type CamControls = 'show' | 'hint' | 'hide';
export const CAM_CONTROLS_LABEL: Record<CamControls, string> = { show: 'Show', hint: 'Hint only', hide: 'Hide' };
export const CAM_CONTROLS_ORDER: CamControls[] = ['show', 'hint', 'hide'];

/* a mouse move (counts) to a turn and a tilt: right turns right (the map's yaw grows clockwise on screen), down looks
   down; invert flips the tilt */
function lookDelta(dx: number, dy: number, sens = 1, invert = false) {
  const k = LOOK_RATE * Math.max(LOOK_SENS_MIN, Math.min(LOOK_SENS_MAX, sens));
  return { dYaw: dx * k, dPitch: (invert ? -dy : dy) * k };
}

/* does this view take the mouse for looking (the setting, the view): First person with either, Third person and Free
   camera with All */
export function lookOn(setting: MouseLookSetting | undefined, mode: View3DMode | null) {
  const s = setting ?? 'off';
  return (mode === 'first' && s !== 'off') || ((mode === 'chase' || mode === 'manual') && s === 'both');
}

/* The mouse look state: locked while the pointer is (or a test says so); the tilt it adds. The turn goes straight
   to the chase heading (Heading.manual); in Free camera, turn and tilt go to the orbit (orbitDelta). */
export class MouseLook {
  locked = false;
  pitch = 0;
  /* when the mouse last moved the view (the camera widget's hint fades after a while without) */
  usedAt = 0;
  /* turn and tilt from a mouse move; returns the turn for the heading */
  move(dx: number, dy: number, s: { lookSens?: number; lookInvert?: boolean }) {
    const d = lookDelta(dx, dy, s.lookSens ?? 1, !!s.lookInvert);
    this.pitch = Math.max(LOOK_PITCH_MIN, Math.min(LOOK_PITCH_MAX, this.pitch + d.dPitch));
    this.usedAt = typeof performance !== 'undefined' ? performance.now() : 0;
    return d.dYaw;
  }
  /* Free camera: the turn and tilt for the orbit (mouse down looks down: the orbit rises), the look's own tilt untouched */
  orbitDelta(dx: number, dy: number, s: { lookSens?: number; lookInvert?: boolean }) {
    this.usedAt = typeof performance !== 'undefined' ? performance.now() : 0;
    return lookDelta(dx, dy, s.lookSens ?? 1, !!s.lookInvert);
  }
}

/* While locked, the aim (abilities, throws) is the middle of the screen: the way you look. The world point a click
   there means: the floor under the middle when it's ahead of you (between 2 and 14 tiles), else 8 tiles ahead. */
export function lookAimPoint(ball: { x: number; y: number }, heading: number, picked: { x: number; y: number } | null) {
  const fx = Math.cos(heading), fy = Math.sin(heading);
  let dist = 8;
  if (picked && Number.isFinite(picked.x) && Number.isFinite(picked.y)) {
    const ax = picked.x - ball.x, ay = picked.y - ball.y;
    const along = ax * fx + ay * fy;
    if (along > 0) dist = Math.max(2, Math.min(14, along));
  }
  return { x: ball.x + fx * dist, y: ball.y + fy * dist };
}

/* ---------- the finale (the winning cap's slow motion and its replay) ---------- */
/* The view the finale watches from: your view family. Chase stays chase on the capper; First person watches in chase
   (a replay from inside a ball is hard to follow); Manual keeps its orbit; Tilted and top-down stay. */
export function finaleMode(mode: View3DMode): View3DMode {
  return mode === 'first' ? 'chase' : mode;
}

const ease = (u: number) => {
  const t = Math.max(0, Math.min(1, u));
  return t * t * (3 - 2 * t);
};
const deg = (d: number) => (d * Math.PI) / 180;
/* Tilted in the finale: a slow push in on the capper with a gentle orbit. into: ms since the finale began; hold: the
   slow motion's length, then the replay to total. Returns the turn added to the yaw, the zoom (smaller is closer) and
   the tilt added to the pitch (negative is lower). */
export function finaleTilt(into: number, hold: number, total: number) {
  if (into < hold) {
    const e = ease(into / hold);
    return { dYaw: deg(9) * e, zoom: 1 - 0.34 * e, dPitch: -deg(5) * e };
  }
  const e = ease((into - hold) / Math.max(1, total - hold));
  return { dYaw: deg(-12) + deg(24) * e, zoom: 0.86 - 0.26 * e, dPitch: -deg(4) - deg(4) * e };
}

/* ---------- saved replays in Tilted: a smooth follow that leads a little ---------- */
/* A critically damped spring on the camera's spot toward the ball plus a lead along its motion (the lead itself eased),
   so recorded corrections don't shake the view and the camera shows a bit more of where the ball is going. */
/* (the spring trails a steady ball by 2/omega seconds of travel; the lead more than makes that up) */
const LEAD_SECS = 0.6;
const LEAD_MAX = 3.5;
export class SmoothFollow {
  x = 0;
  y = 0;
  private vx = 0;
  private vy = 0;
  private lx = 0;
  private ly = 0;
  private on = false;
  constructor(private omega = 6) {}
  snap(x: number, y: number) {
    this.x = x;
    this.y = y;
    this.vx = this.vy = this.lx = this.ly = 0;
    this.on = true;
  }
  /* bx, by: the ball; bvx, bvy: its speed (tiles/s); dt in seconds (scaled by the replay speed) */
  step(bx: number, by: number, bvx: number, bvy: number, dt: number) {
    if (!this.on) this.snap(bx, by);
    if (dt <= 0) return this;
    /* the lead: speed times a little time ahead, capped, eased in so a bump doesn't swing it */
    let lx = bvx * LEAD_SECS, ly = bvy * LEAD_SECS;
    const ll = Math.hypot(lx, ly);
    if (ll > LEAD_MAX) {
      lx *= LEAD_MAX / ll;
      ly *= LEAD_MAX / ll;
    }
    const kl = 1 - Math.exp(-dt * 2.5);
    this.lx += (lx - this.lx) * kl;
    this.ly += (ly - this.ly) * kl;
    const tx = bx + this.lx, ty = by + this.ly;
    /* critically damped (exact for a step): no overshoot, no wobble */
    const w = this.omega, x = w * dt, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const cx = this.x - tx, cy = this.y - ty;
    const tmpx = (this.vx + w * cx) * dt, tmpy = (this.vy + w * cy) * dt;
    this.vx = (this.vx - w * tmpx) * e;
    this.vy = (this.vy - w * tmpy) * e;
    this.x = tx + (cx + tmpx) * e;
    this.y = ty + (cy + tmpy) * e;
    return this;
  }
}
