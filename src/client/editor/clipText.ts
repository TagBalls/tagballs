/* A tile selection on the system clipboard (several maps at once, editor/tabsLive.ts), so it pastes into another
   editor tab, another browser tab or window, or another browser:
   - `application/x-tagballs-clip`: the clip as JSON (Chrome keeps it between its own tabs);
   - text/plain: a readable header and the tile rows, then one `tb1:` line with the same JSON. Plain tile rows pasted
     from anywhere (a text file, a forum post) paste as tiles.
   Anything read back is checked and cleaned with the map's own rules before it reaches the editor. */
import { LEGEND } from '../../shared/map';
import { CLIP_LOW, KEEP, PIECE_FIELDS, clipFrom, type Clip, type End, type P, type PieceField } from './ops';
import { cleanMore } from './clipMore';

export const CLIP_MIME = 'application/x-tagballs-clip';
const TAG = 'tb1:';
const MAX = 400;

export function clipText(c: Clip): string {
  const rows = c.tiles.map((r) => r.replace(/_/g, ' ').replace(/\s+$/, ''));
  return [`TagBalls map clip, ${c.w}×${c.h}. Paste it in the TagBalls editor.`, ...rows, `${TAG}${JSON.stringify(c)}`].join('\n');
}
export const clipJson = (c: Clip) => JSON.stringify(c);

/* a clip from clipboard data: the TagBalls type, else the text */
export function clipFromData(dt: DataTransfer | null): Clip | null {
  if (!dt) return null;
  try {
    const j = dt.getData(CLIP_MIME);
    if (j) {
      const c = cleanClip(JSON.parse(j));
      if (c) return c;
    }
  } catch {
    /* not ours */
  }
  return clipFromText(dt.getData('text/plain') || '');
}

/* the `tb1:` line, else rows of tile characters (spaces and _ leave a cell alone, ‗ is a low wall) */
function clipFromText(s: string): Clip | null {
  if (!s || s.length > 4_000_000) return null;
  const lines = s.replace(/\r/g, '').split('\n');
  const tagged = lines.find((l) => l.startsWith(TAG));
  if (tagged) {
    try {
      return cleanClip(JSON.parse(tagged.slice(TAG.length)));
    } catch {
      return null;
    }
  }
  const rows = lines.filter((l, i) => !(i === 0 && /^TagBalls/.test(l))).map((l) => l.replace(/\s+$/, ''));
  while (rows.length && !rows[0]) rows.shift();
  while (rows.length && !rows[rows.length - 1]) rows.pop();
  if (!rows.length || rows.length > MAX || rows.some((r) => r.length > MAX)) return null;
  /* every character a tile (or a cell left alone), and at least one real tile that isn't a letter, so a pasted
     sentence isn't taken for a map */
  const ok = rows.every((r) => [...r].every((ch) => ch === ' ' || ch === KEEP || ch === CLIP_LOW || LEGEND[ch]));
  const solid = rows.some((r) => /[#.]/.test(r));
  if (!ok || !solid) return null;
  return clipFrom({ tiles: rows.map((r) => r.replace(/ /g, KEEP)) });
}

const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
/* a clip as JSON from outside, cleaned: sizes, tiles the game knows, ends inside it, known settings, extras */
function cleanClip(v: unknown): Clip | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!int(o.w, 1, MAX) || !int(o.h, 1, MAX) || !Array.isArray(o.tiles)) return null;
  const w = o.w as number, h = o.h as number;
  const tiles: string[] = [];
  for (let y = 0; y < h; y++) {
    const r = typeof o.tiles[y] === 'string' ? (o.tiles[y] as string) : '';
    let line = '';
    for (let x = 0; x < w; x++) {
      const ch = r[x];
      line += ch && (ch === KEEP || ch === CLIP_LOW || LEGEND[ch]) ? ch : KEEP;
    }
    tiles.push(line);
  }
  const pt = (p: unknown): P | null => (Array.isArray(p) && int(p[0], -2000, 2000) && int(p[1], -2000, 2000) ? [p[0], p[1]] : null);
  /* (an end fixed on the map can't mean anything in another map: only ends inside the clip are kept) */
  const end = (e: unknown): End | null => {
    const q = e && typeof e === 'object' ? (e as Record<string, unknown>) : null;
    const p = pt(q?.p);
    return q && q.rel === true && p && p[0] >= 0 && p[1] >= 0 && p[0] < w && p[1] < h ? { rel: true, p } : null;
  };
  const arr = (x: unknown) => (Array.isArray(x) ? x.slice(0, 2000) : []);
  const links: Clip['links'] = [];
  for (const l of arr(o.links)) {
    const b = end(l?.button), t = arr(l?.targets).map(end).filter((e): e is End => !!e);
    if (b && t.length) links.push({ button: b, targets: t });
  }
  const pairs = (x: unknown) => arr(x).map((pr) => (Array.isArray(pr) ? [end(pr[0]), end(pr[1])] : [null, null])).filter((pr): pr is [End, End] => !!pr[0] && !!pr[1]);
  const zones: Clip['zones'] = [];
  for (const z of arr(o.zones)) {
    const p = pt(z?.p);
    if (p && (z.team === 1 || z.team === 2) && typeof z.r === 'number' && Number.isFinite(z.r)) zones.push({ team: z.team, p, r: Math.max(0, Math.min(20, z.r)) });
  }
  const rest: Clip['rest'] = [];
  for (const q of arr(o.rest)) {
    const p = pt(q?.p);
    if (p && typeof q.v === 'number' && Number.isFinite(q.v)) rest.push({ p, v: q.v });
  }
  const c: Clip = { w, h, tiles, links, portals: pairs(o.portals), oneWay: pairs(o.oneWay), zones, rest };
  const props: NonNullable<Clip['props']> = [];
  for (const q of arr(o.props)) {
    const p = pt(q?.p);
    if (p && (PIECE_FIELDS as readonly string[]).includes(q.f) && q.v !== undefined && JSON.stringify(q.v).length < 2000) props.push({ p, f: q.f as PieceField, v: q.v });
  }
  if (props.length) c.props = props;
  const wl = o.walls as Record<string, unknown> | undefined;
  if (wl && typeof wl === 'object') {
    const list = (x: unknown) => arr(x).map((s) => ({ p: pt(s?.p), v: s?.v })).filter((s): s is { p: P; v: string } => !!s.p && typeof s.v === 'string' && s.v.length < 40);
    const shapes = list(wl.shapes), styles = list(wl.styles);
    if (shapes.length || styles.length) c.walls = { ...(shapes.length ? { shapes } : {}), ...(styles.length ? { styles } : {}) };
  }
  const more = cleanMore(o.more, w, h);
  if (more) c.more = more;
  return c;
}
