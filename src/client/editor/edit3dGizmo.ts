/* The 3D view's view cube (edit3d.tsx ViewCube), its numbers only, so tests drive them (scripts/edit3d-gizmo-test.ts):
   the camera's limits, the cube's turn for a camera, the view a click on a face, edge or corner gives, a drag on the
   cube turned into angles, the step arrows' and keys' turns and the eased turn to a view.

   The camera (game/view3d/view3d.ts, 'manual'): it looks along (cos yaw, sin yaw) on the map (x east, y south) from
   `pitch` above level. yaw -90° looks north (north up). The map's axes: X east, Y south (map rows grow down), Z up.
   It is a perspective camera with no roll that never goes under the floor (tilt 12° to 89°): so the cube's Bottom never
   faces you, the side faces look from 12° (the lowest the camera goes) and there is no roll to step. */
const DEG = Math.PI / 180;
const TILT_MIN = 12 * DEG;
export const TILT_MAX = 89 * DEG;
export const TILT_START = 56 * DEG;
export const NORTH = -Math.PI / 2;
/* the fine step (Shift + arrow keys), turn or tilt; the step arrows and plain arrow keys turn a quarter */
const KEY_STEP = 15 * DEG;
const QUARTER = 90 * DEG;
/* a drag on the cube: radians a CSS px (about twice the map's own right drag, the cube being small) */
const DRAG_YAW = 0.012, DRAG_PITCH = 0.01;
/* the eased turn to a view */
export const SNAP_MS = 250;

export function wrapAngle(a: number) {
  a %= Math.PI * 2;
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}
export const clampTilt = (p: number) => Math.max(TILT_MIN, Math.min(TILT_MAX, p));

export interface Angles { yaw: number; pitch: number }
export type V3 = [number, number, number];

/* ---------- the cube ----------
   Faces in map axes: n its outward normal, u the way its label reads (right), v its label's up. Front is the map's
   south side (where you stand in 2D, north up), Back north, Right east, Left west. */
export type Face = 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right';
export const FACES: Record<Face, { n: V3; u: V3; v: V3 }> = {
  top: { n: [0, 0, 1], u: [1, 0, 0], v: [0, -1, 0] },
  bottom: { n: [0, 0, -1], u: [-1, 0, 0], v: [0, -1, 0] },
  front: { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  right: { n: [1, 0, 0], u: [0, -1, 0], v: [0, 0, 1] },
  back: { n: [0, -1, 0], u: [-1, 0, 0], v: [0, 0, 1] },
  left: { n: [-1, 0, 0], u: [0, 1, 0], v: [0, 0, 1] },
};
export const FACE_ORDER: readonly Face[] = ['top', 'front', 'right', 'back', 'left', 'bottom'];

/* A face's 3 × 3 regions (row 0 at the label's top, col 0 at its left): the middle is the face, a side strip the edge it
   shares with the next face, a corner square the cube's corner. The pick is the direction from the cube's middle toward
   it (each part -1, 0 or 1): a face's strip and its neighbour's strip along the same edge give the same pick. */
export function pickOf(face: Face, row: number, col: number): V3 {
  const { n, u, v } = FACES[face], a = col - 1, b = 1 - row;
  return [n[0] + a * u[0] + b * v[0], n[1] + a * u[1] + b * v[1], n[2] + a * u[2] + b * v[2]];
}
export const pickKey = (d: V3) => d.join(',');
export const pickKind = (d: V3): 'face' | 'edge' | 'corner' => {
  const k = d.filter((x) => x !== 0).length;
  return k === 1 ? 'face' : k === 2 ? 'edge' : 'corner';
};

/* The camera for a pick: on that side of the map looking at its middle, so the picked face, edge or corner faces you
   (a face square on, an edge at 45°, a corner as the isometric view, 35.26° down). Tilt held to the camera's limits:
   level picks look from 12°; one with nothing level (Top) looks north up; under-the-floor ones from 12°, turn kept. */
export function anglesFor(d: V3, yaw = NORTH): Angles {
  const h = Math.hypot(d[0], d[1]);
  if (h < 1e-9) return { yaw: d[2] > 0 ? NORTH : wrapAngle(yaw), pitch: d[2] > 0 ? TILT_MAX : TILT_MIN };
  return { yaw: wrapAngle(Math.atan2(-d[1], -d[0])), pitch: clampTilt(Math.atan2(d[2], h)) };
}

/* The cube's turn for a camera, as a CSS matrix3d (column-major): map axes in, screen out (x right, y down, z toward
   you). The same basis three.js's lookAt gives this camera (view3d.ts places it at target - forward × distance, world
   up), so the cube and its axes always match the 3D view. */
function basis(yaw: number, pitch: number): { X: V3; Y: V3; Z: V3 } {
  const fx = Math.cos(yaw), fy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  return { X: [-fy, -sp * fx, -fx * cp], Y: [fx, -sp * fy, -fy * cp], Z: [0, -cp, sp] };
}
export function cubeMatrix(yaw: number, pitch: number): number[] {
  const { X, Y, Z } = basis(yaw, pitch);
  return [...X, 0, ...Y, 0, ...Z, 0, 0, 0, 0, 1];
}
/* a map-axes point on screen: x right, y down, depth toward you */
export function project(yaw: number, pitch: number, p: V3): V3 {
  const { X, Y, Z } = basis(yaw, pitch);
  return [0, 1, 2].map((i) => X[i] * p[0] + Y[i] * p[1] + Z[i] * p[2]) as V3;
}
/* the face most toward the camera (Enter squares the view up to it) */
export function nearestFace(yaw: number, pitch: number): Face {
  let best: Face = 'top', bd = -Infinity;
  for (const f of FACE_ORDER) {
    const dz = project(yaw, pitch, FACES[f].n)[2];
    if (dz > bd + 1e-9) { bd = dz; best = f; }
  }
  return best;
}

/* The axes from the cube's corner at the map's origin (west, north, floor), and where a click on each end looks from:
   the camera at that end (X: from the east, Y: from the south, Z: from above), the end then pointing at you. */
export type Axis = 'x' | 'y' | 'z';
export const AXIS_DIR: Record<Axis, V3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
export const AXIS_ORIGIN: V3 = [-1, -1, -1];
/* (how far past the cube each axis runs, in half-edges) */
export const AXIS_LEN = 2.55;

/* a drag on the cube by (dx, dy) CSS px: the same way round as the map's right drag, turn wraps, tilt held to its limits */
export function dragAngles(a: Angles, dx: number, dy: number): Angles {
  return { yaw: wrapAngle(a.yaw - dx * DRAG_YAW), pitch: clampTilt(a.pitch + dy * DRAG_PITCH) };
}

/* The step arrows (and the arrow keys with the cube focused): left and right turn the map a quarter (left: the face on
   the right comes round to you), up tilts toward top-down, down toward level; held to the limits, so four lefts are
   where you began and up then down from a side view is that side view again. `fine`: 15° steps (Shift). */
export type Step = 'left' | 'right' | 'up' | 'down';
export function stepAngles(a: Angles, s: Step, fine = false): Angles {
  const k = fine ? KEY_STEP : QUARTER;
  if (s === 'left') return { yaw: wrapAngle(a.yaw + k), pitch: a.pitch };
  if (s === 'right') return { yaw: wrapAngle(a.yaw - k), pitch: a.pitch };
  return { yaw: a.yaw, pitch: clampTilt(a.pitch + (s === 'up' ? k : -k)) };
}
export const KEY_STEPS: Record<string, Step> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/* the eased turn from `a` to `b` at t (0 to 1): the short way round, ease in and out, exactly `b` at the end */
export function easeAngles(a: Angles, b: Angles, t: number): Angles {
  if (t >= 1) return { yaw: wrapAngle(b.yaw), pitch: clampTilt(b.pitch) };
  const k = t <= 0 ? 0 : t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
  return { yaw: wrapAngle(a.yaw + wrapAngle(b.yaw - a.yaw) * k), pitch: clampTilt(a.pitch + (b.pitch - a.pitch) * k) };
}

