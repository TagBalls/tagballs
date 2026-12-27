/* The Draw wall tool's Shapes palette: ready-made wall pieces, each a parametric CAD node (cad.ts primitives, or a
   small group of them) placed at a point. The open, one-sided pieces (an arc of a loop, one side of the half-pipe, a
   quarter pipe, a lane edge, half the round room) sit beside the two-sided ones they come from. Everything stays
   editable in the inspector after it's placed. */
import type { CadNode, Prim, PrimKind } from './cad';

interface CadPreset {
  id: string;
  name: string;
  /* the palette's section */
  group: 'Loops and arcs' | 'Ramps and pipes' | 'Walls' | 'Shapes';
  /* extra words the search matches */
  tags: string;
  make: (x: number, y: number) => CadNode;
}

const P = (k: PrimKind, o: Partial<Prim> = {}) => (x: number, y: number): CadNode => ({ prim: { k, x, y, ...o } });
/* the round room's band, as its piece has it: middle radius 2.15, 0.7 thick, each side 130.8° (a gap 1.5 wide) */
const ROOM = { r: 2.15, t: 0.7 };
const ROOM_SIDE = 130.77;

const CAD_PRESETS: CadPreset[] = [
  { id: 'arc', name: 'Arc wall', group: 'Loops and arcs', tags: 'curve bend loop sweep', make: P('arc') },
  { id: 'semi', name: 'Semicircle loop', group: 'Loops and arcs', tags: 'half circle loop one side single', make: P('arc', { r: 2.5, t: 0.5, s: 180, a: 180 }) },
  { id: 'quarter', name: 'Quarter loop', group: 'Loops and arcs', tags: 'quarter circle arc corner single', make: P('arc', { r: 2.5, t: 0.5, s: 180, a: 90 }) },
  { id: 'lane', name: 'Curved lane edge', group: 'Loops and arcs', tags: 'lane edge curve single thin', make: P('arc', { r: 4, t: 0.3, s: 225, a: 90 }) },
  { id: 'roomhalf', name: 'Half round room', group: 'Loops and arcs', tags: 'round room half one side single loop', make: P('arc', { ...ROOM, s: -90 - ROOM_SIDE / 2, a: ROOM_SIDE, e: 1 }) },
  { id: 'room', name: 'Round room', group: 'Loops and arcs', tags: 'round room both sides two openings loop', make: P('gapring', { ...ROOM, n: 2, g: 1.5, e: 1 }) },
  { id: 'gapring', name: 'Ring with gaps', group: 'Loops and arcs', tags: 'ring gaps openings doors', make: P('gapring') },
  { id: 'bumper', name: 'Bumper ring', group: 'Loops and arcs', tags: 'bumper ring rubber bouncy', make: (x, y) => ({ prim: { k: 'ring', x, y, r: 1.4, t: 0.4 }, mat: 'rubber', name: 'Bumper ring' }) },
  { id: 'scurve', name: 'S-curve', group: 'Loops and arcs', tags: 's curve bend snake', make: P('scurve') },
  { id: 'wave', name: 'Wave wall', group: 'Loops and arcs', tags: 'wave wavy sine', make: P('wave') },
  { id: 'pipeside', name: 'Half-pipe side', group: 'Ramps and pipes', tags: 'half pipe one side single ramp', make: P('qpipe') },
  { id: 'qpipe', name: 'Quarter pipe', group: 'Ramps and pipes', tags: 'quarter pipe ramp scoop', make: P('qpipe', { w: 2.5, h: 2.5, r: 2, t: 0.5 }) },
  {
    id: 'halfpipe', name: 'Half-pipe', group: 'Ramps and pipes', tags: 'half pipe both sides channel u',
    make: (x, y) => ({ name: 'Half-pipe', kids: [{ prim: { k: 'qpipe', x: x - 0.75, y, w: 1.5, h: 3, r: 1, t: 0.5 } }, { path: qpipeLeft(x + 0.75, y, 1.5, 3, 1, 0.5) }] }),
  },
  { id: 'funnel', name: 'Funnel', group: 'Ramps and pipes', tags: 'funnel narrow gap v', make: P('funnel') },
  { id: 'zigzag', name: 'Zigzag wall', group: 'Walls', tags: 'zigzag zig zag saw', make: P('zigzag') },
  { id: 'chevron', name: 'Chevron', group: 'Walls', tags: 'chevron v arrowhead', make: P('chevron') },
  { id: 'cross', name: 'Cross', group: 'Walls', tags: 'cross plus x', make: P('cross') },
  { id: 'lwall', name: 'L wall', group: 'Walls', tags: 'l corner wall round joint', make: P('lwall') },
  { id: 'twall', name: 'T wall', group: 'Walls', tags: 't wall junction round joint', make: P('twall') },
  { id: 'arrow', name: 'Arrow', group: 'Walls', tags: 'arrow pointer direction', make: P('arrow') },
  { id: 'tear', name: 'Teardrop', group: 'Shapes', tags: 'teardrop drop', make: P('tear') },
  { id: 'heart', name: 'Heart', group: 'Shapes', tags: 'heart love', make: P('heart') },
  { id: 'bolt', name: 'Lightning bolt', group: 'Shapes', tags: 'lightning bolt zap', make: P('bolt') },
  { id: 'hexes', name: 'Hex tile cluster', group: 'Shapes', tags: 'hexagon hex tiles cluster honeycomb', make: P('hexes') },
  { id: 'gear', name: 'Gear', group: 'Shapes', tags: 'gear cog teeth', make: P('gear') },
];
/* a block w × h with its scoop in the top left (the mirror image of a qpipe) */
function qpipeLeft(cx: number, cy: number, w: number, h: number, r: number, t: number): NonNullable<CadNode['path']> {
  const X = cx - w / 2, Y = cy - h / 2, top = h - t - r, s = (v: number) => Math.round(v * 1024) / 1024;
  const out: NonNullable<CadNode['path']> = [['M', s(X + r), s(Y)]];
  if (w - r > 0.02) out.push(['L', s(X + w), s(Y)]);
  out.push(['L', s(X + w), s(Y + h)], ['L', s(X), s(Y + h)]);
  if (t > 0.02) out.push(['L', s(X), s(Y + h - t)]);
  out.push(['A', s(X + r), s(Y + top), -0.414215087890625]);
  out.push(['Z']);
  return out;
}
export const PRESETS: Record<string, CadPreset> = Object.fromEntries(CAD_PRESETS.map((p) => [p.id, p]));
export const PRESET_GROUPS = ['Loops and arcs', 'Ramps and pipes', 'Walls', 'Shapes'] as const;
/* presets whose name, section or tags hold every word of the query */
export function findPresets(q: string): CadPreset[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return CAD_PRESETS;
  return CAD_PRESETS.filter((p) => { const hay = `${p.name} ${p.group} ${p.tags}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
}
