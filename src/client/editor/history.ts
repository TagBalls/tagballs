/* The editor's History list (Editor.tsx, the clock beside Undo and Redo): a short name for each step, worked out only
   while the list is open by comparing the map before and after it. History itself is Editor.tsx's undo and redo
   stacks; this only names what changed. */
import { LEGEND, type MapDef } from '../../shared/map';

/* the map's tile rows on every layer, ground first */
const layersOf = (d: MapDef): string[][] => [d.tiles, ...(d.layers ?? []).map((l) => l.tiles)];

/* what changed from a to b, in a word or two ("Wall ×12", "Erase", "Contraptions", "Rename") */
export function describeChange(a: MapDef, b: MapDef): string {
  if (a === b) return 'No change';
  const la = layersOf(a), lb = layersOf(b);
  if (la.length !== lb.length) return lb.length > la.length ? 'Add a layer' : 'Remove a layer';
  /* tiles: the piece painted most, or Erase when most cells went to floor or empty space */
  const put = new Map<string, number>(), gone = new Map<string, number>();
  let changed = 0, cleared = 0;
  for (let l = 0; l < la.length; l++) {
    const ra = la[l], rb = lb[l];
    if (ra === rb) continue;
    const n = Math.max(ra.length, rb.length);
    for (let y = 0; y < n; y++) {
      const sa = ra[y] ?? '', sb = rb[y] ?? '';
      if (sa === sb) continue;
      const m = Math.max(sa.length, sb.length);
      for (let x = 0; x < m; x++) {
        const ca = sa[x], cb = sb[x];
        if (ca === cb) continue;
        changed++;
        if (cb === undefined || cb === '.' || cb === ' ' || (l > 0 && cb === '#')) {
          cleared++;
          if (ca !== undefined) gone.set(ca, (gone.get(ca) ?? 0) + 1);
        } else put.set(cb, (put.get(cb) ?? 0) + 1);
      }
    }
  }
  if (changed && (a.tiles.length !== b.tiles.length || (a.tiles[0]?.length ?? 0) !== (b.tiles[0]?.length ?? 0))) return 'Resize';
  if (changed) {
    /* the same pieces taken away here and put down there: a move */
    if (cleared && put.size && [...put].every(([c, n]) => (gone.get(c) ?? 0) >= n) && [...gone].every(([c, n]) => (put.get(c) ?? 0) >= n)) return 'Move';
    if (cleared * 2 > changed) return changed > 1 ? `Erase ×${changed}` : 'Erase';
    const top = [...put].sort((p, q) => q[1] - p[1])[0];
    const name = LEGEND[top[0]]?.name ?? 'Tiles';
    /* (gate names are long: up to the first semicolon) */
    const short = name.split(';')[0];
    return changed > 1 ? `${short} ×${changed}` : short;
  }
  const diff = (k: keyof MapDef) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null);
  if (a.name !== b.name) return 'Rename';
  const parts: [keyof MapDef, string][] = [
    ['objects', 'Free objects'], ['contraptions', 'Contraptions'], ['tracks', 'Track'], ['race', 'Race course'], ['art', 'Map art'],
    ['links', 'Wire'], ['portals', 'Portal pair'], ['oneWay', 'Portal exit'], ['signs', 'Sign'], ['drawn', 'Drawn walls'], ['traps', 'Hazard settings'],
    ['marks', 'Mode pieces'], ['layers', 'Layer settings'], ['wallMat', 'Material'], ['wallStyle', 'Wall style'], ['shapes', 'Wall shapes'],
    ['spawnZones', 'Spawn zones'], ['holes', 'Holes'], ['pieceOpts', 'Piece settings'],
  ];
  for (const [k, label] of parts) if (k in a || k in b) if (diff(k)) return label;
  return 'Map settings';
}

/* "just now", "2 min ago" */
export function stepAgo(t: number | undefined): string {
  if (!t) return '';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 20) return 'just now';
  if (s < 3600) return s < 90 ? '1 min ago' : `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}
