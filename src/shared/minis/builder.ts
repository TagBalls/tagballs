
/* the kit: name, width, height, mass (buildpieces.rs KINDS) */
export const BUILD_KINDS = [
  { id: 'short', w: 2.0, h: 0.3, mass: 0.85 },
  { id: 'long', w: 4.0, h: 0.3, mass: 1.7 },
  { id: 'crate', w: 0.9, h: 0.9, mass: 1.4 },
  { id: 'bigcrate', w: 1.8, h: 1.8, mass: 4.6 },
] as const;
/* the preset 8a plays (builder.rs PRESET = CALM): cast time in ticks, range in tiles, casts a run, standing pieces,
   joints in the room, joints at one point, joints on one piece, a piece's life in ticks */
export const BUILD_PRESET = { cast: 72, range: 7, casts: 12, standing: 12, joints: 12, atPoint: 2, perPiece: 2, life: 45 * 60 } as const;
const BUILD_RING = 2;
const BUILD_BALL_GAP = 1;
const BUILD_PIN_REACH = 0.25;
/* turning: 5° a step (the room snaps to it) */
export const BUILD_TURN = 5;
export const BUILD_PINS_MAX = 2;

/* the pins (design 4.2): colour and icon, the same on the bar and on a placed pin; 8a has Bolt only. Okabe-Ito colours,
   and each its own shape, so colour is never the only cue */
export const BUILD_PINS = { bolt: { name: 'Bolt', color: '#0072B2', icon: 'square' } } as const;

/* the room's angle for a cast message's degrees (builder.rs builder_msg: snapped to 5°, 0 to 360, in radians) */
export function buildAngle(deg: number): number {
  const d = Math.round((Number.isFinite(deg) ? deg : 0) / 5) * 5;
  return (((d % 360) + 360) % 360) * Math.PI / 180;
}

/* an outline: middle, half sizes, its angle's cos and sin (buildpieces.rs Obb) */
class Obb {
  constructor(readonly cx: number, readonly cy: number, readonly hx: number, readonly hy: number, readonly c: number, readonly s: number) {}
  static of(kind: number, x: number, y: number, a: number, pad: number): Obb {
    const k = BUILD_KINDS[kind % BUILD_KINDS.length];
    return new Obb(x, y, k.w / 2 + pad, k.h / 2 + pad, Math.cos(a), Math.sin(a));
  }
  private local(px: number, py: number): [number, number] {
    const dx = px - this.cx, dy = py - this.cy;
    return [this.c * dx + this.s * dy, -this.s * dx + this.c * dy];
  }
  corners(): [number, number][] {
    const p = (u: number, v: number): [number, number] => [this.cx + this.c * u - this.s * v, this.cy + this.s * u + this.c * v];
    return [p(-this.hx, -this.hy), p(this.hx, -this.hy), p(this.hx, this.hy), p(-this.hx, this.hy)];
  }
  /* the distance from a point (0 inside) */
  dist(px: number, py: number): number {
    const [u, v] = this.local(px, py);
    return Math.hypot(Math.max(Math.abs(u) - this.hx, 0), Math.max(Math.abs(v) - this.hy, 0));
  }
  /* the distance to a box (x0, y0, x1, y1), 0 when they overlap */
  distBox(b: readonly [number, number, number, number]): number {
    if (this.overlapsBox(b)) return 0;
    let d = Infinity;
    for (const [x, y] of [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]]) d = Math.min(d, this.dist(x, y));
    for (const [x, y] of this.corners()) d = Math.min(d, Math.hypot(x - Math.min(Math.max(x, b[0]), b[2]), y - Math.min(Math.max(y, b[1]), b[3])));
    return d;
  }
  aabb(): [number, number, number, number] {
    const ex = Math.abs(this.c) * this.hx + Math.abs(this.s) * this.hy, ey = Math.abs(this.s) * this.hx + Math.abs(this.c) * this.hy;
    return [this.cx - ex, this.cy - ey, this.cx + ex, this.cy + ey];
  }
  private project(ax: [number, number]): [number, number] {
    const m = this.cx * ax[0] + this.cy * ax[1];
    const r = this.hx * Math.abs(this.c * ax[0] + this.s * ax[1]) + this.hy * Math.abs(-this.s * ax[0] + this.c * ax[1]);
    return [m - r, m + r];
  }
  /* separating axes */
  overlaps(o: Obb): boolean {
    for (const ax of [[this.c, this.s], [-this.s, this.c], [o.c, o.s], [-o.s, o.c]] as [number, number][]) {
      const [a0, a1] = this.project(ax), [b0, b1] = o.project(ax);
      if (a1 <= b0 || b1 <= a0) return false;
    }
    return true;
  }
  overlapsBox(b: readonly [number, number, number, number]): boolean {
    return this.overlaps(new Obb((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, (b[2] - b[0]) / 2, (b[3] - b[1]) / 2, 1, 0));
  }
}

/* a solid tile for building (buildpieces.rs bp_solid: mapgrid.rs is_solid, and the diagonals; outside the map solid) */
const CHARS = new WeakMap<readonly string[], string[][]>();
const SOLID = new Set(['#', '=', '~', '&', '$', '+', '¦', '£', '¢', '¥', '¿', '©', '1', '3', '7', '9']);
function buildSolid(tiles: readonly string[], w: number, h: number, x: number, y: number): boolean {
  if (x < 0 || y < 0 || y >= h || x >= w) return true;
  let rows = CHARS.get(tiles);
  if (!rows) CHARS.set(tiles, (rows = tiles.map((r) => [...r])));
  return SOLID.has(rows[y]?.[x] ?? '#');
}

/* what the check reads: the map, the run's state, the balls and the pieces as they stand */
export interface BuildWorld {
  tiles: readonly string[];
  w: number;
  h: number;
  /* casts left this run, building paused by the guard, in the Builder's wait after a pop */
  castsLeft: number;
  paused: boolean;
  waiting?: boolean;
  /* the Builder's ball (null: popped or not on the field) */
  me: { x: number; y: number } | null;
  /* every ball on the field and alive: middle and radius */
  balls: { x: number; y: number; r: number }[];
  /* every spawn's middle (teams 1 to 4), prizes' middles, exits and no-build boxes (x0, y0, x1, y1) */
  spawns: { x: number; y: number }[];
  prizes: { x: number; y: number }[];
  exits: [number, number, number, number][];
  nobuild: [number, number, number, number][];
  /* the pieces as they stand, and the joints (welds) with the world point they were made at */
  pieces: { slot: number; kind: number; x: number; y: number; a: number }[];
  joints: { a: number; b: number; x: number; y: number }[];
}
type BuildHold = { ground: true } | { piece: number };
export type BuildAnswer = { ok: true; holds: BuildHold[] } | { ok: false; why: string };

const groundNear = (w: BuildWorld, x: number, y: number, reach: number) =>
  [[0, 0], [reach, 0], [-reach, 0], [0, reach], [0, -reach]].some(([dx, dy]) => buildSolid(w.tiles, w.w, w.h, Math.floor(x + dx), Math.floor(y + dy)));
const hitsWall = (w: BuildWorld, o: Obb) => {
  const bb = o.aabb();
  for (let y = Math.floor(bb[1]); y <= Math.floor(bb[3]); y++)
    for (let x = Math.floor(bb[0]); x <= Math.floor(bb[2]); x++) if (buildSolid(w.tiles, w.w, w.h, x, y) && o.overlapsBox([x, y, x + 1, y + 1])) return true;
  return false;
};

/* the cast check (builder.rs builder_check, at the cast's start): kind, x, y, a (radians, as buildAngle gives), pins */
export function buildCheck(w: BuildWorld, kind: number, x: number, y: number, a: number, pins: readonly [number, number][]): BuildAnswer {
  const no = (why: string): BuildAnswer => ({ ok: false, why });
  if (!(kind >= 0 && kind < BUILD_KINDS.length) || pins.length > BUILD_PINS_MAX) return no('Can\'t build that');
  if (w.castsLeft <= 0) return no('Out of casts this run');
  if (w.paused) return no('Too much moving. Building waits.');
  if (w.waiting) return no('Wait a moment');
  if (!(x >= 0 && y >= 0 && x < w.w && y < w.h)) return no('Off the map');
  if (!w.me) return no('Wait a moment');
  if (Math.hypot(x - w.me.x, y - w.me.y) > BUILD_PRESET.range) return no('Out of reach');
  const o = Obb.of(kind, x, y, a, -0.02);
  if (hitsWall(w, o)) return no('Hits a wall');
  for (const b of w.balls) if (o.dist(b.x, b.y) <= b.r + BUILD_BALL_GAP) return no('Too close to a ball');
  for (const s of w.spawns) if (o.dist(s.x, s.y) < BUILD_RING) return no('Too close to a spawn');
  for (const p of w.prizes) if (o.dist(p.x, p.y) < BUILD_RING) return no('Too close to a prize');
  for (const e of w.exits) if (o.distBox(e) < BUILD_RING) return no('Too close to the exit');
  for (const e of w.nobuild) if (o.distBox(e) < BUILD_RING) return no('Can\'t build here');
  /* (each pin: inside the outline, on ground or a piece) */
  const holds: BuildHold[] = [];
  const pad = Obb.of(kind, x, y, a, 0.05);
  for (const [px, py] of pins) {
    if (pad.dist(px, py) > 0) return no('Pin it on the piece');
    const on = w.pieces.find((q) => Obb.of(q.kind, q.x, q.y, q.a, 0.15).dist(px, py) === 0);
    if (on) holds.push({ piece: on.slot });
    else if (groundNear(w, px, py, BUILD_PIN_REACH)) holds.push({ ground: true });
    else return no('Pin needs ground or a piece');
  }
  /* (no piece overlapped but the ones its pins hold) */
  const held = (s: number) => holds.some((h) => 'piece' in h && h.piece === s);
  for (const q of w.pieces) if (!held(q.slot) && o.overlaps(Obb.of(q.kind, q.x, q.y, q.a, 0))) return no('Hits a piece');
  /* (the joint caps: welds only; a Bolt to the ground makes no joint) */
  const welds = holds.map((h, i) => ('piece' in h ? { s: h.piece, x: pins[i][0], y: pins[i][1] } : null)).filter((v): v is { s: number; x: number; y: number } => !!v);
  if (w.joints.length + welds.length > BUILD_PRESET.joints) return no(`${BUILD_PRESET.joints} joints in the room`);
  for (const { s, x: px, y: py } of welds) {
    if (w.joints.filter((j) => Math.hypot(j.x - px, j.y - py) <= 0.25).length + 1 > BUILD_PRESET.atPoint) return no(`This point holds ${BUILD_PRESET.atPoint} joints`);
    if (w.joints.filter((j) => j.a === s || j.b === s).length + 1 > BUILD_PRESET.perPiece) return no(`This piece holds ${BUILD_PRESET.perPiece} joints`);
  }
  return { ok: true, holds };
}

/* the mode's data on the wire (builder.rs builder_data) */
export interface BuilderData {
  b: number[];
  r: number;
  n: number;
  /* 0 before the first run, 1 head start, 2 the run, 3 results */
  ph: 0 | 1 | 2 | 3;
  until: number;
  c: string;
  cl: number;
  h: number[];
  home: [number, number][];
  w: 0 | 1;
  u: number[];
  bot: 0 | 1;
  /* each piece: slot, kind, static, rest x, y, angle */
  p: [number, number, number, number, number, number][];
  /* the cast in progress: slot, kind, x, y, angle, ends (tick) */
  cast: [number, number, number, number, number, number] | null;
  /* the run's results: id, place (0: not home; the Builder's row is place 0 too), points */
  res: [number, number, number][];
}
/* a build event (builder.rs bev): k 'build' and e what happened */
export type BuildEvent =
  | { k: 'build'; e: 'run'; r: number; n: number; by: number }
  | { k: 'build'; e: 'cast'; s: number; kind: number; x: number; y: number; a: number; p: [number, number][]; end: number; by: number }
  | { k: 'build'; e: 'piece'; s: number; kind: number; x: number; y: number; a: number; st: 0 | 1; by: number }
  | { k: 'build'; e: 'joint'; a: number; b: number; x: number; y: number }
  | { k: 'build'; e: 'gone'; s: number; why: string }
  | { k: 'build'; e: 'cancel'; s: number; why: string }
  | { k: 'build'; e: 'no'; why: string }
  | { k: 'build'; e: 'prize'; id: number }
  | { k: 'build'; e: 'home'; id: number; place: number; pts: number }
  | { k: 'build'; e: 'unstick'; id: number };
