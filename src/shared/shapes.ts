import type { MapDef } from './map';
import { ruleValue, SHAPE_RULE_NAMES, type Rules } from './rules';
import { boxyOn } from './boxy';

const SHAPE_NAMES = SHAPE_RULE_NAMES;
export const SHAPE_BALL = 0, SHAPE_CUBE = 1, SHAPE_FOOTBALL = 2;
const SHAPE_COUNT = SHAPE_NAMES.length;
/* Box movement (shared/boxy.ts): the Cube's outline on a body that never turns (physics.ts shapeFixtures), past the
   rule's picks so the shape rule never offers it */
export const SHAPE_BOX = SHAPE_COUNT;
/* angular drag on a shaped ball (planck's angularDamping, per second); a ball keeps PHYS.angularDamping */
export const SHAPE_SPIN_DAMP = 1.6;

type Pt = readonly [number, number];
interface ShapeDef {
  /* the outline, counter-clockwise on screen (y down), in units of the ball's radius */
  outline: readonly Pt[];
  /* convex pieces for the physics (each at most 8 points), together exactly the outline */
  parts: readonly (readonly Pt[])[];
  /* the farthest point from the middle, in radii */
  reach: number;
  /* 3D: how tall it stands, in radii (the football is turned, so its height is its width) */
  tall: number;
}

const area = (p: readonly Pt[]) => {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length];
    s += x0 * y1 - x1 * y0;
  }
  return Math.abs(s) / 2;
};
/* scale pieces so they add up to a ball's area (π, in radii) */
function def(outline: Pt[], parts: Pt[][], tall: number): ShapeDef {
  const k = Math.sqrt(Math.PI / parts.reduce((s, p) => s + area(p), 0));
  const sc = (p: Pt[]) => p.map(([x, y]) => [x * k, y * k] as const);
  const o = sc(outline);
  return { outline: o, parts: parts.map(sc), reach: Math.max(...o.map(([x, y]) => Math.hypot(x, y))), tall: tall * k };
}
const ring = (n: number, r: (i: number) => number, a0: number) => Array.from({ length: n }, (_, i): Pt => {
  const a = a0 + (i * 2 * Math.PI) / n;
  return [Math.cos(a) * r(i), Math.sin(a) * r(i)];
});

function cube(): ShapeDef {
  const sq: Pt[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  return def(sq, [sq], 2);
}
/* an original oval egg, pointed at both ends: y = ±b (1 - (x/a)²), sampled every 30° (12 points, all convex) */
function football(): ShapeDef {
  const a = 1.42, b = a / 1.65;
  const pts: Pt[] = [];
  for (let i = 0; i < 12; i++) {
    const t = (i * Math.PI) / 6;
    pts.push([a * Math.cos(t), -b * Math.sin(t) * Math.abs(Math.sin(t))]);
  }
  /* (two halves, split across the middle: 7 points each) */
  const right = [9, 10, 11, 0, 1, 2, 3].map((i) => pts[i]), left = [3, 4, 5, 6, 7, 8, 9].map((i) => pts[i]);
  return def(pts, [right, left], b * 2);
}
function triangle(): ShapeDef {
  const t = ring(3, () => 1, -Math.PI / 2);
  return def(t, [t], 1.25);
}
/* five points, inner radius half the outer: a fat star, its pieces five kites from the middle */
function star(): ShapeDef {
  const o = ring(10, (i) => (i % 2 ? 0.5 : 1), -Math.PI / 2);
  const parts: Pt[][] = [];
  for (let i = 0; i < 10; i += 2) parts.push([[0, 0], o[(i + 9) % 10], o[i], o[i + 1]]);
  return def(o, parts, 0.95);
}

export const SHAPES: readonly ShapeDef[] = [
  { outline: [], parts: [], reach: 1, tall: 2 },
  cube(),
  football(),
  triangle(),
  star(),
  /* (SHAPE_BOX: the cube's) */
  cube(),
];

/* The shape everyone plays in this game: the host's pick, except in the mini-games and arenas with a ceiling (which
   keep their ball). Public games pass no rules: always the ball. */
/* (Box movement on a gravity map, shared/boxy.ts boxyOn: the box, public games too when the map has it) */
export function shapeFor(rules: Rules | undefined, def: Pick<MapDef, 'mode' | 'shell'> & Partial<Pick<MapDef, 'gravity' | 'gravityStyle'>> | null | undefined): number {
  if (boxyOn(rules, def)) return SHAPE_BOX;
  const v = ruleValue(rules, 'shape');
  if (!v || v >= SHAPE_COUNT || !def || def.mode === 'mini' || def.shell) return SHAPE_BALL;
  return v;
}

/* ---------- the snapshot's block (tagged block SNAP_SHAPE_MARK) ---------- */
const SNAP_SHAPE_MARK = 0xbd;
const TURN = 65536 / (2 * Math.PI);
const angleOfWire = (n: number) => {
  const a = n / TURN;
  return a > Math.PI ? a - 2 * Math.PI : a;
};
function readShapeBlock(body: Uint8Array | undefined): { shape: number; angles: Map<number, number> } | null {
  if (!body || !body.length) return null;
  const angles = new Map<number, number>();
  for (let o = 1; o + 2 < body.length; o += 3) angles.set(body[o], angleOfWire(body[o + 1] | (body[o + 2] << 8)));
  return { shape: body[0], angles };
}
/* the block onto the snapshot's balls (BallSnap.sh, .a), for drawing and replays */
export function shapeOntoBalls(tags: Map<number, Uint8Array> | undefined, balls: readonly { id: number; sh?: number; a?: number }[]) {
  const s = readShapeBlock(tags?.get(SNAP_SHAPE_MARK));
  if (!s) return;
  for (const b of balls) {
    const a = s.angles.get(b.id);
    if (a === undefined) continue;
    b.sh = s.shape;
    b.a = a;
  }
}
/* an angle between two, the short way round */
export function lerpAngle(a: number, b: number, t: number) {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  else if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}
