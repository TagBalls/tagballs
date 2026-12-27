/* The data in contraptions.ts that the page draws with, the editor checks with and map publish cleans with
, moved here unchanged. It imports no sim code (no Box2D, no physics step, no room);
   contraptions.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import type { BodyLike as Body, BuildWorldLike as BWorld, JointLike as Joint } from './bodyLike';
import { Box, Chain, Circle, Polygon, PrismaticJoint, RevoluteJoint, Vec2 } from './geom';
import { driveKinematic } from './moverBodies';
import { ALL_TRACKS } from '../layers';
import { CAD_MATS, cleanCad, dcos, dsin, resolveNode, transformNode, translate, type CadNode, type FlatWall, type Mat, type PathCmd, type Pt } from '../cad';
import { ANVIL_MASS, MOV_WEIGHTS, hasMovables, movablesOf } from '../movable';
import { MAT_CODE, isDiagChar, isSolidChar, type MapDef, type ParsedMap } from '../map';
import { SEESAW_TIP_LIVE } from '../seesawTipLive';
import { isLayered, stairsOf, type Stair } from '../mapLayers';

export const CT_KINDS = ['spinner', 'pendulum', 'turnstile', 'seesaw', 'flap', 'slider', 'crate', 'tramp', 'bridge', 'glass', 'dropper', 'launcher', 'catapult'] as const;
export type CtKind = (typeof CT_KINDS)[number];
/* how each kind is built and synced */
/* drop: an anvil dropper (its anvil a dynamic prop it holds, drops and takes back); launch: a cannonball launcher (a
   few cannonballs it fires, each a dynamic prop while it flies) */
type CtFam = 'motor' | 'hinge' | 'slide' | 'free' | 'bridge' | 'glass' | 'drop' | 'launch';

/* The body, in its own frame (anchor at 0, 0; angle 0):
     bar    a w × h box centred at (ox, oy)              cross  n bars w long and h thick crossing at the anchor
     disc   a circle of radius r at (ox, oy)             arm    a t thick arm from the anchor out len, a weight of radius r
     gear   a gear of n teeth, radius r, at the anchor   cad    any CAD wall shape (cad.ts CadNode) */
export type CtBody =
  | { k: 'bar'; w: number; h: number; ox?: number; oy?: number }
  | { k: 'cross'; w: number; h: number; n?: number; ox?: number; oy?: number }
  | { k: 'disc'; r: number; ox?: number; oy?: number }
  | { k: 'arm'; len: number; r: number; t?: number; ox?: number; oy?: number }
  | { k: 'gear'; r: number; n: number; ox?: number; oy?: number }
  | { k: 'cad'; node: CadNode; ox?: number; oy?: number };
/* (every body may sit off its anchor by ox, oy in its own frame: dragging the anchor moves it there) */

export type WireAct = 'run' | 'stop' | 'reverse' | 'toggle';
export interface Contraption {
  id: string;
  kind: CtKind;
  /* the anchor (a hinge's pin, a slider's or trampoline's rest point, a crate's or glass pane's middle, a bridge's
     first end) */
  x: number;
  y: number;
  /* its start angle (degrees, clockwise on screen) */
  angle: number;
  /* multi-layer maps: the layer it's on (missing = the ground). A crate or movable prop changes layer on stairs and
     through layer portals as a ball does. */
  layer?: number;
  body?: CtBody;
  /* motors: spin at speed deg/s (dir -1: the other way), or mode 'swing' between a0 and a1 (degrees from angle) with
     sine easing (ease 'linear': straight there and back); phase: degrees ahead (spin) or degrees of the cycle (swing,
     pendulum). Pendulum: amp degrees either side, period seconds a swing there and back. */
  speed?: number;
  dir?: -1;
  mode?: 'swing';
  a0?: number;
  a1?: number;
  ease?: 'linear';
  phase?: number;
  amp?: number;
  period?: number;
  /* gears: turns with the motor of this id, ratio times its turn (negative: the other way, as meshing gears do) */
  gear?: string;
  ratio?: number;
  /* a button (its cell) that runs, stops, reverses or toggles the motor */
  wire?: [number, number];
  act?: WireAct;
  /* touching it pops you (motors); crush 'push': it shoves a squeezed ball instead of popping it */
  deadly?: 1;
  crush?: 'push';
  pass?: 1;
  /* free props: mass (× the kind's), damping (spin or drag), spring back to the start (hinges: 1/s², sliders), angle
     limits in degrees from angle (hinges), rail length (slider), stiffness and travel (trampoline), the far end and
     plank count (bridge), the impact speed that breaks it and seconds before it regrows (glass; 0: never) */
  mass?: number;
  damp?: number;
  spring?: number;
  lim?: [number, number];
  free?: 1;
  tilt?: 45;
  len?: number;
  k?: number;
  travel?: number;
  ex?: number;
  ey?: number;
  segs?: number;
  hit?: number;
  regrow?: number;
  trig?: 'button' | 'timer' | 'zone';
  power?: number;
  life?: number;
  vanish?: 'wall' | 'time';
  /* the wall material of a bar, cross, disc, arm or gear body (a CAD body has its own) */
  mat?: Mat;
  /* drawn as an anvil (an anvil object's prop, objects.ts; never read from a map's contraptions) */
  look?: 'anvil';
}

interface CtSpec {
  name: string;
  fam: CtFam;
  tip: string;
  body: CtBody;
  /* only does anything on a gravity map */
  gravity?: boolean;
  /* starting values the inspector shows */
  dflt: Partial<Contraption>;
}
/* SEESAW_TIP_LIVE: a see-saw with no limits of its own tips until an end meets the floor or a wall (seesawReach), at
   most `max` degrees each way; one with less than `min` either way (its pivot nearly on the floor) keeps the old flat
   ±min, passing through the floor as before, rather than hardly moving. The stop sits `pad` degrees short of the floor:
   a hard landing gives a little past a joint's stop, and that stays out of the floor. */
const SEESAW_TIP = { min: 20, max: 60, pad: 1.25 } as const;
/* the tilts a see-saw can have (Contraption.tilt), steepest last: the default */
export const SEESAW_TILTS = [45, 60] as const;
export const seesawMax = (c: Pick<Contraption, 'tilt'>): number => (c.tilt === 45 ? 45 : SEESAW_TIP.max);
export const CT: Record<CtKind, CtSpec> = {
  spinner: { name: 'Spinning wall', fam: 'motor', body: { k: 'bar', w: 5, h: 0.5 }, dflt: { speed: 90 }, tip: 'A wall turning on its anchor at a steady speed, or sweeping back and forth. Balls bounce off it and get swept.' },
  pendulum: { name: 'Pendulum', fam: 'motor', body: { k: 'arm', len: 4, r: 0.8, t: 0.25 }, dflt: { amp: 60, period: 2.4 }, tip: 'A weight on an arm swinging from its anchor. Solid; can be set to pop you, or to let balls through its arm.' },
  turnstile: { name: 'Turnstile', fam: 'hinge', body: { k: 'cross', w: 4, h: 0.4 }, dflt: { damp: 1 }, tip: 'Turns freely on its anchor when balls push it. Limits and a spring back are optional.' },
  seesaw: { name: 'See-saw', fam: 'hinge', body: { k: 'bar', w: 8, h: 0.4 }, gravity: true, dflt: { lim: SEESAW_TIP_LIVE ? [-SEESAW_TIP.max, SEESAW_TIP.max] : [-20, 20], damp: 0.5 }, tip: 'Gravity maps: a plank on a pivot that tips under the balls on it.' },
  flap: { name: 'Swinging door', fam: 'hinge', body: { k: 'bar', w: 2.5, h: 0.3, ox: 1.25 }, dflt: { lim: [-90, 90], spring: 6, damp: 2 }, tip: 'A hinged panel a ball pushes open. It swings back on a spring.' },
  slider: { name: 'Sliding block', fam: 'slide', body: { k: 'bar', w: 1.6, h: 1.6 }, dflt: { len: 6, damp: 1 }, tip: 'A block on a rail. Push it along; it stops at the rail ends.' },
  crate: { name: 'Crate', fam: 'free', body: { k: 'bar', w: 0.96, h: 0.96 }, dflt: { damp: 1.5 }, tip: 'A box balls can shove around. It presses buttons it rests on, and a Grapple can hook it.' },
  tramp: { name: 'Trampoline', fam: 'slide', body: { k: 'bar', w: 3, h: 0.35 }, dflt: { k: 6, travel: 0.6 }, tip: 'A pad on a spring. It gives under a ball and throws it back.' },
  bridge: { name: 'Rope bridge', fam: 'bridge', body: { k: 'bar', w: 1, h: 0.3 }, gravity: true, dflt: { segs: 8 }, tip: 'Gravity maps: planks on a rope between two anchors, sagging under the balls on them.' },
  dropper: { name: 'Anvil dropper', fam: 'drop', body: { k: 'bar', w: 1.4, h: 0.9 }, dflt: { trig: 'timer', period: 4, regrow: 4, mass: 4, len: 14 }, tip: 'Holds a heavy anvil and drops it on a timer, on a button, or when a ball goes under. Drop it on a catapult to fling a ball.' },
  launcher: { name: 'Cannonball launcher', fam: 'launch', body: { k: 'disc', r: 0.45 }, dflt: { power: 14, period: 3, life: 4, mass: 8 }, tip: 'Fires heavy cannonballs along its arrow on a timer or a button. They knock balls and crates flying.' },
  catapult: { name: 'Catapult', fam: 'hinge', body: { k: 'cad', node: { path: [['M', -2, -0.18], ['L', 4.7, -0.18], ['L', 4.7, -0.8], ['L', 5, -0.8], ['L', 5, 0.18], ['L', -2, 0.18], ['Z']] } }, gravity: true, dflt: { lim: [-40, 18], damp: 0.1, mass: 0.6 }, tip: 'Gravity maps: a lever with a short arm and a long one. Drop an anvil on the short arm and whatever sits on the long one flies.' },
  glass: { name: 'Glass wall', fam: 'glass', body: { k: 'bar', w: 3, h: 0.4 }, dflt: { hit: 5, regrow: 5 }, tip: 'Solid until a ball hits it hard enough. Then it shatters, and regrows a few seconds later.' },
};
/* a launcher's cannonballs in flight at once (its share of CT_PROPS), and how long an anvil takes to slam down top-down */
const LAUNCH_POOL = 3;
export const ANVIL_FALL = 36;

/* a hinge's angle limits (degrees from its start), or null when it turns freely */
export const ctLim = (c: Contraption): [number, number] | null =>
  c.free ? null : c.lim ?? (c.kind === 'seesaw' && SEESAW_TIP_LIVE ? [-seesawMax(c), seesawMax(c)] : CT[c.kind].dflt.lim ?? null);
/* crates: the editor's sizes (a hair under 1 and 2 tiles, so they fit gaps that wide) and weights (× mass) */
export const CRATE_SIZES: Record<1 | 2, number> = { 1: 0.96, 2: 1.96 };
export const CRATE_WEIGHTS = { light: 0.4, heavy: 3 } as const;
/* limits: contraptions per map; dynamic bodies per map (a bridge counts each plank); sync slots */
export const CT_MAX = 64;
export const CT_PROPS = 24;
/* planks a bridge can have */
export const BRIDGE_SEGS: readonly [number, number] = [3, 12];
/* the wire act names (the inspector's) */
export const WIRE_ACTS: Record<WireAct, string> = { run: 'Runs while pressed', stop: 'Stops while pressed', reverse: 'Reverses while pressed', toggle: 'Each press starts or stops it' };

/* ---------- cleaning (the server and every client read the same list) ---------- */

const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const snap64 = (v: number) => Math.round(v * 64) / 64;
const angN = (a: number) => {
  const r = Math.round((((a % 360) + 360) % 360) * 100) / 100;
  return r >= 360 ? 0 : r;
};
const clampN = (v: unknown, lo: number, hi: number, d: number) => (fin(v) ? Math.max(lo, Math.min(hi, v)) : d);
const r2 = (v: number) => Math.round(v * 100) / 100;

function cleanBody(v: unknown, cleanStyle?: (v: unknown) => string | undefined): CtBody | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const b = v as Record<string, unknown>;
  const L = (n: unknown, lo: number, hi: number, d: number) => snap64(clampN(n, lo, hi, d));
  const off = (o: Record<string, unknown>): CtBody => {
    for (const k of Object.keys(o)) if (!o[k]) delete o[k];
    return o as unknown as CtBody;
  };
  switch (b.k) {
    case 'bar': return off({ k: 'bar', w: L(b.w, 0.1, 40, 4), h: L(b.h, 0.1, 40, 0.5), ox: L(b.ox, -40, 40, 0), oy: L(b.oy, -40, 40, 0) });
    case 'cross': return off({ k: 'cross', w: L(b.w, 0.2, 40, 4), h: L(b.h, 0.1, 10, 0.4), n: Math.round(clampN(b.n, 2, 6, 2)) === 2 ? 0 : Math.round(clampN(b.n, 2, 6, 2)), ox: L(b.ox, -40, 40, 0), oy: L(b.oy, -40, 40, 0) });
    case 'disc': return off({ k: 'disc', r: L(b.r, 0.1, 20, 0.6), ox: L(b.ox, -40, 40, 0), oy: L(b.oy, -40, 40, 0) });
    case 'arm': return off({ k: 'arm', len: L(b.len, 0.5, 30, 4), r: L(b.r, 0.1, 6, 0.8), t: L(b.t, 0.05, 2, 0.25), ox: L(b.ox, -40, 40, 0), oy: L(b.oy, -40, 40, 0) });
    case 'gear': return off({ k: 'gear', r: L(b.r, 0.5, 20, 2), n: Math.round(clampN(b.n, 4, 40, 10)), ox: L(b.ox, -40, 40, 0), oy: L(b.oy, -40, 40, 0) });
    case 'cad': {
      const node = cleanCad(b.node, cleanStyle ?? (() => undefined));
      return node ? off({ k: 'cad', node, ox: L(b.ox, -40, 40, 0), oy: L(b.oy, -40, 40, 0) }) : undefined;
    }
  }
  return undefined;
}

/* One contraption as saved, or null: a known kind, an anchor inside the map (w by h), settings in range. */
export function cleanContraption(v: unknown, w: number, h: number, cleanStyle?: (v: unknown) => string | undefined, layers = 0): Contraption | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const kind = o.kind as CtKind;
  if (!(CT_KINDS as readonly string[]).includes(kind)) return null;
  if (!fin(o.x) || !fin(o.y) || o.x < 0 || o.y < 0 || o.x > w || o.y > h) return null;
  const sp = CT[kind];
  const out: Contraption = { id: typeof o.id === 'string' && /^[a-z0-9]{1,12}$/i.test(o.id) ? o.id : '', kind, x: snap64(o.x), y: snap64(o.y), angle: fin(o.angle) ? angN(o.angle) : 0 };
  const body = cleanBody(o.body, cleanStyle);
  if (body && kind !== 'bridge') out.body = body;
  const put = <K extends keyof Contraption>(k: K, val: Contraption[K] | undefined) => {
    if (val !== undefined) out[k] = val;
  };
  const num = (k: string, lo: number, hi: number) => (fin(o[k]) ? r2(Math.max(lo, Math.min(hi, o[k] as number))) : undefined);
  if (typeof o.mat === 'string' && (CAD_MATS as readonly string[]).includes(o.mat)) out.mat = o.mat as Mat;
  switch (sp.fam) {
    case 'motor':
      put('speed', num('speed', 1, 1440));
      if (o.dir === -1) out.dir = -1;
      if (o.mode === 'swing') out.mode = 'swing';
      put('a0', num('a0', -360, 360));
      put('a1', num('a1', -360, 360));
      if (o.ease === 'linear') out.ease = 'linear';
      put('phase', num('phase', -360, 360));
      put('amp', num('amp', 1, 179));
      put('period', num('period', 0.2, 30));
      if (typeof o.gear === 'string' && /^[a-z0-9]{1,12}$/i.test(o.gear) && o.gear !== out.id) out.gear = o.gear;
      put('ratio', num('ratio', -16, 16));
      if (o.deadly === 1 || o.deadly === true) out.deadly = 1;
      if (o.crush === 'push') out.crush = 'push';
      if (o.pass === 1 || o.pass === true) out.pass = 1;
      break;
    case 'hinge':
      put('damp', num('damp', 0, 20));
      put('spring', num('spring', 0, 60));
      put('mass', num('mass', 0.1, 10));
      if (kind === 'seesaw' && Number(o.tilt) === 45) out.tilt = 45;
      if (o.free === 1 || o.free === true) out.free = 1;
      else if (Array.isArray(o.lim) && fin(o.lim[0]) && fin(o.lim[1])) {
        const a = Math.max(-179, Math.min(179, o.lim[0])), b = Math.max(-179, Math.min(179, o.lim[1]));
        out.lim = [r2(Math.min(a, b)), r2(Math.max(a, b))];
      }
      break;
    case 'slide':
      put('damp', num('damp', 0, 20));
      put('spring', num('spring', 0, 60));
      put('mass', num('mass', 0.1, 10));
      put('len', num('len', 0.5, 60));
      put('k', num('k', 0.5, 40));
      put('travel', num('travel', 0.1, 4));
      break;
    case 'free':
      put('damp', num('damp', 0, 20));
      put('mass', num('mass', 0.1, 10));
      break;
    case 'bridge':
      if (!fin(o.ex) || !fin(o.ey) || o.ex < 0 || o.ey < 0 || o.ex > w || o.ey > h) return null;
      out.ex = snap64(o.ex);
      out.ey = snap64(o.ey);
      if (Math.hypot(out.ex - out.x, out.ey - out.y) < 1) return null;
      put('segs', fin(o.segs) ? Math.round(Math.max(BRIDGE_SEGS[0], Math.min(BRIDGE_SEGS[1], o.segs))) : undefined);
      put('mass', num('mass', 0.1, 10));
      put('len', num('len', 1, 1.5));
      if (body?.k === 'bar') out.body = { k: 'bar', w: 1, h: Math.max(0.1, Math.min(1, body.h)) };
      break;
    case 'glass':
      put('hit', num('hit', 1, 60));
      put('regrow', num('regrow', 0, 120));
      break;
    case 'drop':
      if (o.trig === 'button' || o.trig === 'zone' || o.trig === 'timer') out.trig = o.trig;
      put('period', num('period', 0.5, 60));
      put('phase', num('phase', 0, 60));
      put('regrow', num('regrow', 0.5, 60));
      put('mass', num('mass', 0.5, 20));
      put('len', num('len', 1, 40));
      if (o.deadly === 1 || o.deadly === true) out.deadly = 1;
      break;
    case 'launch':
      put('power', num('power', 2, 40));
      put('period', num('period', 0.3, 60));
      put('phase', num('phase', 0, 60));
      put('life', num('life', 0.5, 20));
      put('mass', num('mass', 0.5, 20));
      if (o.vanish === 'wall' || o.vanish === 'time') out.vanish = o.vanish;
      if (o.trig === 'button' || o.trig === 'timer') out.trig = o.trig;
      break;
  }
  if (Number.isInteger(o.layer) && (o.layer as number) > 0 && (o.layer as number) <= layers) out.layer = o.layer as number;
  if ((sp.fam === 'motor' || sp.fam === 'drop' || sp.fam === 'launch') && Array.isArray(o.wire) && Number.isInteger(o.wire[0]) && Number.isInteger(o.wire[1])) {
    const [bx, by] = o.wire as number[];
    if (bx >= 0 && by >= 0 && bx < w && by < h) {
      out.wire = [bx, by];
      if (typeof o.act === 'string' && o.act in WIRE_ACTS && o.act !== 'run') out.act = o.act as WireAct;
    }
  }
  return out;
}

/* the map's contraptions as the game reads them: each cleaned, ids unique, at most CT_MAX, and dynamic bodies kept
   to CT_PROPS (the ones past it are dropped, in map order) */
/* (built-in maps that need more: the Bowling alley's eight racks of ten pins, server/minis/groupD.ts; mostly asleep) */
const BIG_CT: Record<string, number> = { 'mini-alley': 80 };
export function readContraptions(def: Pick<MapDef, 'contraptions' | 'tiles'> & Partial<Pick<MapDef, 'drawn' | 'objects' | 'layers' | 'id' | 'author'>>): Contraption[] {
  const raw = def.contraptions;
  const mv = movableProps(def);
  if (!Array.isArray(raw) || !raw.length) return mv;
  const h = def.tiles.length, w = Math.max(0, ...def.tiles.map((r) => r.length));
  const out: Contraption[] = [];
  const ids = new Set<string>();
  let props = 0;
  const big = (def.author === 'TagBalls' && def.id && BIG_CT[def.id]) || 0;
  for (const r of raw) {
    if (out.length >= Math.max(CT_MAX, big)) break;
    const c = cleanContraption(r, w, h, undefined, Array.isArray(def.layers) ? def.layers.length : 0);
    if (!c) continue;
    const n = propCount(c);
    if (n && props + n > Math.max(CT_PROPS, big)) continue;
    props += n;
    if (!c.id || ids.has(c.id)) {
      let k = out.length;
      while (ids.has(`c${k}`)) k++;
      c.id = `c${k}`;
    }
    ids.add(c.id);
    out.push(c);
  }
  return mv.length ? [...out, ...mv] : out;
}
function movableProps(def: Partial<Pick<MapDef, 'drawn' | 'objects' | 'tiles' | 'layers' | 'gravity'>>): Contraption[] {
  if (!def.tiles || !hasMovables(def as Parameters<typeof hasMovables>[0])) return [];
  const mv = movablesOf(def as Parameters<typeof movablesOf>[0]);
  const h = def.tiles.length, w = Math.max(0, ...def.tiles.map((r) => r.length));
  const out: Contraption[] = [];
  for (const [l, i] of mv.drawn) {
    const n = (l ? def.layers![l - 1].drawn! : def.drawn!)[i]!;
    let A = 0, X = 0, Y = 0;
    for (const f of resolveNode(n, { w, h })) {
      if (!f.closed || f.ghost) continue;
      const sw = ringMass(f.pts)[0] < 0 ? -1 : 1;
      for (const r of [f.pts, ...(f.holes ?? [])]) {
        const [a, cx, cy] = ringMass(r);
        A += a * sw; X += cx * sw; Y += cy * sw;
      }
    }
    if (!(A > 1e-6)) continue;
    const x = snap64(X / A), y = snap64(Y / A);
    const node = transformNode({ ...n, mov: undefined, mat: undefined }, translate(-x, -y));
    out.push({ id: `~d${l}_${i}`, kind: 'crate', x, y, angle: 0, body: { k: 'cad', node }, mass: MOV_WEIGHTS[n.mov!], ...(n.mat ? { mat: n.mat } : {}), ...(l ? { layer: l } : {}) });
  }
  for (const id of mv.objs) {
    const o = def.objects!.find((q) => q.id === id)!;
    if (o.kind === 'anvil') {
      /* an anvil: its shape (seen from above, or side on on a gravity map), solid metal, heavy */
      out.push({ id: `~o${id}`, kind: 'crate', x: o.x, y: o.y, angle: o.angle, body: { k: 'cad', node: { path: anvilPath(o.w ?? ANVIL_W, o.h ?? ANVIL_H, !!def.gravity) } }, mass: ANVIL_MASS, mat: 'metal', look: 'anvil', ...(o.layer ? { layer: o.layer } : {}) });
      continue;
    }
    const sz = { w: o.w ?? 2, h: o.h ?? 1 };
    const m = o.params?.mat;
    out.push({ id: `~o${id}`, kind: 'crate', x: o.x, y: o.y, angle: o.angle, body: { k: 'bar', w: sz.w, h: sz.h }, mass: MOV_WEIGHTS[(o.params?.mov as 1 | 2 | 3) ?? 2] ?? 1, ...(typeof m === 'string' && (CAD_MATS as readonly string[]).includes(m) ? { mat: m as Mat } : {}), ...(o.layer ? { layer: o.layer } : {}) });
  }
  return out;
}
/* an anvil object's default size (objects.ts OBJ.anvil) */
const ANVIL_W = 1.6, ANVIL_H = 0.9;
/* An anvil's outline in its own frame, w along its arrow and h across, centred on its point. Top-down, seen from
   above: the heel and the broad base at the back, the face narrowing to the horn's point ahead. Side on (a gravity
   map), its profile: the flat face on top, the horn curving under at the back, the waist, the wide foot. Points at
   1/256 of a tile, so every engine gets the same body. */
function anvilPath(w: number, h: number, side: boolean): PathCmd[] {
  const q = (u: number, v: number): [number, number] => [Math.round(u * w * 256) / 256, Math.round(v * h * 256) / 256];
  const pts: [number, number][] = side
    ? [[-0.5, -0.5], [0.5, -0.5], [0.5, -0.32], [0.28, -0.26], [0.2, 0.28], [0.38, 0.5], [-0.3, 0.5], [-0.14, 0.28], [-0.2, -0.26], [-0.4, -0.3], [-0.5, -0.4]]
    : [[-0.5, -0.5], [0.16, -0.5], [0.27, -0.25], [0.5, -0.05], [0.5, 0.05], [0.27, 0.25], [0.16, 0.5], [-0.5, 0.5]];
  return [['M', ...q(...pts[0])], ...pts.slice(1).map((p) => ['L', ...q(...p)] as PathCmd), ['Z']];
}
/* the dynamic bodies a contraption adds (its share of CT_PROPS) */
export function propCount(c: Contraption) {
  const f = CT[c.kind].fam;
  return f === 'hinge' || f === 'slide' || f === 'free' || f === 'drop' ? 1 : f === 'launch' ? LAUNCH_POOL : f === 'bridge' ? c.segs ?? CT.bridge.dflt.segs! : 0;
}
/* MapDef.contraptions as the server saves it */
function cleanContraptions(v: unknown, def: Pick<MapDef, 'tiles'> & Partial<Pick<MapDef, 'layers'>>, cleanStyle?: (v: unknown) => string | undefined): Contraption[] | undefined {
  if (!Array.isArray(v) || !v.length || !Array.isArray(def?.tiles) || !def.tiles.length) return undefined;
  const h = def.tiles.length, w = Math.max(0, ...def.tiles.map((r) => r.length));
  const nl = Array.isArray(def.layers) ? def.layers.length : 0;
  const pre = v.map((c) => cleanContraption(c, w, h, cleanStyle, nl)).filter((c): c is Contraption => !!c);
  const list = readContraptions({ contraptions: pre, tiles: def.tiles });
  return list.length ? list : undefined;
}
/* A server's cleaned map with the contraptions of the map it came from. */
export function withContraptions<T extends MapDef>(src: Pick<MapDef, 'contraptions'>, out: T, cleanStyle?: (v: unknown) => string | undefined): T {
  if (src?.contraptions !== undefined) out.contraptions = cleanContraptions(src.contraptions, out, cleanStyle);
  return out;
}

export function newCtId(taken: Iterable<string>): string {
  const t = new Set(taken);
  for (;;) {
    const id = 'k' + Math.random().toString(36).slice(2, 9);
    if (/^[a-z0-9]{1,12}$/.test(id) && !t.has(id)) return id;
  }
}

const RAD = Math.PI / 180;
const tidy = (v: number) => Math.round(v * 1e12) / 1e12;
/* a turn by deg degrees, as [cos, sin] from our own trig (right angles exact) */
export function turnOf(deg: number): [number, number] {
  return [tidy(dcos(deg * RAD)), tidy(dsin(deg * RAD))];
}
const rot = (p: Pt, c: number, s: number): Pt => [p[0] * c - p[1] * s, p[0] * s + p[1] * c];

/* a body's parts in its own frame: convex polygons, circles and resolved CAD walls */
export type Part = { k: 'poly'; pts: Pt[] } | { k: 'circle'; x: number; y: number; r: number } | { k: 'wall'; w: FlatWall };
const box = (cx: number, cy: number, hw: number, hh: number, c = 1, s = 0): Pt[] => [rot([-hw, -hh], c, s), rot([hw, -hh], c, s), rot([hw, hh], c, s), rot([-hw, hh], c, s)].map((p) => [p[0] + cx, p[1] + cy] as Pt);
const partsCache = new Map<string, Part[]>();
export function bodyOf(c: Contraption): CtBody {
  return c.body ?? CT[c.kind].body;
}
export function partsOf(b: CtBody): Part[] {
  const key = JSON.stringify(b);
  const hit = partsCache.get(key);
  if (hit) return hit;
  let out: Part[] = [];
  switch (b.k) {
    case 'bar': out = [{ k: 'poly', pts: box(b.ox ?? 0, b.oy ?? 0, b.w / 2, b.h / 2) }]; break;
    case 'cross': {
      const n = b.n || 2;
      for (let i = 0; i < n; i++) {
        const [co, si] = turnOf((180 / n) * i);
        out.push({ k: 'poly', pts: box(b.ox ?? 0, b.oy ?? 0, b.w / 2, b.h / 2, co, si) });
      }
      break;
    }
    case 'disc': out = [{ k: 'circle', x: b.ox ?? 0, y: b.oy ?? 0, r: b.r }]; break;
    case 'arm': {
      const t = b.t ?? 0.25, ox = b.ox ?? 0, oy = b.oy ?? 0;
      out = [{ k: 'poly', pts: box(ox + b.len / 2, oy, b.len / 2, t / 2) }, { k: 'circle', x: ox + b.len, y: oy, r: b.r }];
      break;
    }
    case 'gear': out = resolveNode({ prim: { k: 'gear', x: b.ox ?? 0, y: b.oy ?? 0, r: b.r, n: b.n, ir: 0.78 } }, { w: 1000, h: 1000 }).filter((w) => !w.ghost).map((w) => ({ k: 'wall' as const, w })); break;
    case 'cad': {
      const ox = b.ox ?? 0, oy = b.oy ?? 0, sh = (p: Pt): Pt => [p[0] + ox, p[1] + oy];
      out = resolveNode(b.node, { w: 1000, h: 1000 }).filter((w) => !w.ghost).map((w) => ({ k: 'wall' as const, w: ox || oy ? { ...w, pts: w.pts.map(sh), ...(w.holes ? { holes: w.holes.map((h) => h.map(sh)) } : {}) } : w }));
      break;
    }
  }
  if (partsCache.size > 300) partsCache.delete(partsCache.keys().next().value!);
  partsCache.set(key, out);
  return out;
}
/* the parts that are solid: all of them, but for an arm body set pass-through (only its weight) */
export function solidPartsOf(c: Contraption): Part[] {
  const b = bodyOf(c), parts = partsOf(b);
  return c.pass && b.k === 'arm' && CT[c.kind].fam === 'motor' ? parts.filter((p) => p.k === 'circle') : parts;
}
/* how far the body reaches from its anchor (its sweep radius) */
export function reachOf(parts: Part[]): number {
  let r = 0;
  for (const p of parts) {
    if (p.k === 'circle') r = Math.max(r, Math.hypot(p.x, p.y) + p.r);
    else for (const q of p.k === 'poly' ? p.pts : p.w.pts) r = Math.max(r, Math.hypot(q[0], q[1]));
  }
  return r;
}
/* the body's outline on the map at (x, y) turned deg: rings (closed polygons, holes too), lines and circles */
export interface Outline { rings: Pt[][]; lines: Pt[][]; circles: [number, number, number][] }
export function outlineAt(parts: Part[], x: number, y: number, deg: number): Outline {
  const [c, s] = turnOf(deg);
  const tf = (p: Pt): Pt => [x + p[0] * c - p[1] * s, y + p[0] * s + p[1] * c];
  const out: Outline = { rings: [], lines: [], circles: [] };
  for (const p of parts) {
    if (p.k === 'poly') out.rings.push(p.pts.map(tf));
    else if (p.k === 'circle') {
      const q = tf([p.x, p.y]);
      out.circles.push([q[0], q[1], p.r]);
    } else if (p.w.closed) {
      out.rings.push(p.w.pts.map(tf));
      for (const hl of p.w.holes ?? []) out.rings.push(hl.map(tf));
    } else out.lines.push(p.w.pts.map(tf));
  }
  return out;
}
/* is (px, py) within r of the body (at x, y turned deg)? (the editor's pick, bots, crush) */
export function nearBody(parts: Part[], x: number, y: number, deg: number, px: number, py: number, r = 0): boolean {
  const [c, s] = turnOf(-deg);
  const lx = (px - x) * c - (py - y) * s, ly = (px - x) * s + (py - y) * c;
  for (const p of parts) {
    if (p.k === 'circle') {
      if ((lx - p.x) ** 2 + (ly - p.y) ** 2 <= (p.r + r) ** 2) return true;
    } else {
      const rings = p.k === 'poly' ? [p.pts] : p.w.closed ? [p.w.pts, ...(p.w.holes ?? [])] : [];
      if (rings.length && inRings(rings, lx, ly)) return true;
      const segs = p.k === 'poly' ? p.pts : p.w.pts;
      const closed = p.k === 'poly' || !!p.w.closed;
      if (r > 0 && distToPath(segs, closed, lx, ly) <= r) return true;
    }
  }
  return false;
}
function inRings(rings: Pt[][], x: number, y: number) {
  let inside = false;
  for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
function distToPath(pts: Pt[], closed: boolean, x: number, y: number) {
  let best = Infinity;
  const n = pts.length;
  for (let i = 0; i + (closed ? 0 : 1) < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y));
  }
  return best;
}

/* ---------- motors: the angle as a pure function of the motor's clock ---------- */

/* a motor's clock: m(t) = m0 + rate · (t − t0) ticks (an unwired motor: rate 1 from 0, so m = t) */
interface Clock { t0: number; m0: number; rate: number }
const frac = (v: number) => v - Math.floor(v);
const TAU = Math.PI * 2;
/* A motor's angle (degrees) at clock m. Spin: steady; swing: there and back between a0 and a1 (sine eased unless
   linear); pendulum: a sine either side of its start. */
function motorDegAt(c: Contraption, m: number): number {
  const ph = c.phase ?? 0;
  if (c.kind === 'pendulum') {
    const amp = c.amp ?? CT.pendulum.dflt.amp!, per = c.period ?? CT.pendulum.dflt.period!;
    return c.angle + amp * dsin(TAU * (m / (60 * per) + ph / 360));
  }
  const sp = c.speed ?? CT.spinner.dflt.speed!;
  if (c.mode === 'swing') {
    const a0 = c.a0 ?? -45, a1 = c.a1 ?? 45, span = Math.abs(a1 - a0) || 1;
    /* a cycle there and back at an average of `sp` deg/s */
    const u = frac((m * sp) / (60 * 2 * span) + ph / 360);
    const tri = u < 0.5 ? 2 * u : 2 - 2 * u;
    const e = c.ease === 'linear' ? tri : (1 - dcos(Math.PI * tri)) / 2;
    return c.angle + a0 + (a1 - a0) * e;
  }
  return c.angle + ph + ((c.dir ?? 1) * sp * m) / 60;
}
export interface Live {
  i: number;
  /* the floor it's on now (layers.ts floorOf): a crate's changes on stairs and through portals */
  l: number;
  /* a crate's place before the step (stairs) */
  pre?: [number, number];
  c: Contraption;
  fam: CtFam;
  parts: Part[];
  body: Body | null;
  /* a bridge's planks, and each one's chord (from its first joint, in its own frame) */
  planks?: Body[];
  chords?: number[];
  joint?: Joint;
  /* where it starts: the anchor and angle (radians) */
  hx: number;
  hy: number;
  ha: number;
  /* sliders and trampolines: the way it moves (a unit vector) */
  ux?: number;
  uy?: number;
  /* a wired motor's clock, its button's feature and last state (toggle) */
  clock?: Clock;
  btn?: number;
  btnWas?: boolean;
  on?: boolean;
  /* gears: the leader's index */
  lead?: number;
  /* glass: the tick it regrows (0: whole; -1: broken for good) */
  until?: number;
  /* an anvil dropper: 0 held, 1 dropping (falling; top-down: its shadow growing), 2 down (top-down: a block), and the
     tick it dropped */
  drop?: { ph: number; t0: number };
  /* a launcher: its cannonballs, the tick each was fired (0: not out), the ones that hit a wall this step */
  shots?: Body[];
  shotAt?: number[];
  shotHit?: Set<number>;
  /* the body's mass and its spin's inertia about the anchor (springs scale by them) */
  mass?: number;
  inertia?: number;
}
/* one sync slot: what goes on the wire for one prop (protocol.ts carries the block as bytes) */
export const SLOT_MOTOR = 0, SLOT_HINGE = 1, SLOT_SLIDE = 2, SLOT_FREE = 3, SLOT_GLASS = 4, SLOT_BRIDGE = 5, SLOT_BODY = 6, SLOT_DOT = 7, SLOT_DROP = 8, SLOT_SHOT = 9;
/* (SLOT_DROP: an anvil dropper's phase and the tick it dropped, 5 bytes (its anvil is a SLOT_FREE). SLOT_SHOT: one
   cannonball, k its index in the launcher: out or not, the tick it was fired, place and speed, 17 bytes) */
/* (SLOT_BODY: any other system's dynamic body, ctSyncBodies: li -1, b the body. SLOT_DOT: the same for a small body
   that doesn't turn (ball-pit balls), 8 bytes: o its wire origin, kf its keyframe interval) */
interface Slot { t: number; li: number; b?: Body; o?: [number, number]; kf?: number; every?: number; k?: number }
export interface CtWorld {
  list: Live[];
  slots: Slot[];
  byId: Map<string, number>;
  /* the server (or an offline room) decides wired motors' rates; prediction takes them from the snapshots */
  auth: boolean;
  feat: ((i: number) => number | undefined) | null;
  ground: Body;
  /* glass panes hit hard enough this step (broken after it) */
  breaks: Set<number>;
  /* server: each slot's last state sent (its key) */
  sent: (string | undefined)[];
  /* prediction: each slot's last state heard (values as decoded) */
  heard: (number[] | undefined)[];
  /* (wire 3) a heard record that is the body's own state (absolute angle, as the server has it): ctResetToHeard sets
     it as it is */
  heardAbs?: boolean[];
  /* gravity map */
  gravity: number;
  hasMotor: boolean;
  /* multi-layer maps: the map (its views), its stairs and its portals, for crates moving between floors */
  layered?: boolean;
  map?: ParsedMap;
  stairs?: Stair[];
  /* any sticky contraption (top-down pull, physics.ts) */
  sticky?: boolean;
  /* any anvil dropper or cannonball launcher, and the balls an anvil popped this step (top-down slams) */
  hasDrop?: boolean;
  anvilPops?: number[];
  /* dots (ctSyncBodies): the tick each slot was last heard (prediction), each dot's state last sent (the server), and
     prediction's own dot states over the last DOT_HIST ticks (a ring by tick), for dots a snapshot didn't carry */
  heardAt?: number[];
  dotSent?: (number[] | undefined)[];
  dotHist?: { t: Int32Array; v: Int32Array; n: number };
}
const ctOfMap = new WeakMap<MapDef, Contraption[]>();
/* the map's contraptions, read once per map */
export function contraptionsOf(m: ParsedMap | MapDef | null | undefined): Contraption[] {
  if (!m) return [];
  const def = 'def' in m && (m as ParsedMap).grid ? (m as ParsedMap).def : (m as MapDef);
  if (!def?.contraptions?.length && !hasMovables(def as Parameters<typeof hasMovables>[0])) return [];
  let l = ctOfMap.get(def);
  if (!l) ctOfMap.set(def, (l = readContraptions(def)));
  return l;
}

/* signed area, first moments and second moment about the origin of a ring (its mass sums, density 1) */
function ringMass(r: Pt[]): [number, number, number, number] {
  let a = 0, cx = 0, cy = 0, I = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    const cr = p[0] * q[1] - q[0] * p[1];
    a += cr / 2;
    cx += ((p[0] + q[0]) * cr) / 6;
    cy += ((p[1] + q[1]) * cr) / 6;
    I += (cr * (p[0] * p[0] + p[0] * q[0] + q[0] * q[0] + p[1] * p[1] + p[1] * q[1] + q[1] * q[1])) / 12;
  }
  return [a, cx, cy, I];
}
/* a dot's wire units and its state as the wire has it: [x, y, vx, vy] in them (whole numbers), from the origin ox, oy */
export const DOT_Q = 128, DOT_QV = 256;
/* A motor's angle from the map alone (no world): unwired, as the renderer draws one without a game (the editor,
   replays). */
function ctMotorDegMap(list: Contraption[], i: number, t: number, depth = 0): number {
  const c = list[i];
  if (c.gear && depth < 12) {
    const j = list.findIndex((q) => q.id === c.gear);
    if (j >= 0 && j !== i && CT[list[j].kind].fam === 'motor') return c.angle + (c.phase ?? 0) + (c.ratio ?? -1) * (ctMotorDegMap(list, j, t, depth + 1) - list[j].angle);
  }
  return motorDegAt(c, c.wire ? (c.act === 'stop' || c.act === 'reverse' ? t : 0) : t);
}

/* ---------- sync: the props block of a snapshot ---------- */

/* the record each slot kind writes after its index byte */
const SLOT_BYTES = [9, 6, 6, 19, 2, -1, 18, 8, 5, 17] as const;
const SLOT_BYTES3 = [9, 24, 24, 25, 2, -1, 24, 8, 5, 21] as const;

/* ---------- what the client draws ---------- */

/* each contraption's place now: anchor (x, y) and angle (degrees); glass broken; a bridge's planks */
export interface CtPose {
  x: number; y: number; a: number; broken?: boolean; planks?: [number, number, number, number][]; l?: number;
  /* an anvil dropper: its phase and the tick it dropped (top-down art grows its shadow); a launcher: its cannonballs out */
  drop?: [number, number];
  shots?: [number, number][];
}
/* Poses from the map alone (the editor, replays, a page with no game): props at the start, motors at tick t. */
export function ctMapPoses(list: Contraption[], t: number): CtPose[] {
  return list.map((c, i) => {
    const l = c.layer ? { l: c.layer } : {};
    if (CT[c.kind].fam === 'motor') return { x: c.x, y: c.y, a: ctMotorDegMap(list, i, t), ...l };
    if (c.kind === 'bridge') return { x: c.x, y: c.y, a: 0, planks: bridgeRest(c), ...l };
    if (c.kind === 'dropper') return { x: c.x, y: c.y, a: c.angle, drop: [0, 0] as [number, number], ...l };
    if (c.kind === 'launcher') return { x: c.x, y: c.y, a: c.angle, shots: [], ...l };
    return { x: c.x, y: c.y, a: c.angle };
  });
}
/* a bridge's planks as built (x, y of the first end, angle, length) */
function bridgeRest(c: Contraption): [number, number, number, number][] {
  const n = c.segs ?? CT.bridge.dflt.segs!;
  const ax = c.x, ay = c.y, bx = c.ex ?? c.x + 6, by = c.ey ?? c.y;
  const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
  const depth = L * Math.sqrt(Math.max(0, (c.len ?? 1.04) - 1) * 3 / 8);
  const nx = -dy / L, ny = dx / L, sd = ny >= 0 ? 1 : -1;
  const pts: Pt[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, d = 4 * depth * t * (1 - t) * sd;
    pts.push([ax + dx * t + nx * d, ay + dy * t + ny * d]);
  }
  const out: [number, number, number, number][] = [];
  for (let k = 0; k < n; k++) out.push([pts[k][0], pts[k][1], (Math.atan2(pts[k + 1][1] - pts[k][1], pts[k + 1][0] - pts[k][0]) * 180) / Math.PI, Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1])]);
  return out;
}

/* ---------- editor helpers ---------- */

/* a contraption mirrored left to right (w: the map's width) or turned 180° about the middle (w, h) */
export function mirrorCt(c: Contraption, w: number, h: number, how: 'mirror' | 'rotate'): Contraption {
  const out: Contraption = JSON.parse(JSON.stringify(c));
  if (how === 'mirror') {
    out.x = w - c.x;
    out.angle = angN(180 - c.angle);
    if (c.ex !== undefined) out.ex = w - c.ex;
    /* a body mirrored in its own frame: its angle went 180 − a, so the frame's y flips */
    out.body = flipBody(bodyOf(c));
    if (c.dir) delete out.dir;
    else if (CT[c.kind].fam === 'motor' && c.mode !== 'swing' && c.kind !== 'pendulum') out.dir = -1;
    if (c.a0 !== undefined || c.a1 !== undefined || c.mode === 'swing') {
      out.a0 = -(c.a1 ?? 45);
      out.a1 = -(c.a0 ?? -45);
    }
    if (c.lim) out.lim = [-c.lim[1], -c.lim[0]];
    if (c.phase) out.phase = -c.phase;
    if (c.kind === 'pendulum' && c.phase === undefined) out.phase = 180;
  } else {
    out.x = w - c.x;
    out.y = h - c.y;
    out.angle = angN(c.angle + 180);
    if (c.ex !== undefined) out.ex = w - c.ex;
    if (c.ey !== undefined) out.ey = h - c.ey;
  }
  if (c.wire) out.wire = how === 'mirror' ? [w - 1 - c.wire[0], c.wire[1]] : [w - 1 - c.wire[0], h - 1 - c.wire[1]];
  return out;
}
function flipBody(b: CtBody): CtBody {
  switch (b.k) {
    case 'cad': return { ...b, node: flipNodeY(b.node), ...(b.oy ? { oy: -b.oy } : {}) };
    default: return b.oy ? { ...b, oy: -b.oy } : b;
  }
}
/* a CAD node flipped top to bottom in its own frame (y → −y) */
function flipNodeY(n: CadNode): CadNode {
  return JSON.parse(JSON.stringify(n), (k, v) => {
    if (k === 'path' && Array.isArray(v)) return v.map((cmd: (string | number)[]) => {
      const c = [...cmd];
      if (c[0] === 'A') return ['A', c[1], -(c[2] as number), -(c[3] as number)];
      for (let i = 2; i < c.length; i += 2) c[i] = -(c[i] as number);
      return c;
    });
    if (k === 'prim' && v && typeof v === 'object') return { ...v, y: -v.y, rot: -(v.rot ?? 0) };
    if (k === 'pts' && Array.isArray(v) && Array.isArray(v[0])) return v.map((p: number[]) => [p[0], -p[1]]);
    return v;
  });
}

const CT_SLOTS = 128;
/* ---------- geometry ---------- */

/* is (x, y) in a static wall of this view: a solid tile (drawn walls' cells too), a wall corner's slope, off the map */
function wallAt(v: { grid: string[][]; w: number; h: number }, x: number, y: number) {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= v.w || cy >= v.h) return true;
  const ch = v.grid[cy]?.[cx] ?? '';
  if (isSolidChar(ch)) return true;
  if (!isDiagChar(ch)) return false;
  const fx = x - cx, fy = y - cy;
  return ch === '7' ? fx + fy < 1 : ch === '9' ? fx > fy : ch === '3' ? fx + fy > 1 : fy > fx;
}
/* How far a hinged body turns each way from its start before it meets a static wall: [−deg, +deg] in quarter degrees,
   at most `max`. Its outline is sampled every 0.2 tiles (corners included); points already in a wall at the start
   don't count (a plank's end through a post). Our own trig, so the server and every browser agree. */
function seesawReach(v: { grid: string[][]; w: number; h: number }, c: Contraption, max: number): [number, number] {
  const pts: Pt[] = [];
  for (const p of solidPartsOf(c)) {
    if (p.k === 'circle') {
      for (let i = 0; i < 16; i++) pts.push([p.x + p.r * dcos((i * Math.PI) / 8), p.y + p.r * dsin((i * Math.PI) / 8)]);
      continue;
    }
    const ring = p.k === 'poly' ? p.pts : p.w.pts;
    const closed = p.k === 'poly' || !!p.w.closed;
    for (let i = 0; i < ring.length - (closed ? 0 : 1); i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.2));
      for (let k = 0; k < n; k++) pts.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    }
    if (!closed && ring.length) pts.push(ring[ring.length - 1]);
  }
  const at = (deg: number, q: Pt): Pt => {
    const [co, si] = turnOf(deg);
    return [c.x + q[0] * co - q[1] * si, c.y + q[0] * si + q[1] * co];
  };
  const live = pts.filter((q) => !wallAt(v, ...at(c.angle, q)));
  const out: [number, number] = [-max, max];
  for (const side of [-1, 1] as const) {
    for (let k = 1; k <= max * 4; k++) {
      const deg = c.angle + (side * k) / 4;
      if (live.some((q) => wallAt(v, ...at(deg, q)))) {
        out[side < 0 ? 0 : 1] = (side * (k - 1)) / 4;
        break;
      }
    }
  }
  return out;
}
/* a see-saw's limits with no limits of its own (SEESAW_TIP_LIVE): to the floor or a wall, within its tilt (seesawMax) */
function seesawLim(map: ParsedMap, c: Contraption): [number, number] {
  const v = (c.layer ? map.layers?.[c.layer] : null) ?? map;
  const max = seesawMax(c);
  const [lo, hi] = seesawReach(v, c, max);
  if (lo > -SEESAW_TIP.min && hi < SEESAW_TIP.min) return [-SEESAW_TIP.min, SEESAW_TIP.min];
  const pad = (r: number) => (Math.abs(r) >= max ? r : Math.sign(r) * Math.max(0, Math.abs(r) - SEESAW_TIP.pad));
  return [pad(lo), pad(hi)];
}
const CLOCK1: Clock = { t0: 0, m0: 0, rate: 1 };
const clockAt = (k: Clock, t: number) => k.m0 + k.rate * (t - k.t0);
/* collision category of the free props (air.ts has 1 to 0x10, eggball 0x20) */
export const CAT_PROP = 0x40;
/* a metal prop's density as a multiple of its weight setting's (a Normal metal block is about 2.7 Heavy wooden ones
   of its size), and its drag across the floor (top-down: it stops quickly once nothing pushes it) */
const METAL_DENS = 8, METAL_DRAG = 1.4;
/* A simple polygon's triangles (ear clipping, in its own winding; tiny slivers dropped). */
function triangulate(ring: Pt[]): Pt[][] {
  let pts = ring.slice();
  if (pts.length > 2 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  if (pts.length < 3) return [];
  const sgn = ringMass(pts)[0] < 0 ? -1 : 1;
  const cross = (a: Pt, b: Pt, c: Pt) => ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * sgn;
  const inTri = (p: Pt, a: Pt, b: Pt, c: Pt) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
  const out: Pt[][] = [];
  let guard = pts.length * pts.length;
  while (pts.length > 3 && guard-- > 0) {
    let cut = -1;
    for (let i = 0; i < pts.length && cut < 0; i++) {
      const a = pts[(i + pts.length - 1) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      if (cross(a, b, c) <= 1e-12) continue;
      let ok = true;
      for (let j = 0; j < pts.length && ok; j++) {
        const q = pts[j];
        if (q === a || q === b || q === c) continue;
        if (inTri(q, a, b, c)) ok = false;
      }
      if (ok) cut = i;
    }
    if (cut < 0) break;
    const a = pts[(cut + pts.length - 1) % pts.length], b = pts[cut], c = pts[(cut + 1) % pts.length];
    if (Math.abs(cross(a, b, c)) > 1e-4) out.push([a, b, c]);
    pts = pts.filter((_, k) => k !== cut);
  }
  if (pts.length === 3 && Math.abs(cross(pts[0], pts[1], pts[2])) > 1e-4) out.push(pts);
  return out;
}
/* the most slots a world can have with dots (a slot's index is one byte on the wire) */
const CT_DOT_SLOTS = 255;
/* a motor's angle in degrees at tick t (fractions too, for drawing), followers by their leader */
export function ctMotorDeg(cw: CtWorld, i: number, t: number, depth = 0): number {
  const lv = cw.list[i];
  const c = lv.c;
  if (lv.lead !== undefined && depth < 12) {
    const L = cw.list[lv.lead];
    return c.angle + (c.phase ?? 0) + (c.ratio ?? -1) * (ctMotorDeg(cw, lv.lead, t, depth + 1) - L.c.angle);
  }
  return motorDegAt(c, lv.clock ? clockAt(lv.clock, t) : t);
}
/* how big a correction on a pose is, in tiles at the body's far edge (prediction's measure) */
export function poseShift(a: CtPose, b: CtPose, reach: number) {
  if (a.shots && b.shots) {
    let m = 0;
    for (let k = 0; k < Math.min(a.shots.length, b.shots.length); k++) {
      const d = Math.hypot(a.shots[k][0] - b.shots[k][0], a.shots[k][1] - b.shots[k][1]);
      if (d === d) m = Math.max(m, d);
    }
    return m;
  }
  if (a.planks && b.planks) {
    let m = 0;
    for (let k = 0; k < a.planks.length; k++) m = Math.max(m, Math.hypot(a.planks[k][0] - (b.planks[k]?.[0] ?? 0), a.planks[k][1] - (b.planks[k]?.[1] ?? 0)));
    return m;
  }
  let da = a.a - b.a;
  da -= 360 * Math.round(da / 360);
  return Math.hypot(a.x - b.x, a.y - b.y) + Math.abs(da * RAD) * reach;
}

/* ---------- the live world's records, as prediction reads and sets them (pred-out slice E) ----------
 Moved here unchanged from contraptions.ts, which imports them back and re-exports them (the same store: one CtWorld
 per world, made by buildContraptions or ctSyncBodies there), so the page's prediction, drawing and replay skip read a
 world's props with no sim module behind them. A world here is only a key (the page's records world or the engine's).
 (Vec2: the geometry leaf's, simData/geom.ts; every body's setters copy x and y and keep nothing.) */
type World = object;
const worlds = new WeakMap<World, CtWorld>();
export const ctWorldOf = (w: World | null | undefined): CtWorld | null => (w ? worlds.get(w) ?? null : null);

/* how many ticks of its own dot states prediction keeps, and the speed jump (tiles/s) that sends a dot at once */
const DOT_HIST = 64;
/* Prediction, after each step to tick t: every dot's state, kept by tick, for snapshots that don't carry it. */
export function ctDotsStepped(world: World, t: number) {
  const cw = worlds.get(world);
  const h = cw?.dotHist;
  if (!h || cw!.auth) return;
  const r = ((t % DOT_HIST) + DOT_HIST) % DOT_HIST;
  h.t[r] = t;
  let k = 0;
  for (const s of cw!.slots) {
    if (s.t !== SLOT_DOT) continue;
    const v = dotState(s.b!, s.o![0], s.o![1]), o = (r * h.n + k++) * 4;
    h.v[o] = v[0]; h.v[o + 1] = v[1]; h.v[o + 2] = v[2]; h.v[o + 3] = v[3];
  }
}
function dotState(b: Body, ox: number, oy: number): number[] {
  const p = b.getPosition(), v = b.getLinearVelocity();
  return [Math.max(0, Math.min(65535, Math.round((p.x - ox) * DOT_Q))), Math.max(0, Math.min(65535, Math.round((p.y - oy) * DOT_Q))), Math.max(-32768, Math.min(32767, Math.round(v.x * DOT_QV))), Math.max(-32768, Math.min(32767, Math.round(v.y * DOT_QV)))];
}
function dotSet(b: Body, ox: number, oy: number, v: number[]) {
  const x = ox + v[0] / DOT_Q, y = oy + v[1] / DOT_Q, vx = v[2] / DOT_QV, vy = v[3] / DOT_QV;
  const p = b.getPosition(), w = b.getLinearVelocity();
  if (p.x !== x || p.y !== y) b.setTransform(Vec2(x, y), 0);
  if (w.x !== vx || w.y !== vy) b.setLinearVelocity(Vec2(vx, vy));
}

const MARK = 0xc7;
/* wire 3 (shared/wireLive.ts WIRE_PROPS_F32): the same block with a hinge, slide, crate, free body or shot as the body's own
   float32 state: x, y, angle, vx, vy, spin (a crate's floor byte after; a shot's flag and tick before) */
const MARK3 = 0xc8;

/* a slot's state now: the values that go on the wire */
function slotState(cw: CtWorld, s: Slot, t: number): number[] {
  if (s.t === SLOT_DOT) return dotState(s.b!, s.o![0], s.o![1]);
  if (s.t === SLOT_BODY) {
    const b = s.b!, p = b.getPosition(), v = b.getLinearVelocity();
    return [p.x, p.y, b.getAngle(), v.x, v.y, b.getAngularVelocity()];
  }
  const lv = cw.list[s.li];
  const b = lv.body;
  switch (s.t) {
    case SLOT_MOTOR: return [lv.clock!.rate, lv.clock!.t0, lv.clock!.m0];
    case SLOT_HINGE: return [b!.getAngle() - lv.ha, b!.getAngularVelocity()];
    case SLOT_SLIDE: {
      const p = b!.getPosition(), v = b!.getLinearVelocity();
      return [(p.x - lv.hx) * lv.ux! + (p.y - lv.hy) * lv.uy!, v.x * lv.ux! + v.y * lv.uy!];
    }
    case SLOT_FREE: {
      /* (and its floor, a crate's changes on stairs: the 7th value, a byte) */
      const p = b!.getPosition(), v = b!.getLinearVelocity();
      return [p.x, p.y, b!.getAngle() - lv.ha, v.x, v.y, b!.getAngularVelocity(), lv.l];
    }
    case SLOT_GLASS: return [!lv.until ? 0 : lv.until < 0 ? 65535 : Math.max(1, Math.min(65534, lv.until - t))];
    case SLOT_BRIDGE: return lv.planks!.flatMap((p) => [p.getAngle(), p.getAngularVelocity()]);
    case SLOT_DROP: return [lv.drop!.ph, lv.drop!.t0];
    case SLOT_SHOT: {
      const sb = lv.shots![s.k!], at = lv.shotAt![s.k!];
      if (!at) return [0, 0, 0, 0, 0, 0];
      const p = sb.getPosition(), v = sb.getLinearVelocity();
      return [1, at, p.x, p.y, v.x, v.y];
    }
  }
  return [];
}

function recRead3(ty: number, dv: DataView, bytes: Uint8Array, o: number, t: number): [number[], number] | null {
  switch (ty) {
    case SLOT_HINGE: case SLOT_SLIDE: case SLOT_BODY: case SLOT_FREE: {
      const v: number[] = [];
      for (let k = 0; k < 6; k++) v.push(dv.getFloat32(o + k * 4, true));
      if (ty === SLOT_FREE) v.push(bytes[o + 24]);
      return [v, SLOT_BYTES3[ty]];
    }
    case SLOT_SHOT: {
      const v = [bytes[o], dv.getUint32(o + 1, true)];
      for (let k = 0; k < 4; k++) v.push(dv.getFloat32(o + 5 + k * 4, true));
      return [v, SLOT_BYTES3[ty]];
    }
    case SLOT_BRIDGE: {
      const n = bytes[o], v: number[] = [];
      for (let k = 0; k < 6 * n; k++) v.push(dv.getFloat32(o + 1 + k * 4, true));
      return [v, 1 + 24 * n];
    }
    default: return recRead(ty, dv, bytes, o, t);
  }
}

/* one slot's record read back (the inverse of recWrite): its values as decoded, and how many bytes it took; null for
   a record that doesn't fit */
function recRead(ty: number, dv: DataView, bytes: Uint8Array, o: number, t: number): [number[], number] | null {
  let v: number[];
  switch (ty) {
    case SLOT_MOTOR: v = [dv.getInt8(o), dv.getUint32(o + 1, true), dv.getInt32(o + 5, true)]; break;
    case SLOT_HINGE: case SLOT_SLIDE: v = [dv.getFloat32(o, true), dv.getInt16(o + 4, true) / 256]; break;
    case SLOT_FREE: case SLOT_BODY:
      v = [dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true), dv.getInt16(o + 12, true) / 256, dv.getInt16(o + 14, true) / 256, dv.getInt16(o + 16, true) / 256];
      if (ty === SLOT_FREE) v.push(bytes[o + 18]);
      break;
    case SLOT_GLASS: {
      const u = dv.getUint16(o, true);
      v = [u === 0 ? 0 : u === 65535 ? -1 : t + u];
      break;
    }
    case SLOT_DOT: v = [dv.getUint16(o, true), dv.getUint16(o + 2, true), dv.getInt16(o + 4, true), dv.getInt16(o + 6, true)]; break;
    case SLOT_DROP: v = [bytes[o], dv.getUint32(o + 1, true)]; break;
    case SLOT_SHOT: v = [bytes[o], dv.getUint32(o + 1, true), dv.getFloat32(o + 5, true), dv.getFloat32(o + 9, true), dv.getInt16(o + 13, true) / 256, dv.getInt16(o + 15, true) / 256]; break;
    case SLOT_BRIDGE: {
      const k = bytes[o];
      v = [];
      for (let i = 0; i < k; i++) v.push(dv.getInt16(o + 1 + i * 3, true) / 8192, dv.getInt8(o + 3 + i * 3) / 16);
      return [v, 1 + 3 * k];
    }
    default: return null;
  }
  return [v, SLOT_BYTES[ty]];
}
/* a snapshot's props block read: each record's slot and values, in order; null when it isn't one (or names a slot the
   world hasn't got) */
/* (the third of each: wire 3's record is the body's own state, an absolute angle: a hinge, slide, crate or bridge) */
export function ctReadBlock(cw: CtWorld, bytes: Uint8Array | undefined, t: number): [number, number[], boolean][] | null {
  if (!bytes || bytes.length < 2 || (bytes[0] !== MARK && bytes[0] !== MARK3)) return null;
  const f32 = bytes[0] === MARK3;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes[1];
  const out: [number, number[], boolean][] = [];
  let o = 2;
  for (let r = 0; r < n && o < bytes.length; r++) {
    const j = bytes[o++];
    const s = cw.slots[j];
    if (!s) return null;
    const rec = f32 ? recRead3(s.t, dv, bytes, o, t) : recRead(s.t, dv, bytes, o, t);
    if (!rec) return null;
    out.push([j, rec[0], f32 && (s.t === SLOT_HINGE || s.t === SLOT_SLIDE || s.t === SLOT_FREE || s.t === SLOT_BRIDGE)]);
    o += rec[1];
  }
  return out;
}

/* Prediction: a snapshot's props block (tick t), kept as each slot's last word. */
export function ctTakeBlock(world: World, bytes: Uint8Array | undefined, t: number) {
  const cw = worlds.get(world);
  if (!cw) return;
  const recs = ctReadBlock(cw, bytes, t);
  if (!recs) return;
  for (const [j, v, abs] of recs) {
    cw.heard[j] = v;
    (cw.heardAbs ??= [])[j] = abs;
    if (cw.slots[j].t !== SLOT_BRIDGE) (cw.heardAt ??= [])[j] = t;
  }
}

/* Prediction (client/game/replaySkip.ts): every slot's state at tick t as slotState has it (the numbers a record is
   made of, before the wire rounds them); null for a dot (ctDotOwn has those, from the ring kept anyway) and for a world
   without slots. */
export function ctSlotStates(world: World, t: number): (number[] | null)[] | null {
  const cw = worlds.get(world);
  if (!cw || !cw.slots.length) return null;
  return cw.slots.map((s) => (s.t === SLOT_DOT ? null : slotState(cw, s, t)));
}
/* Prediction's own state of the d-th dot at tick t (the ring ctResetToHeard reads between a dot's sends), or null */
export function ctDotOwn(cw: CtWorld, d: number, t: number): number[] | null {
  const h = cw.dotHist;
  if (!h || d >= h.n) return null;
  const r = ((t % DOT_HIST) + DOT_HIST) % DOT_HIST;
  if (h.t[r] !== t) return null;
  const o = (r * h.n + d) * 4;
  return [h.v[o], h.v[o + 1], h.v[o + 2], h.v[o + 3]];
}

/* Prediction, at a snapshot before the replay: every prop as the server last had it (a slot never heard of stays as
   the map starts it). */
/* t: the snapshot's tick (a dot the snapshot didn't carry is put where prediction itself had it at t, when it has that,
   else to its last word) */
export function ctResetToHeard(world: World, t?: number) {
  const cw = worlds.get(world);
  if (!cw) return;
  const h = cw.dotHist, r = t === undefined ? -1 : ((t % DOT_HIST) + DOT_HIST) % DOT_HIST;
  const own = !!h && r >= 0 && h.t[r] === t;
  let k = 0;
  cw.slots.forEach((s, j) => {
    const v = cw.heard[j];
    if (s.t === SLOT_DOT) {
      const d = k++;
      if (!s.b) return;
      /* (between its sends: a moving dot runs on from prediction's own state; a whole interval without a word means the
         server's is the one last heard) */
      const at = cw.heardAt?.[j];
      if (s.every && own && at !== undefined && at !== t && t! - at < s.every) {
        const o = (r * h!.n + d) * 4;
        dotSet(s.b, s.o![0], s.o![1], [h!.v[o], h!.v[o + 1], h!.v[o + 2], h!.v[o + 3]]);
      } else if (v) dotSet(s.b, s.o![0], s.o![1], v);
      return;
    }
    if (s.t === SLOT_BODY) {
      if (!v || !s.b) return;
      s.b.setTransform(Vec2(v[0], v[1]), v[2]);
      s.b.setLinearVelocity(Vec2(v[3], v[4]));
      s.b.setAngularVelocity(v[5]);
      return;
    }
    const lv = cw.list[s.li];
    const b = lv.body;
    if (s.t === SLOT_MOTOR) {
      if (v) lv.clock = { rate: v[0], t0: v[1], m0: v[2] };
      return;
    }
    if (s.t === SLOT_GLASS) {
      const u = v ? v[0] : 0;
      lv.until = u;
      b!.setActive(!u);
      return;
    }
    /* (never heard of yet, just joined: it keeps what it has until its keyframe, at most half a second) */
    if (!v) return;
    if (s.t === SLOT_BRIDGE) return cw.heardAbs?.[j] ? setBridgeAbs(lv, v) : setBridge(lv, v);
    if (s.t === SLOT_DROP) {
      /* the dropper's phase (its anvil came in its own record just before): falling under gravity or held; top-down
         in play only once it's down */
      lv.drop = { ph: v[0], t0: v[1] };
      if (cw.gravity) b!.setGravityScale(v[0] === 1 ? 1 : 0);
      else b!.setActive(v[0] === 2);
      return;
    }
    if (s.t === SLOT_SHOT) {
      const sb = lv.shots![s.k!];
      lv.shotAt![s.k!] = v[0] ? v[1] : 0;
      sb.setActive(!!v[0]);
      if (v[0]) {
        sb.setTransform(Vec2(v[2], v[3]), 0);
        sb.setLinearVelocity(Vec2(v[4], v[5]));
        sb.setAngularVelocity(0);
      }
      return;
    }
    /* (a top-down dropper's anvil the server has down, while prediction has it out of play, having run on past its
       regrow: in play before its state is set. Its own record comes first and the dropper's, which puts it in play,
       after; Box2D keeps no speed set on a disabled body, so the anvil stood still through every replay while the
       server's slid on: incident ct-anvil-reset-speed) */
    if (lv.fam === 'drop' && !cw.gravity && !b!.isActive()) {
      const dj = cw.slots.findIndex((x) => x.t === SLOT_DROP && x.li === s.li);
      if (dj >= 0 && cw.heard[dj]?.[0] === 2) b!.setActive(true);
    }
    setProp(lv, s.t, v, !!cw.heardAbs?.[j]);
  });
}
/* (wire 3) a bridge's planks set to their own states, as the server has them */
function setBridgeAbs(lv: Live, v: number[]) {
  lv.planks!.forEach((p, k) => {
    const o = k * 6;
    if (v.length < o + 6) return;
    p.setTransform(Vec2(v[o], v[o + 1]), v[o + 2]);
    p.setLinearVelocity(Vec2(v[o + 3], v[o + 4]));
    p.setAngularVelocity(v[o + 5]);
  });
}
/* abs (wire 3): v is the body's own state, set as it is */
function setProp(lv: Live, t: number, v: number[], abs = false) {
  const b = lv.body!;
  if (abs) {
    b.setTransform(Vec2(v[0], v[1]), v[2]);
    b.setLinearVelocity(Vec2(v[3], v[4]));
    b.setAngularVelocity(v[5]);
    if (t === SLOT_FREE && v[6] !== undefined) lv.l = v[6];
    return;
  }
  if (t === SLOT_HINGE) {
    b.setTransform(Vec2(lv.hx, lv.hy), lv.ha + v[0]);
    b.setAngularVelocity(v[1]);
    /* the pin holds the anchor still, so its middle moves round it */
    const c = b.getWorldCenter();
    b.setLinearVelocity(Vec2(-v[1] * (c.y - lv.hy), v[1] * (c.x - lv.hx)));
  } else if (t === SLOT_SLIDE) {
    b.setTransform(Vec2(lv.hx + lv.ux! * v[0], lv.hy + lv.uy! * v[0]), lv.ha);
    b.setLinearVelocity(Vec2(lv.ux! * v[1], lv.uy! * v[1]));
    b.setAngularVelocity(0);
  } else {
    b.setTransform(Vec2(v[0], v[1]), lv.ha + v[2]);
    b.setLinearVelocity(Vec2(v[3], v[4]));
    b.setAngularVelocity(v[5]);
    if (v[6] !== undefined) lv.l = v[6];
  }
}
/* a bridge from its planks' angles: laid end to end from the anchor (each pinned to the last), and their speeds from
   the spins, joint by joint */
function setBridge(lv: Live, v: number[]) {
  let jx = lv.hx, jy = lv.hy, vx = 0, vy = 0;
  lv.planks!.forEach((p, k) => {
    const a = v[k * 2] ?? p.getAngle(), w = v[k * 2 + 1] ?? 0, L = lv.chords![k];
    const co = Math.cos(a), si = Math.sin(a);
    p.setTransform(Vec2(jx, jy), a);
    const c = p.getWorldCenter();
    p.setLinearVelocity(Vec2(vx - w * (c.y - jy), vy + w * (c.x - jx)));
    p.setAngularVelocity(w);
    const nx = jx + co * L, ny = jy + si * L;
    vx += -w * (ny - jy);
    vy += w * (nx - jx);
    jx = nx;
    jy = ny;
  });
}
/* Poses read from the world (prediction's, at its last step). */
export function ctPoses(world: World): CtPose[] {
  const cw = worlds.get(world);
  if (!cw) return [];
  return cw.list.map((lv) => {
    const l = lv.l ? { l: lv.l } : {};
    /* (every cannonball by its index, NaN when it isn't out) */
    if (lv.fam === 'launch') return { x: lv.hx, y: lv.hy, a: lv.c.angle, shots: lv.shots!.map((sb, k) => (lv.shotAt![k] ? [sb.getPosition().x, sb.getPosition().y] : [NaN, NaN]) as [number, number]), ...l };
    if (lv.fam === 'drop') {
      const b = lv.body!, p = b.getPosition();
      return { x: p.x, y: p.y, a: b.getAngle() / RAD, drop: [lv.drop!.ph, lv.drop!.t0] as [number, number], ...l };
    }
    if (lv.planks) return { x: lv.hx, y: lv.hy, a: 0, planks: lv.planks.map((p, k) => [p.getPosition().x, p.getPosition().y, p.getAngle() / RAD, lv.chords![k]] as [number, number, number, number]), ...l };
    const b = lv.body!;
    const p = b.getPosition();
    return { x: p.x, y: p.y, a: b.getAngle() / RAD, ...(lv.fam === 'glass' && lv.until ? { broken: true } : {}), ...l };
  });
}

/* ---------- the live world's builders (pred-e2) ----------
 Moved here unchanged from contraptions.ts, which re-exports them: the bodies, joints and sync slots of a map's
 contraptions (buildContraptionsBodies: buildContraptions less its contact listeners, which contraptions.ts adds after),
 another system's synced bodies (ctSyncBodies) and the motors at a tick (placeMotors), so a world built with no sim
 module behind it (client/game/pageWorld.ts) gets the same. Typed with the engine's world and bodies as the records
 above; the page passes its records. */
const CAT_WALL = 0x1, CAT_LIP = 0x10;

interface BuildP { wallFriction: number; wallRestitution: number; rubberRestitution: number; cushionRestitution: number; cushionFriction: number; stickyRestitution: number }
/* (bouncy: a moving part's bounce is a fixed 1.25 with no speed cap, so it stays mild) */
const MAT_REST: Record<Mat, number> = { rubber: 1.1, cushion: 0, sticky: 0.02, slick: 0.02, ice: 0.2, metal: 0.03, bouncy: 1.25 };
/* base densities: a hinge plank about a ball's mass per 2 tiles², a crate a little heavier */
const DENS: Record<CtFam, number> = { motor: 1, hinge: 0.35, slide: 0.6, free: 0.6, bridge: 0.5, glass: 1, drop: 0.6, launch: 0.6 };

/* Builds the contraptions into the world (physics.ts createWorld calls it before the layer masks). */
export function buildContraptionsBodies(world: BWorld, map: ParsedMap, P: BuildP): CtWorld | null {
  const list = contraptionsOf(map);
  if (!list.length) return null;
  const ground = world.createBody({ type: 'static' });
  ground.setUserData({ kind: 'ctground' });
  const cw: CtWorld = { list: [], slots: [], byId: new Map(), auth: false, feat: null, ground, breaks: new Set(), sent: [], heard: [], gravity: map.gravity, hasMotor: false, layered: isLayered(map), map };
  if (cw.layered) cw.stairs = stairsOf(map);
  list.forEach((c, i) => cw.byId.set(c.id, i));
  list.forEach((c, i) => {
    const fam = CT[c.kind].fam;
    const parts = fam === 'bridge' ? [] : solidPartsOf(c);
    const lv: Live = { i, c, fam, parts, body: null, hx: c.x, hy: c.y, ha: c.angle * RAD, l: c.layer ?? 0 };
    /* (each fixture solid only for balls on its floor, a multi-layer map's way: layers.ts; a dynamic body's floor is
       read in the pre-solve, physics.ts, from ctFloorOf) */
    const lm = cw.layered ? { lm: { floors: 1 << lv.l, tracks: ALL_TRACKS } } : {};
    cw.list.push(lv);
    if (fam === 'bridge') return buildBridge(world, cw, lv, map, P);
    if (fam === 'launch') return buildLauncher(world, cw, lv, map, P);
    const kin = fam === 'motor' || fam === 'glass';
    const body = world.createBody({ type: kin ? 'kinematic' : 'dynamic', position: Vec2(c.x, c.y), angle: lv.ha, allowSleep: false, bullet: false });
    body.setUserData(kin ? { kind: 'wall', sub: 'ct', ct: i } : { kind: 'prop', ct: i });
    lv.body = body;
    const dens = DENS[fam] * (c.mass ?? CT[c.kind].dflt.mass ?? 1) * (c.mat === 'metal' ? METAL_DENS : 1);
    /* crates and sliders meet walls; hinged and sprung props hang on their pins and pass through walls */
    const mask = fam === 'free' || fam === 'drop' || (fam === 'slide' && c.kind === 'slider') ? 0xffff & ~CAT_LIP : 0xffff & ~(CAT_WALL | CAT_LIP);
    const filt = kin ? { filterCategoryBits: CAT_WALL } : { filterCategoryBits: CAT_PROP, filterMaskBits: mask };
    /* (a material code the world's pre-solve reads, as a drawn wall's: 0 plain, never the tile under it) */
    const mat = { mat: c.mat ? MAT_CODE[c.mat] : 0 };
    const rest = c.mat ? MAT_REST[c.mat] : P.wallRestitution;
    let area = 0, mx = 0, my = 0, inertia = 0;
    for (const p of parts) {
      /* (a trampoline's pad is light and lively: the spring does the throwing) */
      /* (a crate slides: on a gravity map its floor friction must stay under what a ball can push, unless it's heavy) */
      /* (materials: rubber bounces and barely grips, ice no grip at all; contact with a ball mixes the two frictions) */
      const fx = { friction: c.mat === 'ice' ? 0 : c.mat === 'rubber' ? 0.1 : c.mat === 'metal' ? 0.12 : c.kind === 'crate' ? 0.2 : P.wallFriction, restitution: c.kind === 'tramp' ? 0.5 : rest, density: kin ? 0 : c.kind === 'tramp' ? dens * 0.3 : dens, ...filt };
      if (p.k === 'poly') body.createFixture({ shape: new Polygon(p.pts.map((q) => Vec2(q[0], q[1]))), ...fx }).setUserData({ ct: i, ...mat, ...(kin ? lm : {}) });
      else if (p.k === 'circle') body.createFixture({ shape: new Circle(Vec2(p.x, p.y), p.r), ...fx }).setUserData({ ct: i, ...mat, ...(kin ? lm : {}) });
      else if (!kin && fam === 'free') {
        /* a movable shape: solid pieces (its outline in triangles, holes filled), so it meets walls and other props as
           well as balls, and gets its mass from them */
        if (!p.w.closed) continue;
        for (const tri of triangulate(p.w.pts)) {
          try {
            body.createFixture({ shape: new Polygon(tri.map((q) => Vec2(q[0], q[1]))), ...fx }).setUserData({ ct: i, ...mat });
          } catch { /* a sliver too thin for Box2D: its neighbours cover it */ }
        }
      } else {
        const w = p.w;
        const wm = w.mat ? { mat: MAT_CODE[w.mat] } : mat;
        body.createFixture({ shape: new Chain(w.pts.map((q) => Vec2(q[0], q[1])), !!w.closed), ...fx, density: 0 }).setUserData({ ct: i, ...wm, ...(kin ? lm : {}) });
        for (const hl of w.holes ?? []) body.createFixture({ shape: new Chain(hl.map((q) => Vec2(q[0], q[1])), true), ...fx, density: 0 }).setUserData({ ct: i, ...wm, ...(kin ? lm : {}) });
        if (!kin && w.closed) {
          /* (each wall by its outside's winding, so holes take away) */
          const sw = ringMass(w.pts)[0] < 0 ? -1 : 1;
          for (const ring of [w.pts, ...(w.holes ?? [])]) {
            const [a, cx, cy, I] = ringMass(ring);
            area += a * sw; mx += cx * sw; my += cy * sw; inertia += I * sw;
          }
        }
      }
    }
    if (!kin && area > 1e-6) {
      /* a CAD body is chains (they have no mass of their own): its mass from its area, our own sums (I about the
         anchor, as Box2D's mass data takes it) */
      body.setMassData({ mass: area * dens, center: Vec2(mx / area, my / area), I: inertia * dens });
    }
    if (kin) {
      if (fam === 'motor') {
        cw.hasMotor = true;
        if (c.wire) {
          lv.clock = { ...CLOCK1, rate: c.act === 'stop' || c.act === 'reverse' ? 1 : c.act === 'toggle' ? 0 : 0 };
          lv.on = false;
          const f = map.byCell[c.wire[1] * map.w + c.wire[0]]?.find((k) => map.features[k].type === 'button');
          lv.btn = f;
        }
      } else lv.until = 0;
      return;
    }
    lv.mass = body.getMass();
    const lc = body.getLocalCenter();
    lv.inertia = body.getInertia() + lv.mass * (lc.x * lc.x + lc.y * lc.y);
    if (fam === 'hinge') {
      const lim = SEESAW_TIP_LIVE && c.kind === 'seesaw' && !c.lim && !c.free ? seesawLim(map, c) : ctLim(c);
      lv.joint = world.createJoint(new RevoluteJoint({ enableLimit: !!lim, lowerAngle: lim ? lim[0] * RAD : 0, upperAngle: lim ? lim[1] * RAD : 0 }, ground, body, Vec2(c.x, c.y))) ?? undefined;
      /* (round an off-centre pin its middle moves too: damping that alone, as well as the spin, damps the swing as set) */
      const dmp = c.damp ?? CT[c.kind].dflt.damp ?? 0;
      body.setAngularDamping(dmp);
      body.setLinearDamping(dmp);
    } else if (fam === 'slide') {
      /* a slider runs along its angle from the anchor to len; a trampoline along its face's normal (up when level) */
      const [co, si] = turnOf(c.angle);
      const [ux, uy] = c.kind === 'tramp' ? [si, -co] : [co, si];
      lv.ux = ux;
      lv.uy = uy;
      const lo = c.kind === 'tramp' ? -(c.travel ?? CT.tramp.dflt.travel!) : 0, hi = c.kind === 'tramp' ? 0.15 : c.len ?? CT.slider.dflt.len!;
      lv.joint = world.createJoint(new PrismaticJoint({ enableLimit: true, lowerTranslation: lo, upperTranslation: hi }, ground, body, Vec2(c.x, c.y), Vec2(ux, uy))) ?? undefined;
      body.setLinearDamping(c.damp ?? CT[c.kind].dflt.damp ?? (c.kind === 'tramp' ? 0 : 1));
    } else if (fam === 'drop') {
      /* an anvil: held in its dropper (gravity off, pinned there each tick; top-down out of play until it slams down) */
      lv.drop = { ph: 0, t0: 0 };
      body.setGravityScale(0);
      body.setLinearDamping(map.gravity ? 0.05 : 6);
      body.setAngularDamping(map.gravity ? 0.3 : 6);
      if (!map.gravity) body.setActive(false);
      if (c.trig === 'button' && c.wire) lv.btn = map.byCell[c.wire[1] * map.w + c.wire[0]]?.find((k) => map.features[k].type === 'button');
    } else {
      /* a crate: drag across the floor top-down (an ice one hardly any), a little air on a gravity map */
      const drag = (c.damp ?? CT.crate.dflt.damp!) * (c.mat === 'ice' ? 0.15 : c.mat === 'metal' ? METAL_DRAG : 1);
      body.setLinearDamping(map.gravity ? 0.1 : drag);
      body.setAngularDamping(map.gravity ? 0.3 : drag * 1.5);
    }
  });
  /* gears: each follower's leader (a chain of them works; a loop is broken where it closes) */
  for (const lv of cw.list) {
    if (lv.fam !== 'motor' || !lv.c.gear) continue;
    const j = cw.byId.get(lv.c.gear);
    if (j === undefined || cw.list[j].fam !== 'motor') continue;
    let k: number | undefined = j, n = 0;
    while (k !== undefined && k !== lv.i && n++ < 12) k = cw.list[k].lead;
    if (k === lv.i) continue;
    lv.lead = j;
  }
  /* the sync slots, in map order: wired motors, then each free prop */
  for (const lv of cw.list) {
    if (cw.slots.length >= CT_SLOTS) break;
    if (lv.fam === 'drop') {
      cw.slots.push({ t: SLOT_FREE, li: lv.i }, { t: SLOT_DROP, li: lv.i });
      continue;
    }
    if (lv.fam === 'launch') {
      lv.shots!.forEach((_, k) => cw.slots.push({ t: SLOT_SHOT, li: lv.i, k }));
      continue;
    }
    const t = lv.fam === 'motor' ? (lv.clock ? SLOT_MOTOR : -1) : lv.fam === 'hinge' ? SLOT_HINGE : lv.fam === 'slide' ? SLOT_SLIDE : lv.fam === 'free' ? SLOT_FREE : lv.fam === 'glass' ? SLOT_GLASS : lv.fam === 'bridge' && lv.planks?.length ? SLOT_BRIDGE : -1;
    if (t >= 0) cw.slots.push({ t, li: lv.i });
  }
  cw.sticky = cw.list.some((l) => (l.c.mat === 'sticky' || l.c.mat === 'slick') && l.body);
  cw.hasDrop = cw.list.some((l) => l.fam === 'drop' || l.fam === 'launch');
  worlds.set(world, cw);
  /* motors start where tick 0 has them */
  placeMotors(cw, 0);
  return cw;
}

/* A rope bridge (gravity maps): planks hanging between the anchor and the far end in a slight sag, each pinned to the
   next at their ends, the first and last to the ground. */
/* A cannonball launcher: its few cannonballs, each a heavy fast round prop (out of play until fired). */
function buildLauncher(world: BWorld, cw: CtWorld, lv: Live, map: ParsedMap, P: BuildP) {
  const c = lv.c;
  const b0 = bodyOf(c);
  const r = b0.k === 'disc' ? b0.r : 0.45;
  const dens = DENS.launch * (c.mass ?? CT.launcher.dflt.mass!);
  lv.shots = [];
  lv.shotAt = [];
  lv.shotHit = new Set();
  for (let k = 0; k < LAUNCH_POOL; k++) {
    const body = world.createBody({ type: 'dynamic', position: Vec2(c.x, c.y), allowSleep: false, bullet: true });
    body.setUserData({ kind: 'prop', ct: lv.i, shot: k });
    body.createFixture({ shape: new Circle(r), density: dens, friction: 0.2, restitution: 0.5, filterCategoryBits: CAT_PROP, filterMaskBits: 0xffff & ~CAT_LIP }).setUserData({ ct: lv.i, shot: k, mat: 0 });
    body.setLinearDamping(map.gravity ? 0 : 0.15);
    body.setActive(false);
    lv.shots.push(body);
    lv.shotAt.push(0);
  }
  if ((c.trig ?? (c.wire ? 'button' : 'timer')) === 'button' && c.wire) lv.btn = map.byCell[c.wire[1] * map.w + c.wire[0]]?.find((k) => map.features[k].type === 'button');
  void P;
  void cw;
}

function buildBridge(world: BWorld, cw: CtWorld, lv: Live, map: ParsedMap, P: BuildP) {
  const c = lv.c;
  const n = c.segs ?? CT.bridge.dflt.segs!;
  const ax = c.x, ay = c.y, bx = c.ex!, by = c.ey!;
  const dx = bx - ax, dy = by - ay, L = Math.sqrt(dx * dx + dy * dy);
  /* sag: len is the rope's length over the gap (1 to 1.5); a parabola that deep */
  const slack = (c.len ?? 1.04) - 1;
  const depth = L * Math.sqrt(Math.max(0, slack) * 3 / 8);
  const nx = -dy / L, ny = dx / L;
  /* down is +y: the sag goes the way of gravity */
  const sd = ny >= 0 ? 1 : -1;
  const pts: Pt[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, d = 4 * depth * t * (1 - t) * sd;
    pts.push([ax + dx * t + nx * d, ay + dy * t + ny * d]);
  }
  const th = c.body?.k === 'bar' ? c.body.h : 0.3;
  const dens = DENS.bridge * (c.mass ?? 1);
  lv.planks = [];
  lv.chords = [];
  let prev: Body = cw.ground;
  for (let k = 0; k < n; k++) {
    const p = pts[k], q = pts[k + 1];
    const ex = q[0] - p[0], ey = q[1] - p[1], len = Math.sqrt(ex * ex + ey * ey);
    const a = Math.atan2(ey, ex);
    const body = world.createBody({ type: 'dynamic', position: Vec2(p[0], p[1]), angle: a, allowSleep: false });
    body.setUserData({ kind: 'prop', ct: lv.i, seg: k });
    body.createFixture({ shape: new Box(len / 2, th / 2, Vec2(len / 2, 0), 0), density: dens, friction: P.wallFriction, restitution: 0.05, filterCategoryBits: CAT_PROP, filterMaskBits: 0xffff & ~(CAT_WALL | CAT_LIP) }).setUserData({ ct: lv.i });
    body.setAngularDamping(2);
    body.setLinearDamping(0.4);
    world.createJoint(new RevoluteJoint({}, prev, body, Vec2(p[0], p[1])));
    lv.planks.push(body);
    lv.chords.push(len);
    prev = body;
  }
  world.createJoint(new RevoluteJoint({}, prev, cw.ground, Vec2(bx, by)));
  lv.hx = ax;
  lv.hy = ay;
  lv.ha = 0;
  void map;
}

/* Another system's dynamic bodies synced the contraptions' way (the props block: 19 bytes a body when it moved, a
   keyframe every CT_KEYFRAME ticks, reset before prediction's replay). For anything with many small synced bodies
   (sand, ball-pit balls): call it right after createWorld with the same bodies in the same order on the server and in
   prediction (both build them from the map), and the room's snapshots and client.ts carry them with no more code.
   Returns the first slot's index, or -1 past CT_SLOTS. The bodies' own physics is the caller's.
   dot: small bodies that don't turn (fixed rotation), sent in 8 bytes each (dotState: x, y from the origin `dot` in
   DOT_Q ths of a tile, speeds in DOT_QV ths of a tile/s); the caller snaps them to that after each step on both sides
   (dotSnap), so prediction resets to the server's exact state. Dots may go past CT_SLOTS, up to CT_DOT_SLOTS slots in
   all. keyframe: their own keyframe interval (ticks). every: a moving dot goes out every this many ticks (staggered),
   or at once when its speed jumps (a hit); in between prediction runs it on from its own last state (ctDotsStepped,
   called after each of its steps), so a pit of moving balls costs a third of the bytes. */
export function ctSyncBodies(world: BWorld, bodies: readonly Body[], opts: { dot?: [number, number]; keyframe?: number; every?: number } = {}): number {
  let cw = worlds.get(world);
  if (!cw) {
    const ground = world.createBody({ type: 'static' });
    ground.setUserData({ kind: 'ctground' });
    cw = { list: [], slots: [], byId: new Map(), auth: false, feat: null, ground, breaks: new Set(), sent: [], heard: [], gravity: world.getGravity().y, hasMotor: false };
    worlds.set(world, cw);
  }
  if (cw.slots.length + bodies.length > (opts.dot ? CT_DOT_SLOTS : CT_SLOTS)) return -1;
  const first = cw.slots.length;
  for (const b of bodies) cw.slots.push(opts.dot ? { t: SLOT_DOT, li: -1, b, o: opts.dot, ...(opts.keyframe ? { kf: opts.keyframe } : {}), ...(opts.every && opts.every > 1 ? { every: opts.every } : {}) } : { t: SLOT_BODY, li: -1, b });
  if (opts.dot) {
    const n = cw.slots.filter((x) => x.t === SLOT_DOT).length;
    cw.dotHist = { t: new Int32Array(DOT_HIST).fill(-1), v: new Int32Array(DOT_HIST * n * 4), n };
  }
  return first;
}

/* Every motor where tick t - 1 has it, turning at the speed that brings it to tick t's angle over the step (so the
   step sweeps balls with it and ends exactly on the curve; each tick starts again from the formula, nothing adds up). */
function placeMotors(cw: CtWorld, t: number) {
  for (const lv of cw.list) {
    if (lv.fam !== 'motor' || !lv.body) continue;
    const a0 = ctMotorDeg(cw, lv.i, t - 1), a1 = ctMotorDeg(cw, lv.i, t);
    let d = a1 - a0;
    d -= 360 * Math.round(d / 360);
    const w = a0 - 360 * Math.floor(a0 / 360);
    /* (the hazards' movers do the same with tracks: movers.ts driveKinematic) */
    driveKinematic(lv.body, lv.hx, lv.hy, w, lv.hx, lv.hy, w + d);
  }
}
