/* A Shapes palette piece drawn small (its walls, worked out once), for the Draw wall panel and the tile palette. Kept
   apart from cadTool.tsx so the palette needs no CSS of the tool's. */
import { memo } from 'react';
import { resolveNode, type Pt } from '../../shared/cad';
import { PRESETS } from '../../shared/cadPresets';

const presetIcons = new Map<string, string>();
function presetIcon(id: string): string {
  const hit = presetIcons.get(id);
  if (hit !== undefined) return hit;
  const ws = resolveNode(PRESETS[id].make(50, 50), { w: 200, h: 200 });
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const w of ws) for (const p of w.pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  const sz = Math.max(x1 - x0, y1 - y0, 0.1), k = 20 / sz, ox = 2 + (20 - (x1 - x0) * k) / 2, oy = 2 + (20 - (y1 - y0) * k) / 2;
  const ring = (r: Pt[], c: boolean) => `M${r.map((p) => `${(ox + (p[0] - x0) * k).toFixed(2)} ${(oy + (p[1] - y0) * k).toFixed(2)}`).join('L')}${c ? 'Z' : ''}`;
  const d = ws.map((w) => [w.pts, ...(w.holes ?? [])].map((r) => ring(r, !!w.closed)).join('')).join('');
  presetIcons.set(id, d);
  return d;
}
export const PresetIcon = memo(function PresetIcon({ id, size = 24 }: { id: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={presetIcon(id)} fill="#6a7aa0" fillRule="evenodd" stroke="#c8d3ef" strokeWidth={0.6} strokeLinejoin="round" />
    </svg>
  );
});
