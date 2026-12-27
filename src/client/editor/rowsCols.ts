import { LAYER_FIELDS, MAP_SIDE_MAX, MAP_SIDE_MIN, mapCell, type MapCell, type MapDef } from '../../shared/map';
import { MAP_AREA_LIMIT } from '../../shared/mapLimits';
import { nodeBox, transformNode, translate } from '../../shared/cad';
import { itemBounds, moveItem } from '../../shared/mapArt';
import { piecesOf } from './shapeOps';

type Axis = 'row' | 'col';
type Sym = 'none' | 'mirror' | 'rotate';
/* what a delete took with it */
interface Gone { wires: number; portals: number; objects: number; contraptions: number; tracks: number; signs: number; other: number }
const NONE: Gone = { wires: 0, portals: 0, objects: 0, contraptions: 0, tracks: 0, signs: 0, other: 0 };

const size = (def: MapDef) => ({ w: Math.max(0, ...def.tiles.map((r) => r.length)), h: def.tiles.length });
const lay = (p: MapCell) => (p as MapCell)[2] ?? 0;

/* One line edit: `n` lines at index `at` (insert: before line `at`, 0 to the size; delete: lines at to at + n - 1). */
interface Edit { axis: Axis; at: number; n: number; del: boolean; copy: boolean }

function apply(def: MapDef, e: Edit, gone: Gone): MapDef {
  const { axis, at, n, del } = e;
  const C = (x: number, y: number) => (axis === 'col' ? x : y);
  /* cells (whole numbers) and points (continuous) across the line */
  const mc = (c: number): number | null => (!del ? (c >= at ? c + n : c) : c < at ? c : c < at + n ? null : c - n);
  const mv = (v: number): number | null => (!del ? (v >= at ? v + n : v) : v < at ? v : v < at + n ? null : v - n);
  const cell = (p: MapCell): MapCell | null => {
    if (axis === 'col') { const x = mc(p[0]); return x === null ? null : mapCell(x, p[1], lay(p)); }
    const y = mc(p[1]);
    return y === null ? null : mapCell(p[0], y, lay(p));
  };
  const pt = (x: number, y: number): [number, number] | null => {
    if (axis === 'col') { const v = mv(x); return v === null ? null : [v, y]; }
    const v = mv(y);
    return v === null ? null : [x, v];
  };
  const keyMv = (k: string): string | null => {
    const m = /^(\d+),(\d+)$/.exec(k);
    if (!m) return k;
    const c = cell([+m[1], +m[2]] as MapCell);
    return c ? `${c[0]},${c[1]}` : null;
  };
  const rec = <T,>(r: Record<string, T> | undefined, count?: keyof Gone): Record<string, T> | undefined => {
    if (!r) return r;
    const out: Record<string, T> = {};
    for (const [k, v] of Object.entries(r)) {
      const k2 = keyMv(k);
      if (k2 === null) { if (count) gone[count]++; else gone.other++; continue; }
      out[k2] = v;
    }
    return Object.keys(out).length ? out : undefined;
  };
  const tiles = (rows: string[], fill = ' '): string[] => {
    const w = Math.max(0, ...rows.map((r) => r.length));
    if (axis === 'row') {
      if (del) return [...rows.slice(0, at), ...rows.slice(at + n)];
      const src = rows[Math.max(0, at - 1)] ?? rows[at] ?? fill.repeat(w);
      const add = Array.from({ length: n }, () => (e.copy ? src : fill.repeat(w)));
      return [...rows.slice(0, at), ...add, ...rows.slice(at)];
    }
    return rows.map((r) => {
      const row = r.padEnd(w, '#');
      if (del) return row.slice(0, at) + row.slice(at + n);
      const ch = e.copy ? row[Math.max(0, at - 1)] ?? fill : fill;
      return row.slice(0, at) + ch.repeat(n) + row.slice(at);
    });
  };
  /* curved pieces: moved with their side when wholly on one side of the line; one the line cuts (or a delete band
     holds) goes, its tiles staying plain walls */
  const shapes = (r: Record<string, string> | undefined): Record<string, string> | undefined => {
    if (!r) return r;
    const out: Record<string, string> = {};
    for (const pc of piecesOf({ shapes: r })) {
      const lo = C(pc.x, pc.y), hi = lo + (axis === 'col' ? pc.w : pc.h);
      const before = hi <= at, after = lo >= (del ? at + n : at);
      if (!before && !after) { gone.other++; continue; }
      const k2 = keyMv(pc.key);
      if (k2 === null) { gone.other++; continue; }
      out[k2] = r[pc.key];
    }
    return Object.keys(out).length ? out : undefined;
  };
  const layerFields = (src: Partial<MapDef>, out: Partial<MapDef>) => {
    for (const f of LAYER_FIELDS) {
      if (f === 'drawn') continue;
      const v = src[f] as Record<string, unknown> | undefined;
      if (v === undefined) continue;
      (out as Record<string, unknown>)[f] = f === 'shapes' ? shapes(v as Record<string, string>) : rec(v, f === 'signs' ? 'signs' : undefined);
    }
  };

  const out: MapDef = { ...def, tiles: tiles(def.tiles) };
  layerFields(def, out);
  /* wires: a target in the band goes; a button in it takes the wire */
  out.links = (def.links ?? []).flatMap((l) => {
    const b = cell(l.button);
    if (!b) { gone.wires += l.targets.length; return []; }
    const t = l.targets.flatMap((q) => { const c = cell(q); if (!c) gone.wires++; return c ? [c] : []; });
    return t.length ? [{ button: b, targets: t }] : [];
  });
  const pairs = (list: [MapCell, MapCell][] | undefined) => (list ?? []).flatMap(([a, b]) => { const a2 = cell(a), b2 = cell(b); if (!a2 || !b2) { gone.portals++; return []; } return [[a2, b2] as [MapCell, MapCell]]; });
  out.portals = pairs(def.portals);
  if (def.oneWay) out.oneWay = pairs(def.oneWay);
  if (def.oneWayWeight) {
    const w: Record<string, number> = {};
    for (const [k, v] of Object.entries(def.oneWayWeight)) {
      const [a, b] = k.split('>');
      const one = (s: string) => { const m = /^(\d+),(\d+)(?::(\d))?$/.exec(s); if (!m) return null; const c = cell(mapCell(+m[1], +m[2], m[3] ? +m[3] : 0)); return c ? `${c[0]},${c[1]}${lay(c) ? `:${lay(c)}` : ''}` : null; };
      const a2 = one(a ?? ''), b2 = one(b ?? '');
      if (a2 && b2) w[`${a2}>${b2}`] = v;
    }
    out.oneWayWeight = Object.keys(w).length ? w : undefined;
  }
  if (def.spawnZones) out.spawnZones = def.spawnZones.flatMap((z) => { const c = cell([z.x, z.y] as MapCell); if (!c) { gone.other++; return []; } return [{ ...z, x: c[0], y: c[1] }]; });
  if (def.objects) out.objects = def.objects.flatMap((o) => { const p = pt(o.x, o.y); if (!p) { gone.objects++; return []; } return [{ ...o, x: p[0], y: p[1] }]; });
  if (def.contraptions) out.contraptions = def.contraptions.flatMap((c) => {
    const p = pt(c.x, c.y);
    if (!p) { gone.contraptions++; return []; }
    const n2 = { ...c, x: p[0], y: p[1] };
    if (c.ex !== undefined) { const q = pt(c.ex, c.ey ?? c.y); if (!q) { gone.contraptions++; return []; } n2.ex = q[0]; n2.ey = q[1]; }
    if (c.wire) { const q = cell([c.wire[0], c.wire[1]] as MapCell); if (q) n2.wire = [q[0], q[1]]; else { delete n2.wire; delete n2.act; gone.wires++; } }
    return [n2];
  });
  if (def.tracks) out.tracks = def.tracks.flatMap((t) => {
    const pts = t.pts.map(([x, y]) => pt(x, y));
    if (pts.some((q) => !q)) { gone.tracks++; return []; }
    return [{ ...t, pts: pts as [number, number][] }];
  });
  if (def.marks) out.marks = def.marks.flatMap((k) => { const p = pt(k.x, k.y); if (!p) { gone.other++; return []; } return [{ ...k, x: p[0], y: p[1] }]; });
  if (def.race) out.race = { ...def.race, lines: def.race.lines.flatMap((l) => { const a = pt(l[0], l[1]), b = pt(l[2], l[3]); if (!a || !b) { gone.other++; return []; } return [[a[0], a[1], b[0], b[1]] as typeof l]; }) };
  /* drawn walls and map art: moved whole when past the line, gone when wholly in a deleted band, else as they are */
  const whole = (b: { x0: number; y0: number; x1: number; y1: number } | null): 'move' | 'gone' | 'stay' => {
    if (!b) return 'stay';
    const lo = C(b.x0, b.y0), hi = C(b.x1, b.y1);
    if (del && lo >= at && hi <= at + n) return 'gone';
    if (lo >= (del ? at + n : at)) return 'move';
    return 'stay';
  };
  const d = del ? -n : n;
  const shift = axis === 'col' ? translate(d, 0) : translate(0, d);
  const { w: W, h: H } = size(def);
  if (def.drawn) out.drawn = def.drawn.flatMap((nd) => { const k = whole(nodeBox(nd, { w: W, h: H })); if (k === 'gone') { gone.other++; return []; } return [k === 'move' ? transformNode(nd, shift) : nd]; });
  if (def.art) out.art = { ...def.art, layers: def.art.layers.map((L) => ({ ...L, items: L.items.flatMap((it) => { const k = whole(itemBounds(it, false)); if (k === 'gone') { gone.other++; return []; } return [k === 'move' ? moveItem(it, axis === 'col' ? d : 0, axis === 'row' ? d : 0) : it]; }) })) };
  /* terrain: (h + 1) rows of (w + 1) corner heights; new corners copy the line's own */
  if (def.terrain?.length) {
    const t = def.terrain;
    if (axis === 'row') out.terrain = del ? [...t.slice(0, at + 1), ...t.slice(at + n + 1)] : [...t.slice(0, at + 1), ...Array.from({ length: n }, () => t[at] ?? t[t.length - 1]), ...t.slice(at + 1)];
    else out.terrain = t.map((r) => (del ? r.slice(0, at + 1) + r.slice(at + n + 1) : r.slice(0, at + 1) + (r[at] ?? '0').repeat(n) + r.slice(at + 1)));
  }
  /* every layer the same (a floor's new lines are open air) */
  if (def.layers) out.layers = def.layers.map((L) => {
    const nl = { ...L, tiles: tiles(L.tiles, L.kind === 'floor' ? '#' : ' ') };
    layerFields(L, nl as Partial<MapDef>);
    return nl;
  });
  return out;
}

/* the edits for a command, mirrored with symmetry (latest index first, so the earlier ones still point right) */
function edits(def: MapDef, axis: Axis, at: number, n: number, del: boolean, copy: boolean, sym: Sym): Edit[] {
  const { w, h } = size(def);
  const S = axis === 'col' ? w : h;
  const list: Edit[] = [{ axis, at, n, del, copy }];
  const mirrored = sym === 'rotate' || (sym === 'mirror' && axis === 'col');
  if (mirrored) {
    const at2 = del ? S - at - n : S - at;
    /* (the band and its mirror overlap: one edit, its middle the map's) */
    const overlap = del ? at2 < at + n && at < at2 + n : at2 === at;
    if (!overlap) list.push({ axis, at: at2, n, del, copy });
  }
  return list.sort((a, b) => b.at - a.at);
}

interface LinesResult { def: MapDef; gone: Gone; error?: string; lines: number }
/* Insert n rows or columns before line `at` (0 to the size), or delete n from line `at`; with symmetry the mirrored
   ones too. A change past the map's limits is refused with a plain error and the map unchanged. */
export function changeLines(def: MapDef, o: { axis: Axis; at: number; n: number; del: boolean; copy?: boolean; sym?: Sym }): LinesResult {
  const { w, h } = size(def);
  const S = o.axis === 'col' ? w : h;
  const n = Math.max(1, Math.floor(o.n));
  const at = Math.max(0, Math.min(o.del ? S - n : S, Math.floor(o.at)));
  const list = edits(def, o.axis, at, n, o.del, !!o.copy, o.sym ?? 'none');
  const total = n * list.length;
  const nS = o.del ? S - total : S + total;
  const word = o.axis === 'col' ? 'columns' : 'rows';
  if (o.del && at + n > S) return { def, gone: { ...NONE }, lines: 0, error: `There aren't that many ${word} there.` };
  if (nS < MAP_SIDE_MIN) return { def, gone: { ...NONE }, lines: 0, error: `A map is at least ${MAP_SIDE_MIN} ${word} ${o.axis === 'col' ? 'wide' : 'tall'}.` };
  if (nS > MAP_SIDE_MAX) return { def, gone: { ...NONE }, lines: 0, error: `A map is at most ${MAP_SIDE_MAX} tiles a side.` };
  const area = (o.axis === 'col' ? nS * h : w * nS) * (1 + (def.layers?.length ?? 0));
  if (area > MAP_AREA_LIMIT) return { def, gone: { ...NONE }, lines: 0, error: `A map is at most ${MAP_AREA_LIMIT.toLocaleString('en-US')} tiles in all.` };
  const gone: Gone = { ...NONE };
  let d = def;
  for (const e of list) d = apply(d, e, gone);
  return { def: d, gone, lines: total };
}

/* "2 portals and 1 wire went with it" */
export function goneText(g: Gone): string {
  const parts = ([
    ['portals', 'portal pair', 'portal pairs'], ['wires', 'wire', 'wires'], ['objects', 'object', 'objects'], ['contraptions', 'contraption', 'contraptions'],
    ['tracks', 'track', 'tracks'], ['signs', 'sign', 'signs'], ['other', 'other thing', 'other things'],
  ] as const).filter(([k]) => g[k]).map(([k, one, many]) => `${g[k]} ${g[k] === 1 ? one : many}`);
  if (!parts.length) return '';
  return `${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]} went with ${parts.length === 1 && (g.portals + g.wires + g.objects + g.contraptions + g.tracks + g.signs + g.other) === 1 ? 'it' : 'them'}`;
}

/* a wall round the map's edge, where the edge is floor or empty space (pieces on the edge stay): the Map tab's "Add a
   wall border", never done for you */
export function addBorder(def: MapDef): MapDef {
  const { w, h } = size(def);
  const tiles = def.tiles.map((r, y) => [...r.padEnd(w, ' ')].map((ch, x) => ((x === 0 || y === 0 || x === w - 1 || y === h - 1) && (ch === '.' || ch === ' ') ? '#' : ch)).join(''));
  return tiles.every((r, i) => r === def.tiles[i]) ? def : { ...def, tiles };
}
