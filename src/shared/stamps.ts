/* Player stamps: limits and the clip check shared by the editor and the server (server/stamps.ts).
 A stamp's clip has the editor's clip shape (client/editor/ops.ts Clip): tiles plus the links, portal pairs, one-way
 portals, spawn zones and portal rest times inside it, every position relative to its top-left corner. */
import { LEGEND, LINK_TARGETS } from './map';
import { CAD_MAX_NODES, cleanCad, nodeCount, type CadNode } from './cad';
import { cleanStyle } from './wallShapes';

const STAMP_SIDE_MAX = 40;
export const STAMPS_PER_PLAYER = 100;
export const STAMP_NAME_MAX = 32;
export type StampSort = 'top' | 'new' | 'used';
export const STAMP_SORTS: StampSort[] = ['top', 'new', 'used'];

type P = [number, number];
interface End { rel: boolean; p: P }
export interface StampClip {
  w: number;
  h: number;
  tiles: string[];
  links: { button: End; targets: End[] }[];
  portals: [End, End][];
  oneWay: [End, End][];
  zones: { team: 1 | 2; p: P; r: number }[];
  rest: { p: P; v: number }[];
  /* a shape stamp ("My shapes" in the Draw wall tool): CAD shapes, positions relative to the stamp's top left. Its
     tiles are all '_' (it leaves the map's tiles alone). */
  cad?: CadNode[];
}
/* at most this many shapes, and parts, in one shape stamp */
const STAMP_CAD_MAX = 24;

export const CLIP_LOW = '\u2017';
/* map tiles, ' ' (background), '_' (leaves the map's tile alone) and a low wall */
const TILE_OK = new Set([...Object.keys(LEGEND), ' ', '_', CLIP_LOW]);

export const cleanStampName = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, STAMP_NAME_MAX) : '');

/* A clean copy of a clip, or why it can't be a stamp. Every feature must point at a cell inside the clip that holds
   the right tile (a button, a gate or bomb, a portal). */
export function checkStampClip(v: unknown): StampClip | string {
  if (!v || typeof v !== 'object') return 'No stamp to save.';
  const c = v as Record<string, unknown>;
  const w = c.w, h = c.h;
  if (!Number.isInteger(w) || !Number.isInteger(h) || (w as number) < 1 || (h as number) < 1) return 'No stamp to save.';
  if ((w as number) > STAMP_SIDE_MAX || (h as number) > STAMP_SIDE_MAX) return `Stamps are up to ${STAMP_SIDE_MAX}×${STAMP_SIDE_MAX}.`;
  const W = w as number, H = h as number;
  if (!Array.isArray(c.tiles) || c.tiles.length !== H) return 'That stamp is broken.';
  const tiles: string[] = [];
  for (const r of c.tiles) {
    if (typeof r !== 'string' || r.length !== W) return 'That stamp is broken.';
    for (const ch of r) if (!TILE_OK.has(ch)) return 'That stamp has a tile the editor doesn’t know.';
    tiles.push(r);
  }
  /* shapes: cleaned as the server keeps map shapes */
  let cad: CadNode[] | undefined;
  if (c.cad !== undefined) {
    if (!Array.isArray(c.cad) || !c.cad.length || c.cad.length > STAMP_CAD_MAX) return 'That stamp is broken.';
    const budget = { n: 0 };
    cad = (c.cad as unknown[]).map((n) => cleanCad(n, cleanStyle, budget)).filter((n): n is CadNode => !!n);
    if (cad.length !== c.cad.length || cad.reduce((s, n) => s + nodeCount(n), 0) > CAD_MAX_NODES) return 'That shape stamp has a part the editor can’t keep.';
  }
  if (!cad && tiles.every((r) => /^_*$/.test(r))) return 'That stamp is empty.';
  const at = (p: P) => tiles[p[1]][p[0]];
  const pos = (x: unknown): P | null => {
    if (!Array.isArray(x) || x.length !== 2) return null;
    const [a, b] = x;
    return Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= 0 && a < W && b < H ? [a, b] : null;
  };
  const end = (x: unknown, ok: (ch: string) => boolean): End | null => {
    if (!x || typeof x !== 'object' || (x as End).rel !== true) return null;
    const p = pos((x as End).p);
    return p && ok(at(p)) ? { rel: true, p } : null;
  };
  const list = (x: unknown) => (x === undefined ? [] : Array.isArray(x) && x.length <= W * H ? x : null);
  const bad = 'Links and portals must stay inside the stamp.';

  const links: StampClip['links'] = [];
  const rawLinks = list(c.links);
  if (!rawLinks) return bad;
  for (const l of rawLinks) {
    const button = end(l?.button, (ch) => ch === 'x');
    const ts = Array.isArray(l?.targets) && l.targets.length && l.targets.length <= W * H ? l.targets.map((t: unknown) => end(t, (ch) => LINK_TARGETS.includes(ch))) : null;
    if (!button || !ts || ts.some((t: End | null) => !t)) return bad;
    links.push({ button, targets: ts as End[] });
  }
  const pairs = (x: unknown, toOk: (ch: string) => boolean): [End, End][] | null => {
    const raw = list(x);
    if (!raw) return null;
    const out: [End, End][] = [];
    for (const pr of raw) {
      if (!Array.isArray(pr) || pr.length !== 2) return null;
      const a = end(pr[0], (ch) => ch === 'p'), b = end(pr[1], toOk);
      if (!a || !b) return null;
      out.push([a, b]);
    }
    return out;
  };
  const portals = pairs(c.portals, (ch) => ch === 'p');
  const oneWay = pairs(c.oneWay, () => true);
  if (!portals || !oneWay) return bad;

  const zones: StampClip['zones'] = [];
  const rawZones = list(c.zones);
  if (!rawZones) return bad;
  for (const z of rawZones) {
    const p = pos(z?.p);
    if (!p || (z.team !== 1 && z.team !== 2) || typeof z.r !== 'number' || !(z.r >= 0 && z.r <= 20)) return bad;
    zones.push({ team: z.team, p, r: z.r });
  }
  const rest: StampClip['rest'] = [];
  const rawRest = list(c.rest);
  if (!rawRest) return bad;
  for (const r of rawRest) {
    const p = pos(r?.p);
    if (!p || at(p) !== 'p' || typeof r.v !== 'number' || !(r.v >= 0 && r.v <= 600)) return bad;
    rest.push({ p, v: r.v });
  }
  return { w: W, h: H, tiles, links, portals, oneWay, zones, rest, ...(cad ? { cad } : {}) };
}
