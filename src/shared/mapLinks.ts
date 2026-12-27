/* What a map connects (the map viewer's "Show links", ui/mapViewer.tsx): portal pairs, one-way trips with their
   chance, and every wire from a button to what it controls (gates, bombs, button walls, lasers, spike traps, tracks,
   contraptions' motors). Pure, from the MapDef alone, so tests can drive it (scripts/map-links-test.ts). The editor
   draws the same links from the same fields (game/linkDraw.ts). */
import type { MapCell, MapDef } from './map';
import { LASER_CHAR, TRAP_CHAR } from './traps';

type WireKind = 'gate' | 'bomb' | 'wall' | 'laser' | 'trap' | 'track' | 'motor' | 'other';
interface MapLinks {
  /* two-way portal pairs */
  pairs: { a: MapCell; b: MapCell }[];
  /* one-way trips: share is this trip's chance among its portal's trips (1 when it has only one) */
  trips: { from: MapCell; to: MapCell; share: number }[];
  /* a button to one thing it controls (a contraption's motor: `at` is its anchor, in tile units) */
  wires: { button: MapCell; target: MapCell; kind: WireKind; at?: [number, number] }[];
}

const layerOf = (p: MapCell) => (p as MapCell)[2] ?? 0;
/* a cell's key, with its layer when it isn't the ground (as oneWayWeight keys are) */
export const cellKey = (p: MapCell) => `${p[0]},${p[1]}${layerOf(p) ? `:${layerOf(p)}` : ''}`;

const okCell = (p: unknown): p is MapCell => Array.isArray(p) && Number.isInteger(p[0]) && Number.isInteger(p[1]) && p[0] >= 0 && p[1] >= 0;

function charOf(def: MapDef, p: MapCell): string | undefined {
  const l = layerOf(p);
  const rows = l ? def.layers?.[l - 1]?.tiles : def.tiles;
  return rows?.[p[1]]?.[p[0]];
}

const GATE = 'gkhjUIJK';
function kindOf(def: MapDef, p: MapCell): WireKind {
  const c = charOf(def, p);
  if (c && GATE.includes(c)) return 'gate';
  if (c === '@') return 'bomb';
  if (c === 'd' || c === 'D') return 'wall';
  if (c === LASER_CHAR) return 'laser';
  if (c === TRAP_CHAR) return 'trap';
  /* a track is wired by the cell of its first point */
  if ((def.tracks ?? []).some((t) => t.pts?.length && Math.floor(t.pts[0][0]) === p[0] && Math.floor(t.pts[0][1]) === p[1] && (t.layer ?? 0) === layerOf(p))) return 'track';
  return 'other';
}

export function mapLinks(def: MapDef): MapLinks {
  const pairs: MapLinks['pairs'] = [];
  for (const pr of def.portals ?? []) if (Array.isArray(pr) && okCell(pr[0]) && okCell(pr[1])) pairs.push({ a: pr[0], b: pr[1] });
  const ow = (def.oneWay ?? []).filter((t) => Array.isArray(t) && okCell(t[0]) && okCell(t[1]));
  const w = (a: MapCell, b: MapCell) => {
    const n = def.oneWayWeight?.[`${cellKey(a)}>${cellKey(b)}`];
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 1;
  };
  const total = new Map<string, number>();
  for (const [a, b] of ow) total.set(cellKey(a), (total.get(cellKey(a)) ?? 0) + w(a, b));
  const trips = ow.map(([a, b]) => ({ from: a, to: b, share: w(a, b) / (total.get(cellKey(a)) || 1) }));
  const wires: MapLinks['wires'] = [];
  for (const l of def.links ?? []) {
    if (!l || !okCell(l.button) || !Array.isArray(l.targets)) continue;
    for (const t of l.targets) if (okCell(t)) wires.push({ button: l.button, target: t, kind: kindOf(def, t) });
  }
  /* contraptions' motors wired to a button (shared/contraptions.ts wire) */
  for (const c of def.contraptions ?? []) {
    const b = c?.wire;
    if (!okCell(b) || !Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
    const l = (c as { layer?: number }).layer ?? 0;
    const button = (l ? [b[0], b[1], l] : [b[0], b[1]]) as MapCell;
    const target = (l ? [Math.floor(c.x), Math.floor(c.y), l] : [Math.floor(c.x), Math.floor(c.y)]) as MapCell;
    wires.push({ button, target, kind: 'motor', at: [c.x, c.y] });
  }
  return { pairs, trips, wires };
}

/* the cells linked with this one: a portal's pair, a portal's trips (and, for an exit, every portal that sends there),
   a button's targets, a target's buttons. Empty: it links to nothing. */
export function linkPartners(l: MapLinks, p: MapCell): MapCell[] {
  const k = cellKey(p);
  const out = new Map<string, MapCell>();
  const add = (q: MapCell) => out.set(cellKey(q), q);
  for (const { a, b } of l.pairs) {
    if (cellKey(a) === k) add(b);
    if (cellKey(b) === k) add(a);
  }
  for (const t of l.trips) {
    if (cellKey(t.from) === k) add(t.to);
    if (cellKey(t.to) === k) add(t.from);
  }
  for (const wv of l.wires) {
    if (cellKey(wv.button) === k) add(wv.target);
    if (cellKey(wv.target) === k) add(wv.button);
  }
  out.delete(k);
  return [...out.values()];
}
