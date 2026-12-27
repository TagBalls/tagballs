/* After an edit that moves things (a turn or flip, editor/turnSel.ts), the map's lists and per-cell records keep the
   order they had: lifting and placing takes the moved entries out and appends them, so before this four turns gave
   back the same map with its links, portal pairs and settings in another order (other bytes when saved, and a bigger
   change sent to people editing with you). `cell` says where each cell went (unmoved cells stay). List entries are
   matched to their moved selves by id, by their cells moved, then by their first cell; anything new goes last in its
   own order. A field the map didn't have that came out empty is left out again. Tile rows and paths are never
   reordered. Pure. */
type P = [number, number];
type Any = Record<string, unknown>;
const isObj = (v: unknown): v is Any => !!v && typeof v === 'object' && !Array.isArray(v);
const isCell = (v: unknown): v is number[] => Array.isArray(v) && (v.length === 2 || v.length === 3) && v.every((n) => Number.isInteger(n));
const CELL_KEY = /^-?\d+,-?\d+(:\d+)?$/;
/* the lists whose entries are matched (a link's targets too) */
const LISTS = new Set(['links', 'portals', 'oneWay', 'spawnZones', 'objects', 'contraptions', 'tracks']);

/* a list entry with its ground cells moved: [x, y(, layer)] arrays and a spawn area's x, y */
function moved(v: unknown, cell: (p: P) => P, depth = 0): unknown {
  if (depth > 4) return v;
  if (isCell(v)) {
    if ((v[2] ?? 0) !== 0) return v;
    const q = cell([v[0], v[1]]);
    return v.length === 3 ? [q[0], q[1], v[2]] : q;
  }
  if (Array.isArray(v)) return v.map((x) => moved(x, cell, depth + 1));
  if (isObj(v)) {
    const out: Any = {};
    for (const [k, x] of Object.entries(v)) out[k] = moved(x, cell, depth + 1);
    if ('team' in v && Number.isInteger(v.x) && Number.isInteger(v.y)) [out.x, out.y] = cell([v.x as number, v.y as number]);
    return out;
  }
  return v;
}
const movedKey = (k: string, cell: (p: P) => P) => {
  const [xy, l] = k.split(':');
  if (l && l !== '0') return k;
  const [x, y] = xy.split(',').map(Number);
  const q = cell([x, y]);
  return `${q[0]},${q[1]}${l ? `:${l}` : ''}`;
};
const firstCell = (v: unknown): string | null => {
  if (isCell(v)) return JSON.stringify(v);
  if (Array.isArray(v)) { for (const x of v) { const c = firstCell(x); if (c) return c; } return null; }
  if (isObj(v)) for (const x of Object.values(v)) { const c = firstCell(x); if (c) return c; }
  return null;
};
const idOf = (v: unknown) => (isObj(v) && (typeof v.id === 'string' || typeof v.id === 'number') ? String(v.id) : null);

/* `after`'s entries in `before`'s order */
function list(before: unknown[], after: unknown[], cell: (p: P) => P, inner: boolean): unknown[] {
  const left = after.map((v, i) => ({ v, i, j: JSON.stringify(v), id: idOf(v), f: firstCell(v) }));
  const used = new Set<number>(), hit = new Map<number, (typeof left)[number]>();
  const keys = before.map((b) => {
    const m = moved(b, cell);
    return { id: idOf(b), j: JSON.stringify(m), f: firstCell(m) };
  });
  const find = (bi: number, pick: (e: (typeof left)[number]) => boolean) => {
    const e = left.find((x) => !used.has(x.i) && pick(x));
    if (e) { used.add(e.i); hit.set(bi, e); }
  };
  keys.forEach((k, bi) => find(bi, (e) => (k.id !== null ? e.id === k.id : e.j === k.j)));
  keys.forEach((k, bi) => { if (!hit.has(bi) && k.id === null && k.f) find(bi, (e) => e.f === k.f); });
  const out: unknown[] = [];
  before.forEach((b, bi) => {
    const e = hit.get(bi);
    if (!e) return;
    /* (a link's targets keep their order too) */
    if (inner && isObj(b) && isObj(e.v) && Array.isArray(b.targets) && Array.isArray(e.v.targets)) out.push(shallow(b, { ...e.v, targets: list(b.targets, e.v.targets, cell, false) }));
    else out.push(isObj(b) && isObj(e.v) ? shallow(b, e.v) : e.v);
  });
  for (const e of left) if (!used.has(e.i)) out.push(e.v);
  return out;
}
/* an object's keys in `before`'s order (new keys last) */
function shallow(before: Any, after: Any, key = (k: string) => k): Any {
  const out: Any = {};
  for (const k of Object.keys(before)) { const k2 = key(k); if (k2 in after && !(k2 in out)) out[k2] = after[k2]; }
  for (const [k, v] of Object.entries(after)) if (!(k in out)) out[k] = v;
  return out;
}

/* a list whose moved entries were taken out and put back at its end, changed (map art: a turned piece is another
   piece), back in their places: the entries that didn't move are found in order, the rest go back where the missing
   ones were. Unchanged when the counts don't fit. */
function backInPlace(before: unknown[], after: unknown[]): unknown[] {
  if (before.length !== after.length) return after;
  const missing: number[] = [];
  let j = 0;
  for (let i = 0; i < before.length; i++) {
    if (j < after.length && JSON.stringify(before[i]) === JSON.stringify(after[j])) j++;
    else missing.push(i);
  }
  if (after.length - j !== missing.length) return after;
  const out = before.slice();
  let k = j;
  for (const i of missing) out[i] = after[k++];
  for (let i = 0, u = 0; i < out.length; i++) if (!missing.includes(i)) out[i] = after[u++];
  return out;
}

const empty = (v: unknown) => v === undefined || (Array.isArray(v) && !v.length) || (isObj(v) && !Object.keys(v).length);
export function keepOrder<T extends object>(before: T, after: T, cell: (p: P) => P): T {
  const b = before as Any, a = after as Any;
  const out = shallow(b, a);
  for (const k of Object.keys(out)) {
    const bv = b[k], av = out[k];
    if (!(k in b) && empty(av)) { delete out[k]; continue; }
    if (LISTS.has(k) && Array.isArray(bv) && Array.isArray(av)) out[k] = list(bv, av, cell, k === 'links');
    else if (k === 'marks' && Array.isArray(bv) && Array.isArray(av)) out[k] = backInPlace(bv, av);
    else if (k === 'art' && isObj(bv) && isObj(av) && Array.isArray(bv.layers) && Array.isArray(av.layers)) {
      const byId = new Map((bv.layers as Any[]).map((L) => [L.id, L]));
      out[k] = { ...av, layers: (av.layers as Any[]).map((L) => { const B = byId.get(L.id); return B && Array.isArray(B.items) && Array.isArray(L.items) ? { ...L, items: backInPlace(B.items, L.items) } : L; }) };
    }
    else if (isObj(bv) && isObj(av) && Object.keys(bv).some((x) => CELL_KEY.test(x))) {
      /* a per-cell record: its keys moved, each value's own keys in their order */
      const r = shallow(bv, av, (x) => (CELL_KEY.test(x) ? movedKey(x, cell) : x));
      for (const x of Object.keys(bv)) {
        const x2 = CELL_KEY.test(x) ? movedKey(x, cell) : x;
        if (isObj(bv[x]) && isObj(r[x2])) r[x2] = shallow(bv[x] as Any, r[x2] as Any);
      }
      out[k] = r;
    }
  }
  return out as T;
}
