/* portal-sit on the page: your own trip onto a portal exit another ball covers completely is
   drawn where the room puts you, beside the exit, not on its middle. The room's rule is server-rs/src/portalsit.rs; this
   is its guess with what the page knows (the tiles, the map's features and the balls it draws), the same sides in the
   same order, the same spot and the same speed (portal-sit-2: no speed toward the sitter). The room says which maps it
   places such a trip on at all (RoomInfo sit 2 only where its sit_map_ok holds: no layers, gravity, pieces, Jump, ramps,
   rally balls, cannons, egg, objects; client.ts asks first). Where the page still can't know the room's answer (holes,
   drawn walls, moving things: sitPlain) it guesses the exit's middle as before and the next snapshot corrects it.
   Plain doubles: + - * and compares, as the room. */
import { gateTouch } from '../../shared/hazards';
import { isDiagChar, isSolidChar, type ParsedMap } from '../../shared/map';
import { KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP } from '../../shared/constants';

const SIT_GAP = 0.05;
/* tiles a ball can't come out on (the room's solid_at_z with end zones, one-way walls, and ' ' '*' 'G' 'd' 'D') */
const BLOCK_CHARS = new Set([' ', '*', 'G', 'd', 'D', 'E', 'W', 'N', 'S', 'L', 'H', 'C', 'M']);
/* features a ball may come out on (the room's plain floor ones; a gate only where its shape misses the ball) */
const FLOOR_FEATS = new Set(['spawn', 'speed', 'endzone', 'exit', 'checkpoint']);
/* map keys whose things the page doesn't see as the room's sit_clear does (holes, drawn walls, moving bodies), on a
   map the room may still say sit 2 for: no guess */
const NOT_PLAIN = ['objects', 'contraptions', 'tracks', 'traps', 'rallyBall', 'terrain', 'shell', 'tilt', 'pieceOpts', 'shapes', 'drawn', 'holes', 'mini', 'sumo', 'race', 'script'] as const;

/* the four sides tried, in order, for a ball that went in along (ax, ay) (y grows down): portalsit.rs sit_sides */
function sitSides(ax: number, ay: number): [number, number][] {
  const up: [number, number] = [0, -1], down: [number, number] = [0, 1], left: [number, number] = [-1, 0], right: [number, number] = [1, 0];
  if (Math.abs(ax) > Math.abs(ay)) {
    const [m, o] = ax > 0 ? [right, left] : [left, right];
    return ay > 0 ? [m, down, up, o] : [m, up, down, o];
  }
  if (ay !== 0) {
    const [m, o] = ay > 0 ? [down, up] : [up, down];
    return ax > 0 ? [m, right, left, o] : [m, left, right, o];
  }
  return [up, left, right, down];
}

/* the speed kept coming out on side (ux, uy): its part toward the sitter dropped (portalsit.rs sit_speed) */
export function sitSpeed(vx: number, vy: number, ux: number, uy: number): [number, number] {
  const along = vx * ux + vy * uy;
  return along >= 0 ? [vx, vy] : [vx - along * ux, vy - along * uy];
}

export interface SitBall { id: number; x: number; y: number; r: number }

/* a map the guess is made on, beyond the room's word (RoomInfo sit): what the page can't see as the room does */
function sitPlain(map: ParsedMap): boolean {
  if (map.objFeats || map.drawn?.length || map.wallPieces?.length) return false;
  const def = map.def as unknown as Record<string, unknown>;
  return !NOT_PLAIN.some((k) => def[k] !== undefined && def[k] !== null && !(Array.isArray(def[k]) && (def[k] as unknown[]).length === 0));
}

function clear(map: ParsedMap, x: number, y: number, r: number, exit: number | undefined, balls: SitBall[], me: number, bombTrigger: number, gateInset: number): boolean {
  if (x - r < 0 || y - r < 0 || x + r > map.w || y + r > map.h) return false;
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) {
    for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
      const nx = Math.max(cx, Math.min(x, cx + 1)), ny = Math.max(cy, Math.min(y, cy + 1));
      if ((x - nx) * (x - nx) + (y - ny) * (y - ny) >= r * r) continue;
      const c = map.grid[cy]?.[cx];
      if (c === undefined || isSolidChar(c) || isDiagChar(c) || BLOCK_CHARS.has(c)) return false;
      for (const fi of map.byCell[cy * map.w + cx] ?? []) {
        if (fi === exit) continue;
        const f = map.features[fi];
        /* (a gate fills its tile but a diagonal one, which only its triangle: the room's gate_touch, its phys.gate_inset) */
        if (f.type === 'gate' ? gateTouch(x, y, r, f.x, f.y, f.diag, gateInset) : !FLOOR_FEATS.has(f.type)) return false;
      }
    }
  }
  const fx = Math.floor(x), fy = Math.floor(y), reach = bombTrigger + SIT_GAP;
  for (let ty = fy - 1; ty <= fy + 1; ty++) {
    for (let tx = fx - 1; tx <= fx + 1; tx++) {
      if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) continue;
      for (const fi of map.byCell[ty * map.w + tx] ?? []) {
        const f = map.features[fi];
        if (f.type === 'bomb' && (x - f.cx) * (x - f.cx) + (y - f.cy) * (y - f.cy) < reach * reach) return false;
      }
    }
  }
  for (const b of balls) {
    if (b.id === me) continue;
    const lim = r + b.r + SIT_GAP / 2;
    if ((b.x - x) * (b.x - x) + (b.y - y) * (b.y - y) < lim * lim) return false;
  }
  return true;
}

/* where ball `me` (radius r) comes out of a trip to the exit at (tx, ty) (feature `exit`, if any) going in along
   (ax, ay), the side's axis, the sitter and the side's place in sitSides order (2 and 3: the back sides, portal-sit-2's
   no-tag window); null: the room doesn't place it (`roomSit`, RoomInfo.sit, under 2: a room before portal-sit-2, or a
   map its sit_map_ok keeps out), no ball covers it, every side is blocked, or the page can't tell (the middle, as
   before) */
export function sitGuess(map: ParsedMap, phys: { portalShoveRadius: number; portalRadius: number; bombTrigger: number; gateInset: number }, roomSit: number | undefined, me: number, r: number, tx: number, ty: number, ax: number, ay: number, exit: number | undefined, balls: SitBall[]): [number, number, number, number, number, number] | null {
  if ((roomSit ?? 0) < 2 || !(phys.portalShoveRadius > 0) || !sitPlain(map)) return null;
  const pr = phys.portalRadius;
  const s = balls.find((b) => b.id !== me && b.r > pr && (b.x - tx) * (b.x - tx) + (b.y - ty) * (b.y - ty) <= (b.r - pr) * (b.r - pr));
  if (!s) return null;
  const d = r + s.r + SIT_GAP;
  const sides = sitSides(ax, ay);
  for (let k = 0; k < 4; k++) {
    const [ux, uy] = sides[k];
    const [x, y] = ux !== 0 ? [s.x + ux * d, ty] : [tx, s.y + uy * d];
    if (clear(map, x, y, r, exit, balls, me, phys.bombTrigger, phys.gateInset)) return [x, y, ux, uy, s.id, k];
  }
  return null;
}

/* portal-sit-2's window read from the wire, for any trip the room tells of ('portal' event), so the
   sitter's page and everyone else's keep it too, not only the arrival's: ball `a` went into the portal whose middle is
   (ex, ey) and came out to the exit whose middle is (tx, ty); `a` and `balls` as the snapshot of the trip's tick has
   them (the spot, and the speed sitSpeed left), `pre` the ball in the snapshot before. The sitter's id when the room put
   it beside one on a back side (the 3rd or 4th of sitSides: no tag between the two for 30 ticks), else -1. The side is
   where it sits; its place in the order is read from the speed: on the first two some of the heading points out that
   side and sitSpeed keeps it (left > 0), on the last two none does and what pointed at the sitter is dropped (left 0).
   Left 0: the heading before says which (its speed, or at rest the way from there to the entrance); nothing that way
   before either is a tie: a key held on the trip's tick toward the sitter on that axis (`a.keys`, the snapshot's keys
   byte) leaned the heading away from the side, so it is a back one; else sitSides' own order of the speed kept (the
   heading itself then). At rest both ticks (no speed after the trip nor the tick before: a placement, spawn or
   respawn), the room's heading is the way to the entrance (portalsit.rs portal_sit), so that gives the place. `pre`
   undefined (the tick before not in hand): only a side the speed still points out of (left > 0) is read as front, the
   rest as a window (the safe side). Float32 places. */
export function sitWindowOf(tx: number, ty: number, ex: number, ey: number, pr: number, a: SitBall & { vx: number; vy: number; keys?: number }, pre: { x: number; y: number; vx: number; vy: number } | undefined, balls: SitBall[]): number {
  const E = 1e-3;
  for (const s of balls) {
    if (s.id === a.id || !(s.r > pr) || (s.x - tx) * (s.x - tx) + (s.y - ty) * (s.y - ty) > (s.r - pr) * (s.r - pr) + E) continue;
    const d = a.r + s.r + SIT_GAP;
    let ux = 0, uy = 0;
    if (Math.abs(a.y - ty) < E && Math.abs(Math.abs(a.x - s.x) - d) < E) ux = a.x > s.x ? 1 : -1;
    else if (Math.abs(a.x - tx) < E && Math.abs(Math.abs(a.y - s.y) - d) < E) uy = a.y > s.y ? 1 : -1;
    else continue;
    const left = a.vx * ux + a.vy * uy;
    const [hx, hy] = !pre ? [NaN, NaN] : pre.vx !== 0 || pre.vy !== 0 ? [pre.vx, pre.vy] : [ex - pre.x, ey - pre.y];
    const before = hx * ux + hy * uy;
    const place = (vx: number, vy: number) => sitSides(vx, vy).findIndex(([x, y]) => x === ux && y === uy);
    if (a.vx === 0 && a.vy === 0 && pre && pre.vx === 0 && pre.vy === 0) return place(hx, hy) >= 2 ? s.id : -1;
    /* (a tie with a key toward the sitter on the side's axis: P3-A) */
    const toward = ux > 0 ? KEY_LEFT : ux < 0 ? KEY_RIGHT : uy > 0 ? KEY_UP : KEY_DOWN;
    /* (left < 0: something after the trip moved it, the heading before decides) */
    const back = left > 0 ? false : left < 0 ? (pre ? place(hx, hy) >= 2 : true) : before === 0 ? ((a.keys ?? 0) & toward) !== 0 || place(a.vx, a.vy) >= 2 : true;
    return back ? s.id : -1;
  }
  return -1;
}

/* the same window read from the first snapshot after the trip's own, `k` ticks on. The sitter: a ball still about covering the exit (it may have
   rolled) within 2 tiles of the arrival (farther, the room's window is over too: -1). Front (no window, -1) only when
   it reads for sure: the arrival is on one side's axis, moves out of that side faster than k ticks of keys (`acc`, the
   speed one tick of a key adds) could have made from nothing, and is just where that speed would have taken it from
   the spot in k ticks along and across (so no bump in between); k over 3, or anything else: the window (the safe side:
   a late guess, never a wrong one). */
export function sitWindowAfter(tx: number, ty: number, pr: number, k: number, acc: number, a: SitBall & { vx: number; vy: number }, balls: (SitBall & { vx: number; vy: number })[]): number {
  for (const s of balls) {
    if (s.id === a.id || !(s.r > pr)) continue;
    const c = s.r - pr + 0.25;
    if ((s.x - tx) * (s.x - tx) + (s.y - ty) * (s.y - ty) > c * c) continue;
    const dx = a.x - s.x, dy = a.y - s.y;
    if (dx * dx + dy * dy > 4) continue;
    if (k < 1 || k > 3 || Math.abs(Math.abs(dx) - Math.abs(dy)) < 0.3) return s.id;
    const [ux, uy] = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
    const left = a.vx * ux + a.vy * uy, sv = s.vx * ux + s.vy * uy;
    const along = dx * ux + dy * uy, across = ux !== 0 ? a.y - ty : a.x - tx, va = ux !== 0 ? a.vy : a.vx;
    const tol = Math.min(0.03, 0.004 + (k * k * (acc + 0.02 * (Math.abs(left) + Math.abs(va) + Math.abs(sv)))) / 60);
    const sure = left > 2 * k * acc + 0.05 && Math.abs(along - (a.r + s.r + SIT_GAP + (k * (left - sv)) / 60)) < tol && Math.abs(across - (k * va) / 60) < tol;
    return sure ? -1 : s.id;
  }
  return -1;
}
