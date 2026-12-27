/* Wisp (shared/minis/groupI.ts): the spirit everyone chases. Its motion is pure math on the tile grid, worked out on
 the server only (server/minis/groupI.ts) and sent in the snapshot's tagged block SNAP_WISP_MARK; the browser draws it
 between those samples (game/minis/groupI.ts). It's no physics body: balls pass through it, and a touch catches it.

 How it moves, each tick (wispStep):
 - Looks around in 24 directions. Each one scores how far it can go before a wall (more room is better), how close
   the balls (where they'll be a moment from now) would be after a short dash that way (further is better), keeping
   its heading (smooth turns), and, while it jinks, a push to one side.
 - Cruises when nobody is near, flees faster when someone is (a little faster after each catch), and bursts when
   cornered: little room ahead and a ball close.
 - Slides along walls (the part of its speed into the wall is dropped).
 - Pinned (a ball close, little room) for PIN ticks: it slips through a thin wall (up to SLIP_THICK tiles) for a moment,
   if one has floor behind it. Still pinned a while later with no thin wall near, it fades and comes back somewhere
   clear, so it can never be held in a corner for good.
 - It tires: about 4 s of hard flight and it's winded, slow for a moment (WISP.stamina, winded, slow), so a long
   chase pays off even alone.
 - Everything random comes from its own seed (WispState.rng), so the same seed and the same balls give the same path. */
import { isDiagChar, isSolidChar } from '../map';

export const WISP = {
  /* its body, for walls (tiles) */
  r: 0.3,
  /* a ball's centre this close catches it (ball radius 0.475 plus a little glow) */
  reach: 0.475 + 0.42,
  /* speeds (tiles/s): wandering, fleeing, cornered; balls top out at 6.25 an axis */
  cruise: 3,
  flee: 5,
  burst: 7.2,
  /* faster after each catch, up to `levels` catches */
  perCatch: 0.15,
  levels: 8,
  /* how quickly it changes speed (tiles/s²) */
  accel: 14,
  /* balls further than this don't worry it */
  sense: 9,
  /* how far ahead it looks (tiles) */
  look: 5,
  /* after a catch it's gone this long, then shows up away from everyone (ticks) */
  hide: 90,
  /* pinned this long: it slips through a thin wall, for SLIP ticks, at most every SLIP_CD */
  pin: 45,
  slip: 36,
  slipCd: 240,
  slipThick: 2,
  /* pinned this long with no thin wall to slip through: it fades and comes back (gone FADE ticks) */
  stuck: 150,
  fade: 36,
  /* it tires: fleeing fast fills `tire` by 1 over `stamina` ticks; full, it's winded for `winded` ticks at `slow`,
     then starts fresh. Resting (nobody near) empties it twice as fast. */
  stamina: 240,
  winded: 75,
  slow: 2.6,
  /* floating height over the floor (tiles) and its bob */
  z: 0.75,
  bob: 0.14,
} as const;

type Grid = { grid: string[][]; w: number; h: number };

/* is this point inside a wall (square walls, the corner pieces, off the map, the void) */
function solidPoint(m: Grid, x: number, y: number) {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= m.w || cy >= m.h) return true;
  const c = m.grid[cy]?.[cx];
  if (c === undefined || c === ' ' || isSolidChar(c)) return true;
  if (!isDiagChar(c)) return false;
  const fx = x - cx, fy = y - cy;
  /* the solid half of a corner piece (map.ts tileOutline): 7 top-left, 9 top-right, 1 bottom-left, 3 bottom-right */
  switch (c) {
    case '7': return fx + fy < 1;
    case '9': return fy < fx;
    case '1': return fy > fx;
    case '3': return fx + fy > 1;
  }
  return false;
}

const RING = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)] as const);
/* does a body of radius r at (x, y) touch a wall */
export function blocked(m: Grid, x: number, y: number, r: number = WISP.r) {
  if (solidPoint(m, x, y)) return true;
  for (const [dx, dy] of RING) if (solidPoint(m, x + dx * r, y + dy * r)) return true;
  return false;
}

/* its floating height at a tick (the browser's bob; no wire) */
export const wispZ = (tick: number) => WISP.z + Math.sin(tick * 0.09) * WISP.bob;

/* ---------- the snapshot block (protocol tagged block SNAP_WISP_MARK) ----------
   x, y, vx, vy (f32), flags (u8: 1 gone, 2 slipping, 4 fading rather than caught, 8 winded), level (u8), catches (u16), and while
   gone the ticks until it shows again at x, y (u8, capped at 255). 21 bytes. */
export const SNAP_WISP_MARK = 0xbe;
export const WF_GONE = 1, WF_SLIP = 2, WF_FADE = 4;
export interface WispSnap { x: number; y: number; vx: number; vy: number; flags: number; level: number; n: number; back: number }
export function readWispBlock(b: Uint8Array | undefined): WispSnap | null {
  if (!b || b.length < 21) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { x: v.getFloat32(0, true), y: v.getFloat32(4, true), vx: v.getFloat32(8, true), vy: v.getFloat32(12, true), flags: v.getUint8(16), level: v.getUint8(17), n: v.getUint16(18, true), back: b[20] };
}
