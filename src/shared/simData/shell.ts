/* The data in shell.ts that the page draws with, the editor checks with and map publish cleans with
, moved here unchanged. It imports no sim code (no Box2D, no physics step, no room);
   shell.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import type { MapDef } from '../map';

export interface ShellDef {
  /* the field's plan box and its corners' radius (tiles) */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  r: number;
  /* the ceiling's height, the floor's quarter pipe radius and the ceiling's */
  h: number;
  lo: number;
  hi: number;
  /* goal mouths: a plan box and its height; round: its inside edges and corners rounded to this radius (tiles), all but
     the side open to the field, so a ball rolls up the back and over the top (boostballPlusLive.ts BB_ROUND_GOALS_LIVE) */
  goals?: ShellGoal[];
}
export interface ShellGoal { x0: number; y0: number; x1: number; y1: number; h: number; round?: number }
export interface Shell extends ShellDef {
  cx: number;
  cy: number;
  /* half the inner box (the field less its corner radius) */
  hx: number;
  hy: number;
  goals: ShellGoal[];
}

const shells = new WeakMap<object, Shell | null>();
/* the map's arena, or null (most maps) */
export function shellOf(def: Pick<MapDef, 'shell'> | null | undefined): Shell | null {
  if (!def?.shell) return null;
  let s = shells.get(def);
  if (s === undefined) {
    const d = def.shell;
    s = { ...d, cx: (d.x0 + d.x1) / 2, cy: (d.y0 + d.y1) / 2, hx: (d.x1 - d.x0) / 2 - d.r, hy: (d.y1 - d.y0) / 2 - d.r, goals: d.goals ?? [] };
    shells.set(def, s);
  }
  return s;
}

/* ---------- geometry ---------- */
/* the gap of a ball's centre from the surface (negative: into it), and the way out (a unit normal into the arena) */
interface ShellGap {
  gap: number;
  nx: number;
  ny: number;
  nz: number;
  /* (shellPush: the centre once clear) */
  x: number;
  y: number;
  h: number;
}
export const newGap = (): ShellGap => ({ gap: 0, nx: 0, ny: 0, nz: 1, x: 0, y: 0, h: 0 });

/* plan: how far in from the field's edge, and the inward normal */
const P = { u: 0, nx: 0, ny: 0 };
function planAt(S: Shell, x: number, y: number) {
  const dx = x - S.cx, dy = y - S.cy, sx = dx < 0 ? -1 : 1, sy = dy < 0 ? -1 : 1;
  const qx = Math.abs(dx) - S.hx, qy = Math.abs(dy) - S.hy;
  if (qx > 0 && qy > 0) {
    const d = Math.hypot(qx, qy);
    P.u = S.r - d;
    P.nx = (-sx * qx) / d;
    P.ny = (-sy * qy) / d;
  } else if (qx > qy) {
    P.u = S.r - qx;
    P.nx = -sx;
    P.ny = 0;
  } else {
    P.u = S.r - qy;
    P.nx = 0;
    P.ny = -sy;
  }
  return P;
}
/* the profile's height at u in from the wall, on the floor's quarter pipe (0 past it); for drawing */
export function curveH(S: Pick<ShellDef, 'lo'>, u: number) {
  if (u >= S.lo) return 0;
  const d = S.lo - Math.max(0, u);
  return S.lo - Math.sqrt(Math.max(0, S.lo * S.lo - d * d));
}

const C = { gap: 0, nu: 0, nh: 0 };
/* the cross-section: a box u ≥ r, r ≤ height ≤ h − r with its two wall-side corners rounded */
function crossGap(S: Shell, u: number, h: number, r: number) {
  const lo = S.lo, hi = S.hi, H = S.h;
  if (u < lo && h < lo) {
    const du = u - lo, dh = h - lo, d = Math.hypot(du, dh);
    if (d < 1e-9) {
      C.gap = lo - r;
      C.nu = 0;
      C.nh = 1;
    } else {
      C.gap = lo - r - d;
      C.nu = -du / d;
      C.nh = -dh / d;
    }
    return;
  }
  if (u < hi && h > H - hi) {
    const du = u - hi, dh = h - (H - hi), d = Math.hypot(du, dh);
    if (d < 1e-9) {
      C.gap = hi - r;
      C.nu = 0;
      C.nh = -1;
    } else {
      C.gap = hi - r - d;
      C.nu = -du / d;
      C.nh = -dh / d;
    }
    return;
  }
  C.gap = u - r;
  C.nu = 1;
  C.nh = 0;
  if (h - r < C.gap) {
    C.gap = h - r;
    C.nu = 0;
    C.nh = 1;
  }
  if (H - r - h < C.gap) {
    C.gap = H - r - h;
    C.nu = 0;
    C.nh = -1;
  }
}

/* the gap and the way out at a ball's centre (x, y, height h), radius r: the arena or a goal box, whichever is freer */
export function gapAt(S: Shell, x: number, y: number, h: number, r: number, o: ShellGap) {
  const p = planAt(S, x, y);
  crossGap(S, p.u, h, r);
  o.gap = C.gap;
  o.nx = C.nu * p.nx;
  o.ny = C.nu * p.ny;
  o.nz = C.nh;
  for (const g of S.goals) {
    if (g.round) {
      roundGoalGap(S, g, x, y, h, r, R0);
      if (R0.gap > o.gap) {
        o.gap = R0.gap;
        o.nx = R0.nx;
        o.ny = R0.ny;
        o.nz = R0.nz;
      }
      continue;
    }
    /* (inside distances to each face of the box shrunk by r: the least is the gap) */
    let gg = x - (g.x0 + r), nx = 1, ny = 0, nz = 0;
    const f = (d: number, ax: number, ay: number, az: number) => {
      if (d < gg) {
        gg = d;
        nx = ax;
        ny = ay;
        nz = az;
      }
    };
    f(g.x1 - r - x, -1, 0, 0);
    f(y - (g.y0 + r), 0, 1, 0);
    f(g.y1 - r - y, 0, -1, 0);
    f(h - r, 0, 0, 1);
    f(g.h - r - h, 0, 0, -1);
    if (gg > o.gap) {
      o.gap = gg;
      o.nx = nx;
      o.ny = ny;
      o.nz = nz;
    }
  }
  return o;
}

/* A rounded goal (ShellGoal.round): a box with every inside edge and corner rounded to `round`, its side that opens onto
   the field pushed out by that much so that side stays square (the field takes over there). The gap is the box's
   rounded signed distance less the ball's radius; the way out is that distance's slope, into the box. */
const R0 = { gap: 0, nx: 0, ny: 0, nz: 1 };
function roundGoalGap(S: Pick<Shell, 'cx' | 'cy'>, g: ShellGoal, x: number, y: number, h: number, r: number, o: { gap: number; nx: number; ny: number; nz: number }) {
  const k = g.round ?? 0;
  let x0 = g.x0, x1 = g.x1, y0 = g.y0, y1 = g.y1;
  /* (the open side: the one nearest the field's middle) */
  const gx = (g.x0 + g.x1) / 2, gy = (g.y0 + g.y1) / 2;
  if (Math.abs(gx - S.cx) * (y1 - y0) >= Math.abs(gy - S.cy) * (x1 - x0)) {
    if (gx < S.cx) x1 += k;
    else x0 -= k;
  } else if (gy < S.cy) y1 += k;
  else y0 -= k;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = g.h / 2;
  const px = x - cx, py = y - cy, pz = h - cz;
  const qx = Math.abs(px) - ((x1 - x0) / 2 - k), qy = Math.abs(py) - ((y1 - y0) / 2 - k), qz = Math.abs(pz) - (g.h / 2 - k);
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0), out = Math.hypot(ox, oy, oz);
  if (out > 1e-9) {
    /* (in a rounded edge or corner, or outside) */
    o.gap = k - out - r;
    o.nx = (-Math.sign(px) * ox) / out;
    o.ny = (-Math.sign(py) * oy) / out;
    o.nz = (-Math.sign(pz) * oz) / out;
  } else {
    /* (facing a flat face: the nearest) */
    const m = Math.max(qx, qy, qz);
    o.gap = k - m - r;
    o.nx = o.ny = o.nz = 0;
    if (m === qz) o.nz = pz < 0 ? 1 : -1;
    else if (m === qx) o.nx = px < 0 ? 1 : -1;
    else o.ny = py < 0 ? 1 : -1;
  }
  return o;
}

/* The move keys' wish (wx, wy: plan, unit or 0) on a surface with normal n, as a direction along it (written to out,
   unit or 0). On the curves and walls, toward the wall is up it, away is down, sideways runs along it, so holding one
   way carries you floor → wall → ceiling. On the ceiling (facing down) the keys work in plan, as on the floor. */
export function surfaceWish(n: ShellGap, wx: number, wy: number, out: [number, number, number]) {
  out[0] = out[1] = out[2] = 0;
  if (!wx && !wy) return out;
  const a = Math.hypot(n.nx, n.ny);
  if (n.nz < -0.7 || a < 1e-6) {
    /* in plan, along the surface */
    const d = wx * n.nx + wy * n.ny;
    out[0] = wx - d * n.nx;
    out[1] = wy - d * n.ny;
    out[2] = -d * n.nz;
  } else {
    const px = n.nx / a, py = n.ny / a;
    /* up the profile (toward the wall, then up, then over) and along the wall */
    const tcx = -n.nz * px, tcy = -n.nz * py, tcz = a;
    const tax = -py, tay = px;
    const toward = -(wx * px + wy * py), side = wx * tax + wy * tay;
    out[0] = toward * tcx + side * tax;
    out[1] = toward * tcy + side * tay;
    out[2] = toward * tcz;
  }
  const l = Math.hypot(out[0], out[1], out[2]);
  if (l < 1e-9) out[0] = out[1] = out[2] = 0;
  else {
    out[0] /= l;
    out[1] /= l;
    out[2] /= l;
  }
  return out;
}

/* tuning, the push clear of the surface, the move's inputs and the snapshot's block (pure: moved from shell.ts, delete-patch-a2) */
/* ---------- tuning ---------- */
export const SHELL = {
  /* players fall at this in the arena (tiles/s²): a hop to about 0.9 tiles, the ceiling's 11 tiles in under a second */
  gravity: 20,
  /* sticking to a wall or the ceiling: at this speed or more (tiles/s), or while boosting */
  stick: 3.5,
  /* on a surface facing down (the ceiling and the top of its curve) */
  stickDown: 5,
  /* while you stick: this share of gravity along the surface, and a pull into it (tiles/s²) */
  wallGrav: 0.5,
  stickPull: 6,
  /* drag on walls and the ceiling (planck's, per second); in the air the usual 0.05 */
  surfDrag: 0.25,
  /* pushing off a wall or the ceiling: this along its normal (tiles/s) */
  jump: 7,
  /* Boost in the air: thrust (tiles/s²), up to this speed along it; with Jump held it angles up this far (radians),
     straight up with no move key */
  airThrust: 32,
  airCap: 13,
  upAngle: Math.PI / 3,
  /* a touch shallower than this share of the speed rolls along; steeper bounces */
  slide: 0.5,
  /* players: walls give back this much of a hit (the floor nothing, as landing always has) */
  wallBounce: 0.2,
  maxSpeed: 26,
} as const;
export interface ShellMove {
  /* gravity (tiles/s²) */
  g: number;
  /* the floor gives back this share of a landing faster than floorMin; walls and the ceiling wallE */
  floorE: number;
  floorMin: number;
  wallE: number;
  /* sticking this tick (a wall or the ceiling: fast enough or boosting, and not just pushed off) */
  stickNow?: (nz: number, speed: number) => boolean;
}
/* ---------- the snapshot's block ---------- */
/* (id u8, sf u8, z f32, vz f32) for every ball in a game on an arena map, the big ball (PUCK_ID) too */
export const SNAP_SHELL_MARK = 0xb9;
export function readShellBlock(bytes: Uint8Array | undefined): Map<number, { sf: number; z: number; vz: number }> {
  const m = new Map<number, { sf: number; z: number; vz: number }>();
  if (!bytes) return m;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let o = 0; o + 10 <= bytes.length; o += 10) m.set(v.getUint8(o), { sf: v.getUint8(o + 1), z: v.getFloat32(o + 2, true), vz: v.getFloat32(o + 6, true) });
  return m;
}
