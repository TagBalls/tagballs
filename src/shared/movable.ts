import { resolveNode, type CadNode } from './cad';

/* the most movable shapes and blocks a map can have (each is a dynamic body: CPU, and up to 19 bytes a snapshot) */
export const MOVABLE_MAX = 40;
/* weight presets: × the prop density (light, normal, heavy) */
export const MOV_WEIGHTS = { 1: 0.4, 2: 1, 3: 3 } as const;
export const MOV_WEIGHT_NAMES = { 1: 'Light', 2: 'Normal', 3: 'Heavy' } as const;

interface DefLike {
  tiles: string[];
  drawn?: (CadNode | null)[];
  /* (each layer above the ground has its own drawn shapes) */
  layers?: { drawn?: (CadNode | null)[] }[];
  objects?: { id: string; kind: string; layer?: number; params?: Record<string, unknown> }[];
}
/* drawn: [layer, index into that layer's drawn] */
interface Movables { drawn: [number, number][]; objs: string[]; over: number }
const cache = new WeakMap<object, Movables>();

/* a shape can move when it resolves to at least one closed area (a line can't) */
function closedShape(n: CadNode, w: number, h: number) {
  try {
    return resolveNode(n, { w, h }).some((f) => f.closed && !f.ghost);
  } catch {
    return false;
  }
}

/* The map's movable drawn shapes (indices into def.drawn) and blocks (object ids), the first MOVABLE_MAX of them, and
   how many more were asked for (they stay walls). */
export function movablesOf(def: DefLike): Movables {
  const hit = cache.get(def);
  if (hit) return hit;
  const h = def.tiles?.length ?? 0, w = Math.max(0, ...(def.tiles ?? []).map((r) => r.length));
  const out: Movables = { drawn: [], objs: [], over: 0 };
  [def.drawn, ...(Array.isArray(def.layers) ? def.layers.map((L) => L?.drawn) : [])].forEach((list, l) => (list ?? []).forEach((n, i) => {
    if (!n || typeof n !== 'object' || !n.mov || n.ghost || n.ow) return;
    if (!closedShape(n, w, h)) return;
    if (out.drawn.length + out.objs.length >= MOVABLE_MAX) out.over++;
    else out.drawn.push([l, i]);
  }));
  for (const o of def.objects ?? []) {
    /* (an anvil, objects.ts, is always movable) */
    if (!o || !(o.kind === 'anvil' || (o.kind === 'block' && o.params?.mov))) continue;
    if (out.drawn.length + out.objs.length >= MOVABLE_MAX) out.over++;
    else out.objs.push(o.id);
  }
  cache.set(def, out);
  return out;
}
/* layer l's drawn list with its movable shapes left out (null in their place, so every other shape keeps its index);
   def is the whole map (a layer's view comes with its list already done: map.ts layerDef) */
export function fixedDrawnOf<T extends DefLike>(def: T, l = 0): (CadNode | null)[] | undefined {
  const list = l ? def.layers?.[l - 1]?.drawn : def.drawn;
  if (!list?.some((n) => n?.mov)) return list;
  const mv = new Set(movablesOf(def).drawn.filter((d) => d[0] === l).map((d) => d[1]));
  return list.map((n, i) => (mv.has(i) ? null : n));
}
export const fixedDrawn = <T extends DefLike>(def: T) => fixedDrawnOf(def, 0);
/* does the map have any movable shape, block or anvil (else no props come from them) */
export const hasMovables = (def: Partial<DefLike> | null | undefined) => !!def && (!!def.drawn?.some((n) => n?.mov) || !!def.layers?.some((L) => L?.drawn?.some((n) => n?.mov)) || !!def.objects?.some((o) => o?.kind === 'anvil' || (o?.kind === 'block' && !!o.params?.mov)));
/* an anvil's weight (× the prop density, as MOV_WEIGHTS, before its metal: contraptions.ts METAL_DENS): 17.6× a Normal
   wooden crate's density, about 6× a Heavy one's; a ball leaning on it shoves it at about 0.1 tiles/s */
export const ANVIL_MASS = 2.2;
export const isMovableObj = (def: DefLike, id: string) => !!def.objects?.length && movablesOf(def).objs.includes(id);
